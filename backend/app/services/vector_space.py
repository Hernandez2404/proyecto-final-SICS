from __future__ import annotations

from collections import OrderedDict, deque
from dataclasses import dataclass
import logging
import re
import threading
import time
from typing import Any

from fastapi import HTTPException, status
import numpy as np
from sklearn.decomposition import PCA, TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.chat import Chat, default_chat_config
from app.models.source import Source
from app.schemas.vector_space import (
    ChunkNeighbor,
    ChunkVectorData,
    EmbeddingInfo,
    LexicalInfo,
    ProjectionInfo,
    VectorChunkDetail,
    VectorPoint,
    VectorProbeRequest,
    VectorProbeResponse,
    VectorProbeResultItem,
    VectorSpaceResponse,
    VectorSpaceSourceSummary,
    VectorSpaceStats,
)
from app.services.rag_adapter import (
    LEXICAL_TOKEN_PATTERN,
    IndexSnapshot,
    get_rag_service,
    retrieve_with_compat,
)

logger = logging.getLogger(__name__)

CHUNK_ID_PATTERN = re.compile(r"^[0-9a-fA-F-]{36}::c\d{4,}$")


def _short_excerpt(text: str, max_chars: int = 160) -> str:
    cleaned = re.sub(r"\s+", " ", text or "").strip()
    if len(cleaned) <= max_chars:
        return cleaned
    return cleaned[: max_chars - 3].rstrip() + "..."


def _round_xyz(vec: np.ndarray) -> list[float]:
    return [round(float(v), 4) for v in vec[:3]]


@dataclass(frozen=True)
class Projection:
    method: str                                 # "pca" | "lsa_tfidf"
    components: np.ndarray                      # (3, D) float32
    mean: np.ndarray | None                     # (D,) float32 solo PCA
    scale: float                                # lleva las coordenadas a [-1, 1]
    explained: list[float]                      # varianza explicada por componente (3 valores)
    vectorizer: TfidfVectorizer | None = None   # solo LSA

    def transform(self, x) -> np.ndarray:
        """x: (M, D) denso para PCA o matriz dispersa TF-IDF para LSA."""
        if self.components.shape[1] == 0:
            rows = x.shape[0] if hasattr(x, "shape") else len(x)
            return np.zeros((rows, 3), dtype=np.float32)
        if self.mean is not None:
            x = np.asarray(x, dtype=np.float32) - self.mean
        coords = np.asarray(x @ self.components.T, dtype=np.float32)
        return coords / self.scale


def _stable_signs(comps: np.ndarray) -> np.ndarray:
    """Fija la carga de mayor magnitud de cada componente como positiva para evitar giros bruscos."""
    idx = np.abs(comps).argmax(axis=1)
    signs = np.sign(comps[np.arange(comps.shape[0]), idx])
    signs[signs == 0] = 1.0
    return (comps * signs[:, None]).astype(np.float32)


def _pad3(comps: np.ndarray, d: int) -> np.ndarray:
    if comps.shape[0] >= 3:
        return comps[:3].astype(np.float32)
    return np.vstack([comps, np.zeros((3 - comps.shape[0], d), dtype=np.float32)]).astype(np.float32)


def fit_pca(emb: np.ndarray) -> Projection:
    arr = np.asarray(emb, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[0] == 0:
        d = int(arr.shape[1]) if arr.ndim == 2 else 0
        return Projection("pca", np.zeros((3, d), dtype=np.float32), np.zeros((d,), dtype=np.float32), 1.0, [0.0, 0.0, 0.0])

    n, d = arr.shape
    mean = arr.mean(axis=0).astype(np.float32)
    k = min(3, n - 1, d)
    if k <= 0:
        return Projection("pca", np.zeros((3, d), dtype=np.float32), mean, 1.0, [0.0, 0.0, 0.0])

    # 'full' hasta 800 filas garantiza invariancia exacta a permutaciones; 'randomized' acelera >800
    if n > 800:
        pca = PCA(n_components=k, svd_solver="randomized", iterated_power=7, random_state=42)
    else:
        pca = PCA(n_components=k, svd_solver="full", random_state=42)

    pca.fit(arr)
    comps = _pad3(_stable_signs(pca.components_.astype(np.float32)), d)
    coords = (arr - mean) @ comps.T
    max_abs = float(np.abs(coords).max())
    scale = max_abs if max_abs > 1e-12 else 1.0
    explained = [round(float(v), 4) for v in pca.explained_variance_ratio_] + [0.0] * (3 - k)
    return Projection("pca", comps, mean, scale, explained)


def _fit_lsa_with_matrix(texts: list[str]) -> tuple[Projection, Any | None]:
    if not texts:
        return Projection("lsa_tfidf", np.zeros((3, 0), dtype=np.float32), None, 1.0, [0.0, 0.0, 0.0], None), None

    vectorizer = TfidfVectorizer(
        ngram_range=(1, 2),
        lowercase=True,
        token_pattern=LEXICAL_TOKEN_PATTERN,
    )
    try:
        matrix = vectorizer.fit_transform(texts)
    except ValueError:
        return Projection("lsa_tfidf", np.zeros((3, 0), dtype=np.float32), None, 1.0, [0.0, 0.0, 0.0], None), None

    n, d = matrix.shape
    k = min(3, n - 1, d - 1)
    if k <= 0:
        return Projection("lsa_tfidf", np.zeros((3, d), dtype=np.float32), None, 1.0, [0.0, 0.0, 0.0], vectorizer), matrix

    svd = TruncatedSVD(n_components=k, random_state=42)
    svd.fit(matrix)
    comps = _pad3(_stable_signs(svd.components_.astype(np.float32)), d)
    coords = np.asarray(matrix @ comps.T, dtype=np.float32)
    max_abs = float(np.abs(coords).max())
    scale = max_abs if max_abs > 1e-12 else 1.0
    explained = [round(float(v), 4) for v in svd.explained_variance_ratio_] + [0.0] * (3 - k)
    return Projection("lsa_tfidf", comps, None, scale, explained, vectorizer), matrix


def fit_lsa(texts: list[str]) -> Projection:
    projection, _ = _fit_lsa_with_matrix(texts)
    return projection


@dataclass
class _CachedSpaceEntry:
    snapshot: IndexSnapshot
    projection: Projection | None
    coords: np.ndarray
    chunk_index: dict[str, int]
    tfidf_matrix: Any | None = None


class VectorSpaceService:
    """
    Gestiona proyecciones 3D (PCA / LSA), cache LRU por version de indice,
    inspeccion de fragmentos individuales, vecinos cercanos y sondas en vivo
    con limite de frecuencia por usuario.
    """

    def __init__(self) -> None:
        self._cache: OrderedDict[tuple[str, str, str], _CachedSpaceEntry] = OrderedDict()
        self._cache_lock = threading.Lock()
        self._probe_hits: dict[str, deque[float]] = {}
        self._probe_lock = threading.Lock()

    def forget(self, user_id: str, chat_id: str) -> None:
        with self._cache_lock:
            stale = [k for k in self._cache if k[0] == user_id and k[1] == chat_id]
            for k in stale:
                del self._cache[k]

    def reset_rate_limits(self) -> None:
        with self._probe_lock:
            self._probe_hits.clear()

    def clear_cache(self) -> None:
        with self._cache_lock:
            self._cache.clear()

    def _enforce_probe_rate_limit(self, user_id: str) -> None:
        limit = max(1, int(settings.VECTOR_SPACE_PROBE_PER_MINUTE))
        now = time.monotonic()
        cutoff = now - 60.0
        with self._probe_lock:
            bucket = self._probe_hits.setdefault(user_id, deque())
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= limit:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Demasiadas consultas de exploracion. Espera unos segundos e intentalo de nuevo.",
                )
            bucket.append(now)

    def _get_or_compute_entry(self, user_id: str, chat_id: str) -> _CachedSpaceEntry:
        rag_service = get_rag_service()
        snapshot = rag_service.export_index(user_id, chat_id)
        if snapshot is None:
            raise HTTPException(
                status_code=status.HTTP_501_NOT_IMPLEMENTED,
                detail="El motor RAG activo no permite explorar el indice.",
            )

        cache_key = (user_id, chat_id, snapshot.version)
        with self._cache_lock:
            cached = self._cache.get(cache_key)
            if cached is not None:
                self._cache.move_to_end(cache_key)
                return cached

        chunks = snapshot.chunks
        chunk_index = {c["chunk_id"]: i for i, c in enumerate(chunks)}

        if not chunks:
            entry = _CachedSpaceEntry(
                snapshot=snapshot,
                projection=None,
                coords=np.zeros((0, 3), dtype=np.float32),
                chunk_index=chunk_index,
                tfidf_matrix=None,
            )
        elif snapshot.embeddings is not None and snapshot.embeddings.size > 0:
            proj = fit_pca(snapshot.embeddings)
            coords = proj.transform(snapshot.embeddings)
            entry = _CachedSpaceEntry(
                snapshot=snapshot,
                projection=proj,
                coords=coords,
                chunk_index=chunk_index,
                tfidf_matrix=None,
            )
        else:
            lexical_texts = [
                f"{c['source_name']} {c.get('heading_path', '')}\n{c['text']}" for c in chunks
            ]
            proj, tfidf_matrix = _fit_lsa_with_matrix(lexical_texts)
            if tfidf_matrix is not None and proj.components.shape[1] > 0:
                coords = proj.transform(tfidf_matrix)
            else:
                coords = np.zeros((len(chunks), 3), dtype=np.float32)
            entry = _CachedSpaceEntry(
                snapshot=snapshot,
                projection=proj,
                coords=coords,
                chunk_index=chunk_index,
                tfidf_matrix=tfidf_matrix,
            )

        max_entries = max(1, int(settings.VECTOR_SPACE_CACHE_SIZE))
        with self._cache_lock:
            # Descartar versiones anteriores del mismo chat para liberar slots
            stale = [k for k in self._cache if k[0] == user_id and k[1] == chat_id and k != cache_key]
            for k in stale:
                del self._cache[k]
            self._cache[cache_key] = entry
            self._cache.move_to_end(cache_key)
            while len(self._cache) > max_entries:
                self._cache.popitem(last=False)

        return entry

    def get_space(
        self,
        db: Session,
        chat: Chat,
        include_excerpt: bool = True,
    ) -> VectorSpaceResponse:
        entry = self._get_or_compute_entry(chat.user_id, chat.id)
        snap = entry.snapshot
        chunks = snap.chunks

        # Comparar fuentes marcadas 'indexed' en BD con las presentes en el indice vectorial
        db_indexed_source_ids = db.execute(
            select(Source.id).where(
                Source.chat_id == chat.id,
                Source.user_id == chat.user_id,
                Source.status == "indexed",
            )
        ).scalars().all()
        indexed_in_snapshot = {c["source_id"] for c in chunks}
        missing_in_index = [sid for sid in db_indexed_source_ids if sid not in indexed_in_snapshot]

        # Agregacion por fuente
        source_agg: dict[str, dict[str, Any]] = {}
        total_tokens = 0
        for c in chunks:
            toks = int(c.get("tokens", 0))
            total_tokens += toks
            sid = c["source_id"]
            if sid not in source_agg:
                source_agg[sid] = {
                    "source_id": sid,
                    "source_name": c["source_name"],
                    "chunk_count": 0,
                    "tokens": 0,
                }
            source_agg[sid]["chunk_count"] += 1
            source_agg[sid]["tokens"] += toks

        total_chunks = len(chunks)
        avg_tokens = round(total_tokens / total_chunks, 1) if total_chunks > 0 else 0.0

        max_points = max(1, int(settings.VECTOR_SPACE_MAX_POINTS))
        truncated = total_chunks > max_points
        if truncated:
            selected_indices = np.linspace(0, total_chunks - 1, max_points, dtype=int).tolist()
        else:
            selected_indices = list(range(total_chunks))

        points = [
            VectorPoint(
                chunk_id=chunks[i]["chunk_id"],
                source_id=chunks[i]["source_id"],
                source_name=chunks[i]["source_name"],
                section=chunks[i]["section"],
                heading_path=chunks[i].get("heading_path", chunks[i]["section"]),
                line_start=int(chunks[i]["line_start"]),
                line_end=int(chunks[i]["line_end"]),
                tokens=int(chunks[i].get("tokens", 0)),
                xyz=_round_xyz(entry.coords[i]),
                excerpt=_short_excerpt(chunks[i]["text"], 160) if include_excerpt else None,
            )
            for i in selected_indices
        ]

        embedding_info: EmbeddingInfo | None = None
        if snap.backend != "mock" and snap.embed_model:
            dims = int(snap.embeddings.shape[1]) if (snap.embeddings is not None and snap.embeddings.ndim == 2) else 0
            embedding_info = EmbeddingInfo(model=snap.embed_model, dimensions=dims, normalized=True)

        projection_info: ProjectionInfo | None = None
        if entry.projection is not None:
            explained_total = round(min(1.0, sum(entry.projection.explained)), 4)
            projection_info = ProjectionInfo(
                method=entry.projection.method,
                components=3,
                explained_variance_ratio=entry.projection.explained,
                explained_variance_total=explained_total,
            )

        return VectorSpaceResponse(
            chat_id=chat.id,
            index_version=snap.version,
            backend=snap.backend,
            embedding=embedding_info,
            lexical=LexicalInfo(method="tfidf", ngram_range=[1, 2]),
            projection=projection_info,
            stats=VectorSpaceStats(
                total_chunks=total_chunks,
                total_tokens=total_tokens,
                total_sources=len(source_agg),
                avg_tokens_per_chunk=avg_tokens,
                index_size_bytes=snap.size_bytes,
                updated_at=snap.updated_at,
                truncated=truncated,
                sources_missing_in_index=missing_in_index,
            ),
            sources=[VectorSpaceSourceSummary(**s) for s in source_agg.values()],
            points=points,
        )

    def get_chunk_detail(self, chat: Chat, chunk_id: str) -> VectorChunkDetail:
        if not CHUNK_ID_PATTERN.match(chunk_id):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=[
                    {
                        "loc": ["path", "chunk_id"],
                        "msg": "Formato de chunk_id invalido.",
                        "type": "value_error",
                    }
                ],
            )

        entry = self._get_or_compute_entry(chat.user_id, chat.id)
        idx = entry.chunk_index.get(chunk_id)
        if idx is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Fragmento no encontrado.",
            )

        snap = entry.snapshot
        chunks = snap.chunks
        chunk = chunks[idx]

        vector_data: ChunkVectorData | None = None
        neighbors: list[ChunkNeighbor] = []

        if snap.embeddings is not None and snap.embeddings.size > 0:
            vec = snap.embeddings[idx]
            vector_data = ChunkVectorData(
                dimensions=int(vec.shape[0]),
                norm=round(float(np.linalg.norm(vec)), 6),
                values=[round(float(v), 5) for v in vec],
            )
            if len(chunks) > 1:
                sims = (snap.embeddings @ vec).ravel()
                sims[idx] = -np.inf
                top_k = min(5, len(chunks) - 1)
                top_idx = np.argsort(sims)[::-1][:top_k]
                neighbors = [
                    ChunkNeighbor(
                        chunk_id=chunks[int(j)]["chunk_id"],
                        source_name=chunks[int(j)]["source_name"],
                        similarity=round(float(sims[int(j)]), 4),
                    )
                    for j in top_idx
                ]
        elif entry.tfidf_matrix is not None and len(chunks) > 1:
            sims = cosine_similarity(entry.tfidf_matrix[idx], entry.tfidf_matrix).ravel()
            sims[idx] = -np.inf
            top_k = min(5, len(chunks) - 1)
            top_idx = np.argsort(sims)[::-1][:top_k]
            neighbors = [
                ChunkNeighbor(
                    chunk_id=chunks[int(j)]["chunk_id"],
                    source_name=chunks[int(j)]["source_name"],
                    similarity=round(float(sims[int(j)]), 4),
                )
                for j in top_idx
            ]

        return VectorChunkDetail(
            chunk_id=chunk["chunk_id"],
            source_id=chunk["source_id"],
            source_name=chunk["source_name"],
            section=chunk["section"],
            heading_path=chunk.get("heading_path", chunk["section"]),
            line_start=int(chunk["line_start"]),
            line_end=int(chunk["line_end"]),
            tokens=int(chunk.get("tokens", 0)),
            locator=chunk["locator"],
            text=chunk["text"],
            xyz=_round_xyz(entry.coords[idx]),
            vector=vector_data,
            neighbors=neighbors,
        )

    def probe(self, chat: Chat, payload: VectorProbeRequest) -> VectorProbeResponse:
        self._enforce_probe_rate_limit(chat.user_id)
        t0 = time.perf_counter()

        entry = self._get_or_compute_entry(chat.user_id, chat.id)
        snap = entry.snapshot
        rag_service = get_rag_service()

        chat_cfg = {**default_chat_config(), **(chat.config or {})}
        effective_top_k = payload.top_k if payload.top_k is not None else int(chat_cfg.get("top_k", settings.RAG_DEFAULT_TOP_K))
        effective_alpha = (
            payload.hybrid_alpha
            if payload.hybrid_alpha is not None
            else float(chat_cfg.get("hybrid_alpha", settings.RAG_HYBRID_ALPHA))
        )

        logger.debug("Probe en espacio vectorial chat=%s query=%r", chat.id, payload.query)

        if not snap.chunks or entry.projection is None:
            elapsed_ms = int(round((time.perf_counter() - t0) * 1000))
            return VectorProbeResponse(
                query_xyz=None,
                top_k=effective_top_k,
                hybrid_alpha=effective_alpha,
                lexical_only=(snap.backend == "mock"),
                embedding_cached=False,
                elapsed_ms=elapsed_ms,
                results=[],
            )

        was_cached = rag_service.is_query_cached(payload.query)

        try:
            raw_results = retrieve_with_compat(
                rag_service=rag_service,
                user_id=chat.user_id,
                chat_id=chat.id,
                query=payload.query,
                top_k=effective_top_k,
                hybrid_alpha=effective_alpha,
            )
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"No se pudo calcular el vector de la consulta: {exc}",
            ) from exc

        query_xyz: list[float] | None = None
        if snap.backend != "mock":
            try:
                q_vec = rag_service.embed_query(payload.query)
            except Exception as exc:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=f"No se pudo calcular el vector de la consulta: {exc}",
                ) from exc
            if q_vec is not None and q_vec.size > 0:
                query_xyz = _round_xyz(entry.projection.transform(q_vec)[0])
        else:
            if entry.projection.vectorizer is not None and entry.projection.components.shape[1] > 0:
                q_tfidf = entry.projection.vectorizer.transform([payload.query])
                query_xyz = _round_xyz(entry.projection.transform(q_tfidf)[0])
            else:
                query_xyz = [0.0, 0.0, 0.0]

        results = [
            VectorProbeResultItem(
                rank=int(item["rank"]),
                chunk_id=item["chunk_id"],
                score=float(item["score"]),
                score_dense=item.get("score_dense"),
                score_lexical=item.get("score_lexical"),
            )
            for item in raw_results
        ]

        if snap.backend == "mock":
            lexical_only = True
        else:
            lexical_only = bool(results) and all((r.score_lexical or 0.0) <= 1e-12 for r in results)

        elapsed_ms = int(round((time.perf_counter() - t0) * 1000))
        return VectorProbeResponse(
            query_xyz=query_xyz,
            top_k=effective_top_k,
            hybrid_alpha=effective_alpha,
            lexical_only=lexical_only,
            embedding_cached=was_cached,
            elapsed_ms=elapsed_ms,
            results=results,
        )


_vector_space_service: VectorSpaceService | None = None
_vector_space_lock = threading.Lock()


def get_vector_space_service() -> VectorSpaceService:
    global _vector_space_service
    if _vector_space_service is not None:
        return _vector_space_service
    with _vector_space_lock:
        if _vector_space_service is None:
            _vector_space_service = VectorSpaceService()
        return _vector_space_service
