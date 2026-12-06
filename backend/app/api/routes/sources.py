from datetime import datetime, timezone
from pathlib import Path
from typing import Literal
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_owned_chat
from app.core.config import settings
from app.db.session import get_db
from app.models.chat import Chat, default_chat_config
from app.models.source import Source
from app.schemas.source import SourceMarkdownPreview, SourceResponse, SourceUrlCreate
from app.services.ingestion_service import (
    ALLOWED_EXTENSIONS,
    TABULAR_EXTENSIONS,
    IngestionError,
    convert_file_to_markdown,
    delete_source_files,
    get_chat_storage_dir,
    ingest_url_to_markdown,
    read_markdown_safe,
    sanitize_filename,
)
from app.services.rag_adapter import get_rag_service

router = APIRouter(prefix="/chats/{chat_id}/sources", tags=["sources"])


def _serialize_source(source: Source) -> SourceResponse:
    return SourceResponse(
        id=source.id,
        chat_id=source.chat_id,
        user_id=source.user_id,
        source_type=source.source_type,
        original_name=source.original_name,
        status=source.status,
        error_message=source.error_message,
        chunk_count=source.chunk_count,
        has_tabular_summary=bool(source.tabular_summary_json),
        created_at=source.created_at,
    )


def _get_owned_source(db: Session, chat: Chat, source_id: str) -> Source:
    source = db.execute(
        select(Source).where(
            Source.id == source_id,
            Source.chat_id == chat.id,
            Source.user_id == chat.user_id,
        )
    ).scalar_one_or_none()
    if source is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Fuente no encontrada.",
        )
    return source


def _save_upload_with_limit(upload: UploadFile, target_path: Path) -> int:
    max_bytes = settings.max_upload_size_bytes
    total_written = 0
    chunk_size = 1024 * 1024  # 1 MB
    try:
        upload.file.seek(0)
        with target_path.open("wb") as fh:
            while True:
                chunk = upload.file.read(chunk_size)
                if not chunk:
                    break
                total_written += len(chunk)
                if total_written > max_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail=f"El archivo excede el limite maximo de {settings.MAX_UPLOAD_SIZE_MB} MB.",
                    )
                fh.write(chunk)
    except HTTPException:
        target_path.unlink(missing_ok=True)
        raise
    finally:
        upload.file.close()

    if total_written == 0:
        target_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El archivo subido esta vacio.",
        )
    return total_written


@router.get("", response_model=list[SourceResponse], summary="Listar fuentes de un chat")
def list_sources(
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
) -> list[SourceResponse]:
    sources = db.execute(
        select(Source)
        .where(
            Source.chat_id == chat.id,
            Source.user_id == chat.user_id,
        )
        .order_by(Source.created_at.desc())
    ).scalars().all()
    return [_serialize_source(s) for s in sources]


@router.post(
    "/upload",
    response_model=SourceResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Subir documento o tabla y convertir a Markdown",
)
def upload_source(
    file: UploadFile = File(...),
    ingestion_mode: Literal["script", "llm"] | None = Form(default=None),
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
) -> SourceResponse:
    original_name = sanitize_filename(file.filename or "documento")
    ext = Path(original_name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        file.file.close()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Formato '{ext or 'sin extension'}' no permitido. Usa PDF, DOCX, TXT, MD, CSV o XLSX.",
        )

    chat_cfg = {**default_chat_config(), **(chat.config or {})}
    effective_mode = ingestion_mode or chat_cfg.get("ingestion_mode", "script")

    # Validar configuracion LLM multimodal antes de guardar archivo si se requiere para PDF
    if ext == ".pdf" and effective_mode == "llm" and not settings.GEMINI_API_KEY.strip():
        file.file.close()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El modo LLM multimodal requiere configurar GEMINI_API_KEY en el archivo .env del servidor.",
        )

    source_id = str(uuid.uuid4())
    storage_dir = get_chat_storage_dir(chat.user_id, chat.id)
    original_path = storage_dir / f"{source_id}_orig{ext}"
    markdown_path = storage_dir / f"{source_id}.md"

    _save_upload_with_limit(file, original_path)

    default_source_type = "tabular" if ext in TABULAR_EXTENSIONS else "file"
    source = Source(
        id=source_id,
        chat_id=chat.id,
        user_id=chat.user_id,
        source_type=default_source_type,
        original_name=original_name,
        original_path=str(original_path),
        markdown_path=None,
        tabular_summary_json=None,
        status="pending",
        error_message=None,
        chunk_count=0,
    )
    db.add(source)
    db.commit()

    try:
        source_type, markdown_text, tabular_summary = convert_file_to_markdown(
            file_path=original_path,
            original_name=original_name,
            ingestion_mode=effective_mode,
        )
        markdown_path.write_text(markdown_text, encoding="utf-8")

        chunk_size = int(chat_cfg.get("chunk_size", settings.RAG_DEFAULT_CHUNK_SIZE))
        chunk_overlap = int(chat_cfg.get("chunk_overlap", settings.RAG_DEFAULT_CHUNK_OVERLAP))

        rag_result = get_rag_service().index_markdown(
            user_id=chat.user_id,
            chat_id=chat.id,
            source_id=source.id,
            source_name=original_name,
            markdown_text=markdown_text,
            chunk_size=chunk_size,
            chunk_overlap=chunk_overlap,
        )

        source.source_type = source_type
        source.markdown_path = str(markdown_path)
        source.tabular_summary_json = tabular_summary
        source.chunk_count = int(rag_result.get("chunk_count", 0))
        source.status = "indexed"
        source.error_message = None
    except IngestionError as exc:
        source.status = "error"
        source.error_message = exc.message
    except Exception as exc:
        source.status = "error"
        source.error_message = f"No se pudo procesar el archivo: {exc}"

    chat.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(source)
    return _serialize_source(source)


@router.post(
    "/url",
    response_model=SourceResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Ingerir enlace web a Markdown (Jina Reader + fallback trafilatura)",
)
def ingest_url_source(
    payload: SourceUrlCreate,
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
) -> SourceResponse:
    try:
        normalized_url, markdown_text = ingest_url_to_markdown(str(payload.url))
    except IngestionError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    source_id = str(uuid.uuid4())
    storage_dir = get_chat_storage_dir(chat.user_id, chat.id)
    markdown_path = storage_dir / f"{source_id}.md"
    markdown_path.write_text(markdown_text, encoding="utf-8")

    chat_cfg = {**default_chat_config(), **(chat.config or {})}
    chunk_size = int(chat_cfg.get("chunk_size", settings.RAG_DEFAULT_CHUNK_SIZE))
    chunk_overlap = int(chat_cfg.get("chunk_overlap", settings.RAG_DEFAULT_CHUNK_OVERLAP))

    try:
        rag_result = get_rag_service().index_markdown(
            user_id=chat.user_id,
            chat_id=chat.id,
            source_id=source_id,
            source_name=normalized_url[:500],
            markdown_text=markdown_text,
            chunk_size=chunk_size,
            chunk_overlap=chunk_overlap,
        )
        indexed_chunks = int(rag_result.get("chunk_count", 0))
        source_status = "indexed"
        err_msg = None
    except Exception as exc:
        indexed_chunks = 0
        source_status = "error"
        err_msg = f"Contenido extraido pero fallo la indexacion RAG: {exc}"

    source = Source(
        id=source_id,
        chat_id=chat.id,
        user_id=chat.user_id,
        source_type="url",
        original_name=normalized_url[:500],
        original_path=normalized_url[:1000],
        markdown_path=str(markdown_path),
        tabular_summary_json=None,
        status=source_status,
        error_message=err_msg,
        chunk_count=indexed_chunks,
    )
    db.add(source)
    chat.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(source)
    return _serialize_source(source)


@router.get(
    "/{source_id}/markdown",
    response_model=SourceMarkdownPreview,
    summary="Previsualizar el Markdown generado (y resumen tabular si aplica)",
)
def get_source_markdown(
    source_id: str,
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
) -> SourceMarkdownPreview:
    source = _get_owned_source(db, chat, source_id)
    try:
        markdown_text = read_markdown_safe(source.markdown_path)
    except IngestionError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    return SourceMarkdownPreview(
        source_id=source.id,
        original_name=source.original_name,
        source_type=source.source_type,
        markdown=markdown_text,
        tabular_summary=source.tabular_summary_json,
    )


@router.delete(
    "/{source_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Eliminar fuente y sus archivos en disco",
)
def delete_source(
    source_id: str,
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
) -> Response:
    source = _get_owned_source(db, chat, source_id)
    try:
        get_rag_service().delete_source(chat.user_id, chat.id, source.id)
    except Exception:
        pass
    delete_source_files(source.original_path, source.markdown_path)
    db.delete(source)
    chat.updated_at = datetime.now(timezone.utc)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
