from __future__ import annotations

from datetime import datetime, timezone
import ipaddress
import logging
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
from typing import Any
from urllib.parse import urlparse

from docx import Document as DocxDocument
from docx.oxml.table import CT_Tbl
from docx.oxml.text.paragraph import CT_P
from docx.table import Table
from docx.text.paragraph import Paragraph
import pymupdf as fitz
from google import genai
from google.genai import types
import httpx
import trafilatura

from app.core.config import settings
from app.services.tabular_service import analyze_tabular_file

logger = logging.getLogger(__name__)

DOCUMENT_EXTENSIONS = {".pdf", ".docx", ".txt", ".md"}
TABULAR_EXTENSIONS = {".csv", ".xlsx"}
ALLOWED_EXTENSIONS = DOCUMENT_EXTENSIONS | TABULAR_EXTENSIONS

BLOCKED_HOSTNAMES = {
    "localhost",
    "localhost.localdomain",
    "metadata.google.internal",
    "metadata",
    "169.254.169.254",
}

MULTIMODAL_PDF_PROMPT = (
    "Transcribe fielmente TODO el contenido de estas paginas PDF a Markdown limpio (GFM).\n"
    "REGLAS ESTRICTAS:\n"
    "1. Conserva todos los titulos y subtitulos usando encabezados Markdown (#, ##, ###).\n"
    "2. Convierte todas las tablas (incluidas tablas complejas o escaneadas) en tablas Markdown GFM validas.\n"
    "3. NO resumas, NO omitas cifras, codigos, fechas ni notas al pie, y NO inventes informacion.\n"
    "4. Devuelve unicamente el documento Markdown sin comentarios introductorios ni bloques ```markdown."
)


class IngestionError(Exception):
    """Error controlado durante validacion o conversion de fuentes."""

    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def sanitize_filename(filename: str) -> str:
    base = Path(filename or "documento").name.strip()
    cleaned = re.sub(r"[^\w.\-() ]+", "_", base)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .")
    return cleaned or "documento"


def get_chat_storage_dir(user_id: str, chat_id: str) -> Path:
    base = settings.storage_path.resolve()
    target = (base / user_id / chat_id).resolve()
    if not target.is_relative_to(base):
        raise IngestionError("Ruta de almacenamiento invalida.", status_code=400)
    target.mkdir(parents=True, exist_ok=True)
    return target


def read_markdown_safe(markdown_path: str | None) -> str:
    if not markdown_path:
        raise IngestionError("La fuente no tiene archivo Markdown generado.", status_code=404)
    base = settings.storage_path.resolve()
    target = Path(markdown_path).resolve()
    if not target.is_relative_to(base) or not target.is_file():
        raise IngestionError("Archivo Markdown no encontrado en almacenamiento.", status_code=404)
    return target.read_text(encoding="utf-8")


def delete_source_files(original_path: str | None, markdown_path: str | None) -> None:
    base = settings.storage_path.resolve()
    for raw_path in (original_path, markdown_path):
        if not raw_path or raw_path.startswith(("http://", "https://")):
            continue
        try:
            target = Path(raw_path).resolve()
            if target.is_relative_to(base) and target.is_file():
                target.unlink(missing_ok=True)
        except Exception as exc:
            logger.warning("No se pudo eliminar archivo %s: %s", raw_path, exc)


def delete_chat_storage(user_id: str, chat_id: str) -> None:
    base = settings.storage_path.resolve()
    try:
        target = (base / user_id / chat_id).resolve()
        if target.is_relative_to(base) and target.exists():
            shutil.rmtree(target, ignore_errors=True)
    except Exception as exc:
        logger.warning("No se pudo eliminar almacenamiento del chat %s: %s", chat_id, exc)


def estimate_chunk_count(markdown_text: str, chunk_size: int = 800, chunk_overlap: int = 150) -> int:
    """
    Estima la cantidad de chunks de forma determinista con la ventana de tokens
    configurada en el chat (en Modulo 3 lo sustituye el conteo real del adaptador RAG).
    """
    text = markdown_text.strip()
    if not text:
        return 0
    # Aproximacion conservadora: ~4 caracteres por token
    approx_tokens = max(1, len(text) // 4)
    if approx_tokens <= chunk_size:
        return 1
    step = max(1, chunk_size - min(chunk_overlap, chunk_size - 1))
    return max(1, ((approx_tokens - chunk_overlap) + step - 1) // step)


def _normalize_markdown(text: str) -> str:
    cleaned = text.replace("\r\n", "\n").replace("\r", "\n")
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned).strip()
    return cleaned + "\n" if cleaned else ""


def _convert_txt_or_md(file_path: Path, original_name: str) -> str:
    raw = file_path.read_bytes()
    decoded: str | None = None
    for enc in ("utf-8-sig", "utf-8", "latin-1", "cp1252"):
        try:
            decoded = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if decoded is None:
        raise IngestionError("No se pudo decodificar el archivo de texto.", status_code=400)

    normalized = _normalize_markdown(decoded)
    if not normalized:
        raise IngestionError("El archivo de texto esta vacio.", status_code=400)

    if file_path.suffix.lower() == ".txt" and not normalized.lstrip().startswith("#"):
        normalized = f"# {original_name}\n\n{normalized}"
    return normalized


def _iter_docx_blocks(doc: DocxDocument):
    body = doc.element.body
    for child in body.iterchildren():
        if isinstance(child, CT_P):
            yield Paragraph(child, doc)
        elif isinstance(child, CT_Tbl):
            yield Table(child, doc)


def _docx_table_to_markdown(table: Table) -> str:
    rows_data: list[list[str]] = []
    for row in table.rows:
        cells = [
            re.sub(r"\s+", " ", cell.text.replace("|", "\\|")).strip() or "-"
            for cell in row.cells
        ]
        if any(c != "-" for c in cells):
            rows_data.append(cells)

    if not rows_data:
        return ""

    max_cols = max(len(r) for r in rows_data)
    padded = [r + ["-"] * (max_cols - len(r)) for r in rows_data]
    header = "| " + " | ".join(padded[0]) + " |"
    sep = "| " + " | ".join("---" for _ in range(max_cols)) + " |"
    body = ["| " + " | ".join(r) + " |" for r in padded[1:]]
    return "\n".join([header, sep, *body])


def _convert_docx_to_markdown(file_path: Path, original_name: str) -> str:
    doc = DocxDocument(str(file_path))
    blocks: list[str] = []

    for item in _iter_docx_blocks(doc):
        if isinstance(item, Paragraph):
            text = item.text.strip()
            if not text:
                continue
            style_name = (item.style.name or "").lower() if item.style else ""
            heading_match = re.search(r"heading\s*(\d)|titulo\s*(\d)|t[ií]tulo\s*(\d)", style_name)
            if heading_match:
                level = int(next(g for g in heading_match.groups() if g is not None))
                level = max(1, min(6, level))
                blocks.append(f"{'#' * level} {text}")
            elif style_name in {"title", "titulo", "título"}:
                blocks.append(f"# {text}")
            elif "list bullet" in style_name or "viñeta" in style_name:
                blocks.append(f"- {text}")
            elif "list number" in style_name or "numer" in style_name:
                blocks.append(f"1. {text}")
            else:
                blocks.append(text)
        elif isinstance(item, Table):
            md_table = _docx_table_to_markdown(item)
            if md_table:
                blocks.append(md_table)

    markdown = _normalize_markdown("\n\n".join(blocks))
    if not markdown:
        raise IngestionError("El documento DOCX no contiene texto ni tablas extraibles.", status_code=400)
    if not markdown.lstrip().startswith("#"):
        markdown = f"# {original_name}\n\n{markdown}"
    return markdown


_PDF_SEMAPHORE = threading.BoundedSemaphore(max(1, settings.PDF_MAX_CONCURRENT_CONVERSIONS))

_PYMUPDF4LLM_WORKER_SCRIPT = (
    "import pathlib, sys, pymupdf4llm; "
    "pdf_path, out_path, glim = sys.argv[1], sys.argv[2], int(sys.argv[3]); "
    "md = pymupdf4llm.to_markdown("
    "pdf_path, show_progress=False, graphics_limit=(glim if glim > 0 else None)"
    "); "
    "pathlib.Path(out_path).write_text(md or '', encoding='utf-8')"
)


def _extract_pdf_plain_text(file_path: Path) -> str:
    pages: list[str] = []
    with fitz.open(str(file_path)) as doc:
        for idx, page in enumerate(doc, start=1):
            page_text = page.get_text("text").strip()
            if page_text:
                pages.append(f"## Pagina {idx}\n\n{page_text}")
    return "\n\n".join(pages)


def _run_pymupdf4llm_isolated(
    file_path: Path,
    timeout_seconds: int,
    graphics_limit: int,
) -> str:
    """
    Ejecuta pymupdf4llm en un subproceso aislado con timeout duro y semáforo de concurrencia.
    Si el PDF dispara un bucle patológico en análisis de tablas/gráficos, el proceso hijo
    se termina limpiamente sin consumir CPU residual ni congelar el backend.
    """
    with _PDF_SEMAPHORE:
        with tempfile.TemporaryDirectory(prefix="sics_pdf_") as tmp_dir:
            out_md = Path(tmp_dir) / "output.md"
            proc = subprocess.run(
                [
                    sys.executable,
                    "-c",
                    _PYMUPDF4LLM_WORKER_SCRIPT,
                    str(file_path),
                    str(out_md),
                    str(graphics_limit),
                ],
                capture_output=True,
                text=True,
                timeout=timeout_seconds,
                check=False,
            )
            if proc.returncode != 0:
                stderr_snippet = (proc.stderr or "").strip()[:240]
                raise RuntimeError(
                    f"pymupdf4llm finalizo con codigo {proc.returncode}: {stderr_snippet}"
                )
            if not out_md.is_file():
                raise RuntimeError("pymupdf4llm no genero archivo de salida Markdown.")
            return out_md.read_text(encoding="utf-8")


def _convert_pdf_script(file_path: Path, original_name: str) -> str:
    timeout_s = max(5, int(settings.PDF_SCRIPT_TIMEOUT_SECONDS))
    graphics_limit = max(0, int(settings.PDF_GRAPHICS_LIMIT))
    try:
        md_text = _run_pymupdf4llm_isolated(
            file_path=file_path,
            timeout_seconds=timeout_s,
            graphics_limit=graphics_limit,
        )
    except subprocess.TimeoutExpired:
        logger.warning(
            "pymupdf4llm excedio %ss sobre %s; subproceso terminado y aplicando fallback PyMuPDF plano.",
            timeout_s,
            original_name,
        )
        md_text = _extract_pdf_plain_text(file_path)
    except Exception as exc:
        logger.warning(
            "pymupdf4llm fallo sobre %s (%s); usando fallback PyMuPDF plano.",
            original_name,
            exc,
        )
        md_text = _extract_pdf_plain_text(file_path)

    normalized = _normalize_markdown(md_text or "")
    visible_chars = len(re.sub(r"\s+", "", normalized))

    if visible_chars < 40:
        with fitz.open(str(file_path)) as doc:
            page_count = len(doc)
        if page_count > 0:
            return (
                f"# {original_name}\n\n"
                f"> Aviso de ingesta: El PDF contiene {page_count} pagina(s) con menos de 40 caracteres de texto digital extraible. "
                "Probablemente se trata de un documento escaneado o basado en imagenes. "
                "Cambia el modo de conversion a **LLM multimodal** y vuelve a subirlo para extraerlo con OCR multimodal.\n"
            )
        raise IngestionError("El archivo PDF esta vacio o no contiene paginas.", status_code=400)

    if not normalized.lstrip().startswith("#"):
        normalized = f"# {original_name}\n\n{normalized}"
    return normalized


def _call_gemini_pdf_batch(client: genai.Client, pdf_bytes: bytes, page_label: str) -> str:
    resp = client.models.generate_content(
        model=settings.GEMINI_MULTIMODAL_MODEL,
        contents=[
            types.Part.from_bytes(data=pdf_bytes, mime_type="application/pdf"),
            f"{MULTIMODAL_PDF_PROMPT}\nContexto del bloque: {page_label}.",
        ],
        config=types.GenerateContentConfig(
            temperature=0.0,
            max_output_tokens=8192,
            thinking_config=types.ThinkingConfig(thinking_budget=0),
        ),
    )
    text = (resp.text or "").strip()
    # Limpiar posible envoltura ```markdown ... ```
    text = re.sub(r"^```(?:markdown|md)?\s*\n", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\n```\s*$", "", text)
    return text.strip()


def _convert_pdf_llm_multimodal(file_path: Path, original_name: str) -> str:
    if not settings.GEMINI_API_KEY.strip():
        raise IngestionError(
            "El modo LLM multimodal requiere configurar GEMINI_API_KEY en el archivo .env del servidor.",
            status_code=400,
        )

    client = genai.Client(api_key=settings.GEMINI_API_KEY.strip())
    batch_pages = 8
    sections: list[str] = []

    with fitz.open(str(file_path)) as doc:
        total_pages = len(doc)
        if total_pages == 0:
            raise IngestionError("El archivo PDF no contiene paginas.", status_code=400)

        if total_pages <= batch_pages and file_path.stat().st_size <= 15 * 1024 * 1024:
            md_chunk = _call_gemini_pdf_batch(client, file_path.read_bytes(), f"Paginas 1 a {total_pages}")
            if md_chunk:
                sections.append(md_chunk)
        else:
            for start in range(0, total_pages, batch_pages):
                end = min(start + batch_pages - 1, total_pages - 1)
                subdoc = fitz.open()
                try:
                    subdoc.insert_pdf(doc, from_page=start, to_page=end)
                    batch_bytes = subdoc.tobytes()
                finally:
                    subdoc.close()
                label = f"Paginas {start + 1} a {end + 1} de {total_pages}"
                md_chunk = _call_gemini_pdf_batch(client, batch_bytes, label)
                if md_chunk:
                    sections.append(f"## {label}\n\n{md_chunk}")

    combined = _normalize_markdown("\n\n".join(sections))
    if not combined:
        raise IngestionError("El LLM multimodal no devolvio contenido legible del PDF.", status_code=502)
    if not combined.lstrip().startswith("#"):
        combined = f"# {original_name}\n\n{combined}"
    return combined


def convert_file_to_markdown(
    file_path: Path,
    original_name: str,
    ingestion_mode: str = "script",
) -> tuple[str, str, dict[str, Any] | None]:
    """
    Convierte un archivo subido a Markdown.
    Retorna: (source_type, markdown_text, tabular_summary_json | None)
    """
    ext = file_path.suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise IngestionError(
            f"Extension '{ext}' no permitida. Usa PDF, DOCX, TXT, MD, CSV o XLSX.",
            status_code=400,
        )

    if ext in TABULAR_EXTENSIONS:
        markdown_text, summary = analyze_tabular_file(file_path, original_name)
        return "tabular", markdown_text, summary

    if ext == ".pdf":
        if ingestion_mode == "llm":
            markdown_text = _convert_pdf_llm_multimodal(file_path, original_name)
        else:
            markdown_text = _convert_pdf_script(file_path, original_name)
        return "file", markdown_text, None

    if ext == ".docx":
        markdown_text = _convert_docx_to_markdown(file_path, original_name)
        return "file", markdown_text, None

    markdown_text = _convert_txt_or_md(file_path, original_name)
    return "file", markdown_text, None


def validate_public_url(raw_url: str) -> str:
    url = raw_url.strip()
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise IngestionError("La URL debe ser publica y comenzar con http:// o https://.", status_code=400)

    hostname = parsed.hostname.lower().rstrip(".")
    if (
        hostname in BLOCKED_HOSTNAMES
        or hostname.endswith(".local")
        or hostname.endswith(".internal")
    ):
        raise IngestionError("La URL apunta a una direccion interna o no permitida.", status_code=400)

    try:
        addr_infos = socket.getaddrinfo(hostname, None)
    except socket.gaierror as exc:
        raise IngestionError(f"No se pudo resolver el dominio '{hostname}'.", status_code=400) from exc

    for info in addr_infos:
        ip_str = info[4][0]
        try:
            ip_obj = ipaddress.ip_address(ip_str)
        except ValueError:
            continue
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        ):
            raise IngestionError(
                "Bloqueado por seguridad: la URL resuelve a una IP privada o reservada.",
                status_code=400,
            )

    return url


def _fetch_via_jina_reader(url: str) -> str | None:
    base = settings.JINA_READER_BASE_URL.rstrip("/") + "/"
    jina_url = f"{base}{url}"
    headers = {
        "Accept": "text/markdown",
        "X-Return-Format": "markdown",
        "User-Agent": "SICS-NotebookLM-RAG/1.0",
    }
    if settings.JINA_API_KEY.strip():
        headers["Authorization"] = f"Bearer {settings.JINA_API_KEY.strip()}"

    try:
        with httpx.Client(timeout=settings.INGESTION_TIMEOUT_SECONDS, follow_redirects=True) as client:
            resp = client.get(jina_url, headers=headers)
        if resp.status_code == 200:
            text = _normalize_markdown(resp.text)
            if len(re.sub(r"\s+", "", text)) >= 100:
                return text
            logger.info("Jina Reader devolvio contenido muy corto para %s; probando fallback trafilatura.", url)
        else:
            logger.info("Jina Reader devolvio HTTP %s para %s; probando fallback trafilatura.", resp.status_code, url)
    except Exception as exc:
        logger.info("Fallo Jina Reader para %s (%s); probando fallback trafilatura.", url, exc)
    return None


def _fetch_via_trafilatura(url: str) -> str | None:
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    }
    try:
        with httpx.Client(timeout=settings.INGESTION_TIMEOUT_SECONDS, follow_redirects=True) as client:
            resp = client.get(url, headers=headers)
            # Revalidar SSRF sobre la URL final tras redirects
            validate_public_url(str(resp.url))
            resp.raise_for_status()
            html = resp.text
    except IngestionError:
        raise
    except Exception as exc:
        logger.warning("Error descargando URL %s para trafilatura: %s", url, exc)
        return None

    extracted = trafilatura.extract(
        html,
        url=url,
        output_format="markdown",
        include_tables=True,
        include_links=True,
        include_formatting=True,
    )
    if not extracted:
        return None
    normalized = _normalize_markdown(extracted)
    return normalized if len(re.sub(r"\s+", "", normalized)) >= 40 else None


def ingest_url_to_markdown(raw_url: str) -> tuple[str, str]:
    """
    Valida URL publica (anti-SSRF) y extrae Markdown limpio con Jina Reader
    y fallback automatico a trafilatura.
    Retorna: (normalized_url, markdown_text)
    """
    url = validate_public_url(raw_url)
    extractor = "Jina Reader"
    body_md = _fetch_via_jina_reader(url)

    if body_md is None:
        extractor = "Trafilatura"
        body_md = _fetch_via_trafilatura(url)

    if not body_md:
        raise IngestionError(
            "No se pudo extraer contenido legible desde la URL con Jina Reader ni con Trafilatura.",
            status_code=502,
        )

    parsed = urlparse(url)
    timestamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    header = (
        f"# Fuente Web: {parsed.netloc}{parsed.path or ''}\n\n"
        f"- **URL:** {url}\n"
        f"- **Extractor:** {extractor}\n"
        f"- **Fecha de extraccion:** {timestamp}\n\n"
        "---\n\n"
    )
    return url, _normalize_markdown(header + body_md)
