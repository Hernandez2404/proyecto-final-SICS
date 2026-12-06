from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator


class EmbeddingInfo(BaseModel):
    model: str
    dimensions: int
    normalized: bool = True


class LexicalInfo(BaseModel):
    method: str = "tfidf"
    ngram_range: list[int] = Field(default_factory=lambda: [1, 2])


class ProjectionInfo(BaseModel):
    method: Literal["pca", "lsa_tfidf"]
    components: int = 3
    explained_variance_ratio: list[float]
    explained_variance_total: float


class VectorSpaceStats(BaseModel):
    total_chunks: int
    total_tokens: int
    total_sources: int
    avg_tokens_per_chunk: float
    index_size_bytes: int
    updated_at: datetime | None = None
    truncated: bool = False
    sources_missing_in_index: list[str] = Field(default_factory=list)


class VectorSpaceSourceSummary(BaseModel):
    source_id: str
    source_name: str
    chunk_count: int
    tokens: int


class VectorPoint(BaseModel):
    chunk_id: str
    source_id: str
    source_name: str
    section: str
    heading_path: str
    line_start: int
    line_end: int
    tokens: int
    xyz: list[float]
    excerpt: str | None = None


class VectorSpaceResponse(BaseModel):
    chat_id: str
    index_version: str
    backend: str
    embedding: EmbeddingInfo | None = None
    lexical: LexicalInfo = Field(default_factory=LexicalInfo)
    projection: ProjectionInfo | None = None
    stats: VectorSpaceStats
    sources: list[VectorSpaceSourceSummary] = Field(default_factory=list)
    points: list[VectorPoint] = Field(default_factory=list)


class ChunkVectorData(BaseModel):
    dimensions: int
    norm: float
    values: list[float]


class ChunkNeighbor(BaseModel):
    chunk_id: str
    source_name: str
    similarity: float


class VectorChunkDetail(BaseModel):
    chunk_id: str
    source_id: str
    source_name: str
    section: str
    heading_path: str
    line_start: int
    line_end: int
    tokens: int
    locator: str
    text: str
    xyz: list[float]
    vector: ChunkVectorData | None = None
    neighbors: list[ChunkNeighbor] = Field(default_factory=list)


class VectorProbeRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=2000)
    top_k: int | None = Field(default=None, ge=1, le=15)
    hybrid_alpha: float | None = Field(default=None, ge=0.0, le=1.0)

    @field_validator("query")
    @classmethod
    def clean_query(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("La consulta no puede estar vacia.")
        return cleaned


class VectorProbeResultItem(BaseModel):
    rank: int
    chunk_id: str
    score: float
    score_dense: float | None = None
    score_lexical: float | None = None


class VectorProbeResponse(BaseModel):
    query_xyz: list[float] | None = None
    top_k: int
    hybrid_alpha: float
    lexical_only: bool
    embedding_cached: bool
    elapsed_ms: int
    results: list[VectorProbeResultItem] = Field(default_factory=list)
