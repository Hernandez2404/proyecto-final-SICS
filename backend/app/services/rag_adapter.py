from __future__ import annotations

from abc import ABC, abstractmethod
from collections import OrderedDict
from dataclasses import dataclass
from datetime import datetime, timezone
from functools import lru_cache
import inspect
import json
import logging
import os
from pathlib import Path
import re
import shutil
import threading
import time
from typing import Any

from google import genai
from google.genai import types
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity
import tiktoken

from app.core.config import settings

logger = logging.getLogger(__name__)

# Patron lexico mejorado (hallazgo D7 de Parcial-2): preserva SKUs y codigos como 1,6 o SKU-01
LEXICAL_TOKEN_PATTERN = r"(?u)\b[\w]+(?:[.,-][\w]+)*\b"

_MD_HEADING_RE = re.compile(r"^(#{1,4})\s+(.+?)\s*#*$")
_NUM_UPPER_HEADING_RE = re.compile(r"^\d+\.\s+[A-ZÁÉÍÓÚÑ0-9][A-ZÁÉÍÓÚÑ0-9\s:()/,-]{2,}$")
_NUM_SUB_HEADING_RE = re.compile(r"^\d+\.\d+(?:\.\d+)?\s+[A-Za-zÁÉÍÓÚÑáéíóúñ].+")


@lru_cache(maxsize=2)
def _get_encoder(encoding_name: str):
    return tiktoken.get_encoding(encoding_name)


def count_tokens(text: str) -> int:
    if not text:
        return 0
    encoder = _get_encoder(settings.RAG_TOKENIZER)
    return len(encoder.encode(text, disallowed_special=()))


def _detect_heading(line: str) -> tuple[int, str] | None:
    stripped = line.strip()
    if not stripped:
        return None
    md_match = _MD_HEADING_RE.match(stripped)
    if md_match:
        level = len(md_match.group(1))
        title = md_match.group(2).strip()
        return (level, title) if title else None
    if _NUM_UPPER_HEADING_RE.match(stripped):
        return (2, stripped)
    if _NUM_SUB_HEADING_RE.match(stripped):
        return (3, stripped)
    return None


def _split_long_line_by_tokens(text: str, max_tokens: int, overlap: int) -> list[str]:
    encoder = _get_encoder(settings.RAG_TOKENIZER)
    token_ids = encoder.encode(text, disallowed_special=())
    if len(token_ids) <= max_tokens:
        return [text]
    step = max(1, max_tokens - min(overlap, max_tokens - 1))
    parts: list[str] = []
    for start in range(0, len(token_ids), step):
        slice_ids = token_ids[start : start + max_tokens]
        decoded = encoder.decode(slice_ids).strip()
        if decoded:
            parts.append(decoded)
        if start + max_tokens >= len(token_ids):
            break
    return parts or [text]


def chunk_markdown_with_locators(
    user_id: str,
    chat_id: str,
    source_id: str,
    source_name: str,
    markdown_text: str,
    chunk_size: int = 800,
    chunk_overlap: int = 150,
) -> list[dict[str, Any]]:
    """
    Fragmenta Markdown por lineas completas conservando numero de linea exacto,
    seccion y ruta jerarquica de encabezados (H1 > H2 > H3) para evitar perdida
    de advertencias padre/vigencia (hallazgos D5 y D7 de Parcial-2).
    """
    chunk_size = max(100, int(chunk_size))
    chunk_overlap = max(0, min(int(chunk_overlap), chunk_size - 1))

    raw_lines = markdown_text.replace("\r\n", "\n").replace("\r", "\n").splitlines()
    if not raw_lines:
        return []

    heading_stack: dict[int, str] = {}
    current_section = "Inicio"
    current_path = "Inicio"
    line_records: list[dict[str, Any]] = []

    for line_no, raw_line in enumerate(raw_lines, start=1):
        heading = _detect_heading(raw_line)
        if heading is not None:
            level, title = heading
            heading_stack[level] = title
            for deeper in [lvl for lvl in list(heading_stack) if lvl > level]:
                del heading_stack[deeper]
            current_section = title
            ordered_titles = [heading_stack[lvl] for lvl in sorted(heading_stack)]
            current_path = " > ".join(ordered_titles)

        line_records.append(
            {
                "num_linea": line_no,
                "texto": raw_line,
                "seccion": current_section,
                "heading_path": current_path,
                "tokens": count_tokens(raw_line + "\n"),
            }
        )

    chunks: list[dict[str, Any]] = []
    n = len(line_records)
    i = 0
    chunk_idx = 1

    while i < n:
        # Caso especial: una sola linea mayor que chunk_size
        if line_records[i]["tokens"] > chunk_size:
            single = line_records[i]
            sub_texts = _split_long_line_by_tokens(single["texto"], chunk_size, chunk_overlap)
            for sub in sub_texts:
                section = single["seccion"]
                locator = f"{source_name} | {section} | L{single['num_linea']}-L{single['num_linea']}"
                chunks.append(
                    {
                        "chunk_id": f"{source_id}::c{chunk_idx:04d}",
                        "user_id": user_id,
                        "chat_id": chat_id,
                        "source_id": source_id,
                        "source_name": source_name,
                        "section": section,
                        "heading_path": single["heading_path"],
                        "line_start": single["num_linea"],
                        "line_end": single["num_linea"],
                        "tokens": count_tokens(sub),
                        "locator": locator,
                        "text": sub,
                    }
                )
                chunk_idx += 1
            i += 1
            continue

        accum_tokens = 0
        j = i
        while j < n:
            t = line_records[j]["tokens"]
            if j > i and accum_tokens + t > chunk_size:
                break
            accum_tokens += t
            j += 1

        block = line_records[i:j]
        non_empty = [r for r in block if r["texto"].strip()]
        text_block = "\n".join(r["texto"] for r in block).strip()

        if text_block and non_empty:
            section = non_empty[0]["seccion"]
            heading_path = non_empty[0]["heading_path"]
            line_start = non_empty[0]["num_linea"]
            line_end = non_empty[-1]["num_linea"]
            locator = f"{source_name} | {section} | L{line_start}-L{line_end}"
            chunks.append(
                {
                    "chunk_id": f"{source_id}::c{chunk_idx:04d}",
                    "user_id": user_id,
                    "chat_id": chat_id,
                    "source_id": source_id,
                    "source_name": source_name,
                    "section": section,
                    "heading_path": heading_path,
                    "line_start": line_start,
                    "line_end": line_end,
                    "tokens": count_tokens(text_block),
                    "locator": locator,
                    "text": text_block,
                }
            )
            chunk_idx += 1

        if j >= n:
            break

        # Solapamiento por lineas completas (Parcial-2 D7)
        retro_tokens = 0
        next_i = j
        while next_i > i + 1 and retro_tokens < chunk_overlap:
            next_i -= 1
            retro_tokens += line_records[next_i]["tokens"]
        if next_i <= i:
            next_i = j
        i = next_i

    return chunks


def _normalize_rows(matrix: np.ndarray) -> np.ndarray:
    norms = np.linalg.norm(matrix, axis=1, keepdims=True)
    norms = np.where(norms == 0, 1.0, norms)
    return (matrix / norms).astype(np.float32)


def _minmax(arr: np.ndarray) -> np.ndarray:
    if arr.size == 0:
        return arr.astype(np.float32)
    mn, mx = float(arr.min()), float(arr.max())
    if mx - mn < 1e-12:
        return np.zeros_like(arr, dtype=np.float32)
    return ((arr - mn) / (mx - mn)).astype(np.float32)


def _build_excerpt(text: str, max_chars: int = 360) -> str:
    cleaned = re.sub(r"\s+", " ", text).strip()
    if len(cleaned) <= max_chars:
        return cleaned
    return cleaned[: max_chars - 3].rstrip() + "..."


def _compute_tfidf_scores(query: str, texts: list[str]) -> np.ndarray:
    if not texts:
        return np.zeros((0,), dtype=np.float32)
    try:
        vectorizer = TfidfVectorizer(
            ngram_range=(1, 2),
            lowercase=True,
            token_pattern=LEXICAL_TOKEN_PATTERN,
        )
        matrix = vectorizer.fit_transform(texts)
        q_vec = vectorizer.transform([query])
        scores = cosine_similarity(q_vec, matrix).ravel()
        return np.clip(scores, 0.0, 1.0).astype(np.float32)
    except ValueError:
        # Vocabulario vacio (ej. texto con solo puntuacion)
        return np.zeros((len(texts),), dtype=np.float32)


def _safe_chat_index_dir(base_dir: Path, user_id: str, chat_id: str) -> Path:
    root = base_dir.resolve()
    target = (root / user_id / chat_id).resolve()
    if not target.is_relative_to(root):
        raise ValueError("Ruta de indice vectorial invalida.")
    return target


def _atomic_write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def _atomic_write_embeddings(path: Path, embeddings: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.parent / (path.stem + ".tmp.npz")
    np.savez_compressed(tmp, embeddings=embeddings.astype(np.float32))
    os.replace(tmp, path)


@dataclass(frozen=True)
class IndexSnapshot:
    backend: str
    chunks: list[dict[str, Any]]
    embeddings: np.ndarray | None
    embed_model: str | None
    version: str
    size_bytes: int
    updated_at: datetime | None


class BaseRAGService(ABC):
    """
    Contrato obligatorio del adaptador RAG.
    Permite reemplazar unicamente este modulo con cualquier motor RAG personalizado
    sin modificar el resto del backend.
    """

    @abstractmethod
    def index_markdown(
        self,
        user_id: str,
        chat_id: str,
        source_id: str,
        source_name: str,
        markdown_text: str,
        chunk_size: int,
        chunk_overlap: int,
    ) -> dict:
        raise NotImplementedError

    @abstractmethod
    def retrieve_context(
        self,
        user_id: str,
        chat_id: str,
        query: str,
        top_k: int,
    ) -> list[dict]:
        raise NotImplementedError

    @abstractmethod
    def delete_source(
        self,
        user_id: str,
        chat_id: str,
        source_id: str,
    ) -> bool:
        raise NotImplementedError

    def has_source_indexed(self, user_id: str, chat_id: str, source_id: str) -> bool:
        return False

    def delete_chat_index(self, user_id: str, chat_id: str) -> bool:
        return True

    def export_index(self, user_id: str, chat_id: str) -> IndexSnapshot | None:
        """Opcional: expone el indice del chat al explorador vectorial."""
        return None

    def embed_query(self, query: str) -> np.ndarray | None:
        """Opcional: vector (1, D) de la consulta. None si el motor no usa embeddings."""
        return None

    def is_query_cached(self, query: str) -> bool:
        """Opcional: indica si el vector de la consulta ya esta en cache."""
        return False


def retrieve_with_compat(
    rag_service: BaseRAGService,
    user_id: str,
    chat_id: str,
    query: str,
    top_k: int,
    hybrid_alpha: float | None = None,
) -> list[dict]:
    """
    Llama a retrieve_context respetando la firma estricta de 4 argumentos de BaseRAGService
    y pasando hybrid_alpha solo si la implementacion activa lo declara.
    """
    sig = inspect.signature(rag_service.retrieve_context)
    if hybrid_alpha is not None and "hybrid_alpha" in sig.parameters:
        return rag_service.retrieve_context(
            user_id=user_id,
            chat_id=chat_id,
            query=query,
            top_k=top_k,
            hybrid_alpha=hybrid_alpha,
        )
    return rag_service.retrieve_context(
        user_id=user_id,
        chat_id=chat_id,
        query=query,
        top_k=top_k,
    )


class MockRAGService(BaseRAGService):
    """
    Implementacion temporal funcional (sin APIs externas) usando persistencia JSON
    y recuperacion lexica TF-IDF aislada por (user_id, chat_id).
    """

    def __init__(self, base_dir: Path | None = None) -> None:
        self._base_dir = (base_dir or (settings.vector_db_path / "mock")).resolve()
        self._base_dir.mkdir(parents=True, exist_ok=True)
        self._locks: dict[tuple[str, str], threading.RLock] = {}
        self._locks_guard = threading.Lock()

    def _lock_for(self, user_id: str, chat_id: str) -> threading.RLock:
        key = (user_id, chat_id)
        with self._locks_guard:
            lock = self._locks.get(key)
            if lock is None:
                lock = threading.RLock()
                self._locks[key] = lock
            return lock

    def _chunks_path(self, user_id: str, chat_id: str) -> Path:
        return _safe_chat_index_dir(self._base_dir, user_id, chat_id) / "chunks.json"

    def _load_chunks(self, user_id: str, chat_id: str) -> list[dict[str, Any]]:
        path = self._chunks_path(user_id, chat_id)
        if not path.is_file():
            return []
        data = json.loads(path.read_text(encoding="utf-8"))
        # Doble verificacion de aislamiento por metadatos
        return [c for c in data if c.get("user_id") == user_id and c.get("chat_id") == chat_id]

    def index_markdown(
        self,
        user_id: str,
        chat_id: str,
        source_id: str,
        source_name: str,
        markdown_text: str,
        chunk_size: int,
        chunk_overlap: int,
    ) -> dict:
        new_chunks = chunk_markdown_with_locators(
            user_id=user_id,
            chat_id=chat_id,
            source_id=source_id,
            source_name=source_name,
            markdown_text=markdown_text,
            chunk_size=chunk_size,
            chunk_overlap=chunk_overlap,
        )
        with self._lock_for(user_id, chat_id):
            existing = [c for c in self._load_chunks(user_id, chat_id) if c.get("source_id") != source_id]
            merged = existing + new_chunks
            _atomic_write_json(self._chunks_path(user_id, chat_id), merged)

        return {
            "backend": "mock",
            "source_id": source_id,
            "chunk_count": len(new_chunks),
            "total_chat_chunks": len(merged),
        }

    def retrieve_context(
        self,
        user_id: str,
        chat_id: str,
        query: str,
        top_k: int,
        hybrid_alpha: float | None = None,
    ) -> list[dict]:
        del hybrid_alpha
        with self._lock_for(user_id, chat_id):
            chunks = self._load_chunks(user_id, chat_id)

        if not chunks or top_k <= 0:
            return []

        texts = [
            f"{c['source_name']} {c.get('heading_path', '')}\n{c['text']}" for c in chunks
        ]
        scores_lex = _compute_tfidf_scores(query, texts)
        order = np.argsort(scores_lex)[::-1][:top_k]

        results: list[dict[str, Any]] = []
        for rank, idx in enumerate(order, start=1):
            c = chunks[int(idx)]
            score = float(scores_lex[int(idx)])
            results.append(
                {
                    "rank": rank,
                    "chunk_id": c["chunk_id"],
                    "source_id": c["source_id"],
                    "source_name": c["source_name"],
                    "section": c["section"],
                    "heading_path": c.get("heading_path", c["section"]),
                    "line_start": c["line_start"],
                    "line_end": c["line_end"],
                    "locator": c["locator"],
                    "score": round(score, 4),
                    "score_dense": None,
                    "score_lexical": round(score, 4),
                    "text": c["text"],
                    "excerpt": _build_excerpt(c["text"]),
                    "tokens": c["tokens"],
                }
            )
        return results

    def delete_source(self, user_id: str, chat_id: str, source_id: str) -> bool:
        with self._lock_for(user_id, chat_id):
            existing = self._load_chunks(user_id, chat_id)
            remaining = [c for c in existing if c.get("source_id") != source_id]
            removed = len(remaining) != len(existing)
            if removed:
                _atomic_write_json(self._chunks_path(user_id, chat_id), remaining)
            return removed

    def has_source_indexed(self, user_id: str, chat_id: str, source_id: str) -> bool:
        with self._lock_for(user_id, chat_id):
            return any(c.get("source_id") == source_id for c in self._load_chunks(user_id, chat_id))

    def delete_chat_index(self, user_id: str, chat_id: str) -> bool:
        with self._lock_for(user_id, chat_id):
            target = _safe_chat_index_dir(self._base_dir, user_id, chat_id)
            if target.exists():
                shutil.rmtree(target, ignore_errors=True)
                return True
            return False

    def export_index(self, user_id: str, chat_id: str) -> IndexSnapshot:
        with self._lock_for(user_id, chat_id):
            chunks = self._load_chunks(user_id, chat_id)
            path = self._chunks_path(user_id, chat_id)
            if not chunks or not path.is_file():
                return IndexSnapshot(
                    backend="mock",
                    chunks=[],
                    embeddings=None,
                    embed_model=None,
                    version="empty",
                    size_bytes=0,
                    updated_at=None,
                )
            st = path.stat()
            return IndexSnapshot(
                backend="mock",
                chunks=chunks,
                embeddings=None,
                embed_model=None,
                version=f"{st.st_mtime_ns}-{st.st_size}",
                size_bytes=int(st.st_size),
                updated_at=datetime.fromtimestamp(st.st_mtime_ns / 1e9, tz=timezone.utc),
            )


class HybridR2RAGService(BaseRAGService):
    """
    Motor RAG de produccion basado en la configuracion ganadora R2 Hibrida de Parcial-2:
    - Embeddings asimetricos multilingues gemini-embedding-001 (3072d, normalizacion L2)
    - Senal lexica TF-IDF (unigramas + bigramas, preservando SKUs y codigos numericos)
    - Fusion parametrizable: alpha * denso + (1 - alpha) * lexico (default alpha = 0.65)
    - Localizadores verificables [archivo | seccion | Lx-Ly] con ruta jerarquica de encabezados
    - Persistencia particionada y aislada estrictamente por (user_id, chat_id)
    """

    def __init__(self, base_dir: Path | None = None) -> None:
        if not settings.GEMINI_API_KEY.strip():
            raise EnvironmentError("GEMINI_API_KEY es obligatoria para HybridR2RAGService.")
        self._client = genai.Client(api_key=settings.GEMINI_API_KEY.strip())
        self._embed_model = settings.GEMINI_EMBED_MODEL
        self._batch_size = max(1, settings.RAG_EMBED_BATCH_SIZE)
        self._base_dir = (base_dir or (settings.vector_db_path / "hybrid_r2")).resolve()
        self._base_dir.mkdir(parents=True, exist_ok=True)
        self._locks: dict[tuple[str, str], threading.RLock] = {}
        self._locks_guard = threading.Lock()
        self._query_cache: OrderedDict[str, np.ndarray] = OrderedDict()
        self._cache_lock = threading.Lock()
        self._cache_max = 256

    def _lock_for(self, user_id: str, chat_id: str) -> threading.RLock:
        key = (user_id, chat_id)
        with self._locks_guard:
            lock = self._locks.get(key)
            if lock is None:
                lock = threading.RLock()
                self._locks[key] = lock
            return lock

    def _paths(self, user_id: str, chat_id: str) -> tuple[Path, Path]:
        chat_dir = _safe_chat_index_dir(self._base_dir, user_id, chat_id)
        return chat_dir / "chunks.json", chat_dir / "embeddings.npz"

    def _embed_texts(self, texts: list[str], task_type: str) -> np.ndarray:
        if not texts:
            return np.zeros((0, 0), dtype=np.float32)

        if task_type == "RETRIEVAL_QUERY" and len(texts) == 1:
            cache_key = f"{self._embed_model}::{texts[0]}"
            with self._cache_lock:
                cached = self._query_cache.get(cache_key)
                if cached is not None:
                    self._query_cache.move_to_end(cache_key)
                    return cached

        vectors: list[list[float]] = []
        for start in range(0, len(texts), self._batch_size):
            batch = texts[start : start + self._batch_size]
            for attempt in range(4):
                try:
                    resp = self._client.models.embed_content(
                        model=self._embed_model,
                        contents=batch,
                        config=types.EmbedContentConfig(task_type=task_type),
                    )
                    vectors.extend([emb.values for emb in resp.embeddings])
                    break
                except Exception as exc:
                    if attempt < 3:
                        wait_s = 2 ** (attempt + 1)
                        logger.warning(
                            "Error en Gemini Embeddings (%s); reintentando en %ss...",
                            exc,
                            wait_s,
                        )
                        time.sleep(wait_s)
                    else:
                        raise

        arr = _normalize_rows(np.array(vectors, dtype=np.float32))
        if task_type == "RETRIEVAL_QUERY" and len(texts) == 1:
            cache_key = f"{self._embed_model}::{texts[0]}"
            with self._cache_lock:
                self._query_cache[cache_key] = arr
                self._query_cache.move_to_end(cache_key)
                while len(self._query_cache) > self._cache_max:
                    self._query_cache.popitem(last=False)
        return arr

    def _load_index(self, user_id: str, chat_id: str) -> tuple[list[dict[str, Any]], np.ndarray]:
        chunks_path, emb_path = self._paths(user_id, chat_id)
        if not chunks_path.is_file() or not emb_path.is_file():
            return [], np.zeros((0, 0), dtype=np.float32)

        raw_chunks = json.loads(chunks_path.read_text(encoding="utf-8"))
        with np.load(emb_path) as data:
            raw_emb = data["embeddings"].astype(np.float32)

        if len(raw_chunks) == 0 or raw_emb.shape[0] != len(raw_chunks):
            return [], np.zeros((0, 0), dtype=np.float32)

        # Filtro estricto de aislamiento por metadatos (user_id, chat_id)
        valid_indices = [
            idx
            for idx, c in enumerate(raw_chunks)
            if c.get("user_id") == user_id and c.get("chat_id") == chat_id
        ]
        if len(valid_indices) == len(raw_chunks):
            return raw_chunks, raw_emb

        filtered_chunks = [raw_chunks[idx] for idx in valid_indices]
        filtered_emb = raw_emb[valid_indices] if valid_indices else np.zeros((0, 0), dtype=np.float32)
        return filtered_chunks, filtered_emb

    def _save_index(
        self,
        user_id: str,
        chat_id: str,
        chunks: list[dict[str, Any]],
        embeddings: np.ndarray,
    ) -> None:
        chunks_path, emb_path = self._paths(user_id, chat_id)
        if not chunks:
            chunks_path.unlink(missing_ok=True)
            emb_path.unlink(missing_ok=True)
            return
        _atomic_write_json(chunks_path, chunks)
        _atomic_write_embeddings(emb_path, embeddings)

    def index_markdown(
        self,
        user_id: str,
        chat_id: str,
        source_id: str,
        source_name: str,
        markdown_text: str,
        chunk_size: int,
        chunk_overlap: int,
    ) -> dict:
        new_chunks = chunk_markdown_with_locators(
            user_id=user_id,
            chat_id=chat_id,
            source_id=source_id,
            source_name=source_name,
            markdown_text=markdown_text,
            chunk_size=chunk_size,
            chunk_overlap=chunk_overlap,
        )
        if not new_chunks:
            return {
                "backend": "hybrid_r2",
                "source_id": source_id,
                "chunk_count": 0,
                "total_chat_chunks": 0,
            }

        # Enriquecer el texto embebido con el encabezado jerarquico si no inicia con el
        texts_to_embed = [
            (
                f"{c['heading_path']}\n{c['text']}"
                if c.get("heading_path") and c["heading_path"] != "Inicio"
                else c["text"]
            )
            for c in new_chunks
        ]
        new_embeddings = self._embed_texts(texts_to_embed, task_type="RETRIEVAL_DOCUMENT")

        with self._lock_for(user_id, chat_id):
            old_chunks, old_emb = self._load_index(user_id, chat_id)
            keep_indices = [idx for idx, c in enumerate(old_chunks) if c.get("source_id") != source_id]

            if keep_indices and old_emb.size > 0 and old_emb.shape[1] == new_embeddings.shape[1]:
                kept_chunks = [old_chunks[idx] for idx in keep_indices]
                kept_emb = old_emb[keep_indices]
                merged_chunks = kept_chunks + new_chunks
                merged_emb = np.vstack([kept_emb, new_embeddings])
            else:
                merged_chunks = new_chunks
                merged_emb = new_embeddings

            self._save_index(user_id, chat_id, merged_chunks, merged_emb)

        return {
            "backend": "hybrid_r2",
            "embed_model": self._embed_model,
            "dimensions": int(new_embeddings.shape[1]),
            "source_id": source_id,
            "chunk_count": len(new_chunks),
            "total_chat_chunks": len(merged_chunks),
        }

    def retrieve_context(
        self,
        user_id: str,
        chat_id: str,
        query: str,
        top_k: int,
        hybrid_alpha: float | None = None,
    ) -> list[dict]:
        if top_k <= 0 or not query.strip():
            return []

        with self._lock_for(user_id, chat_id):
            chunks, embeddings = self._load_index(user_id, chat_id)

        if not chunks or embeddings.size == 0:
            return []

        alpha = settings.RAG_HYBRID_ALPHA if hybrid_alpha is None else max(0.0, min(1.0, float(hybrid_alpha)))
        q_vec = self._embed_texts([query], task_type="RETRIEVAL_QUERY")

        raw_dense = (embeddings @ q_vec.T).ravel().astype(np.float32)
        dense_clipped = np.clip(raw_dense, 0.0, 1.0)

        lexical_corpus = [
            f"{c['source_name']} {c.get('heading_path', '')}\n{c['text']}" for c in chunks
        ]
        scores_lex = _compute_tfidf_scores(query, lexical_corpus)

        if len(chunks) == 1:
            score_mix = alpha * dense_clipped + (1.0 - alpha) * scores_lex
            order = np.array([0], dtype=int)
        else:
            dense_norm = _minmax(raw_dense)
            lex_norm = _minmax(scores_lex)
            # Si la senal lexica es 0 para todos los chunks, usar el ranking denso puro
            if float(scores_lex.max()) < 1e-12:
                rank_scores = dense_norm
                score_mix = dense_clipped
            else:
                rank_scores = alpha * dense_norm + (1.0 - alpha) * lex_norm
                # Puntuacion interpretable en [0, 1] para visualizacion y trazabilidad
                score_mix = np.clip(alpha * dense_clipped + (1.0 - alpha) * scores_lex, 0.0, 1.0)
            order = np.argsort(rank_scores)[::-1][:top_k]

        results: list[dict[str, Any]] = []
        for rank, idx in enumerate(order, start=1):
            i = int(idx)
            c = chunks[i]
            results.append(
                {
                    "rank": rank,
                    "chunk_id": c["chunk_id"],
                    "source_id": c["source_id"],
                    "source_name": c["source_name"],
                    "section": c["section"],
                    "heading_path": c.get("heading_path", c["section"]),
                    "line_start": c["line_start"],
                    "line_end": c["line_end"],
                    "locator": c["locator"],
                    "score": round(float(score_mix[i]), 4),
                    "score_dense": round(float(dense_clipped[i]), 4),
                    "score_lexical": round(float(scores_lex[i]), 4),
                    "text": c["text"],
                    "excerpt": _build_excerpt(c["text"]),
                    "tokens": c["tokens"],
                }
            )
        return results

    def delete_source(self, user_id: str, chat_id: str, source_id: str) -> bool:
        with self._lock_for(user_id, chat_id):
            old_chunks, old_emb = self._load_index(user_id, chat_id)
            keep_indices = [idx for idx, c in enumerate(old_chunks) if c.get("source_id") != source_id]
            if len(keep_indices) == len(old_chunks):
                return False
            if not keep_indices:
                self._save_index(user_id, chat_id, [], np.zeros((0, 0), dtype=np.float32))
            else:
                remaining_chunks = [old_chunks[idx] for idx in keep_indices]
                remaining_emb = old_emb[keep_indices]
                self._save_index(user_id, chat_id, remaining_chunks, remaining_emb)
            return True

    def has_source_indexed(self, user_id: str, chat_id: str, source_id: str) -> bool:
        with self._lock_for(user_id, chat_id):
            chunks, _ = self._load_index(user_id, chat_id)
            return any(c.get("source_id") == source_id for c in chunks)

    def delete_chat_index(self, user_id: str, chat_id: str) -> bool:
        with self._lock_for(user_id, chat_id):
            target = _safe_chat_index_dir(self._base_dir, user_id, chat_id)
            if target.exists():
                shutil.rmtree(target, ignore_errors=True)
                return True
            return False

    def export_index(self, user_id: str, chat_id: str) -> IndexSnapshot:
        with self._lock_for(user_id, chat_id):
            chunks, embeddings = self._load_index(user_id, chat_id)
            chunks_path, emb_path = self._paths(user_id, chat_id)
            if not chunks or embeddings.size == 0 or not emb_path.is_file():
                return IndexSnapshot(
                    backend="hybrid_r2",
                    chunks=[],
                    embeddings=None,
                    embed_model=self._embed_model,
                    version="empty",
                    size_bytes=0,
                    updated_at=None,
                )
            emb_stat = emb_path.stat()
            chunks_size = chunks_path.stat().st_size if chunks_path.is_file() else 0
            return IndexSnapshot(
                backend="hybrid_r2",
                chunks=chunks,
                embeddings=embeddings,
                embed_model=self._embed_model,
                version=f"{emb_stat.st_mtime_ns}-{emb_stat.st_size}",
                size_bytes=int(emb_stat.st_size + chunks_size),
                updated_at=datetime.fromtimestamp(emb_stat.st_mtime_ns / 1e9, tz=timezone.utc),
            )

    def embed_query(self, query: str) -> np.ndarray:
        return self._embed_texts([query], task_type="RETRIEVAL_QUERY")

    def is_query_cached(self, query: str) -> bool:
        cache_key = f"{self._embed_model}::{query}"
        with self._cache_lock:
            return cache_key in self._query_cache


_rag_service_instance: BaseRAGService | None = None
_rag_service_lock = threading.Lock()


def reset_rag_service() -> None:
    global _rag_service_instance
    with _rag_service_lock:
        _rag_service_instance = None


def get_rag_service() -> BaseRAGService:
    global _rag_service_instance
    if _rag_service_instance is not None:
        return _rag_service_instance

    with _rag_service_lock:
        if _rag_service_instance is not None:
            return _rag_service_instance

        backend = settings.RAG_BACKEND.strip().lower()
        if backend == "mock":
            logger.info("Inicializando MockRAGService (RAG_BACKEND=mock).")
            _rag_service_instance = MockRAGService()
        elif not settings.GEMINI_API_KEY.strip():
            logger.warning(
                "GEMINI_API_KEY no configurada; activando MockRAGService como fallback."
            )
            _rag_service_instance = MockRAGService()
        else:
            logger.info(
                "Inicializando HybridR2RAGService (modelo=%s, alpha=%.2f).",
                settings.GEMINI_EMBED_MODEL,
                settings.RAG_HYBRID_ALPHA,
            )
            _rag_service_instance = HybridR2RAGService()

        return _rag_service_instance
