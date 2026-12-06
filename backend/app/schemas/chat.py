from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class ChatConfig(BaseModel):
    ingestion_mode: Literal["script", "llm"] = Field(
        default="script",
        description="Modo de conversion a Markdown: 'script' (rapido) o 'llm' (multimodal).",
    )
    chunk_size: int = Field(
        default=800,
        ge=200,
        le=2000,
        description="Tamano maximo de chunk en tokens (cl100k_base).",
    )
    chunk_overlap: int = Field(
        default=150,
        ge=0,
        le=500,
        description="Solapamiento entre chunks consecutivos en tokens.",
    )
    top_k: int = Field(
        default=5,
        ge=1,
        le=15,
        description="Cantidad de fragmentos recuperados por consulta.",
    )
    temperature: float = Field(
        default=0.2,
        ge=0.0,
        le=1.0,
        description="Temperatura de generacion del LLM.",
    )
    output_mode: Literal["chat", "report"] = Field(
        default="chat",
        description="Modo de salida por defecto: 'chat' (consulta puntual) o 'report' (reporte estructurado).",
    )
    system_role: str = Field(
        default="Analista documental experto",
        min_length=3,
        max_length=300,
        description="Rol de sistema para el asistente (ej. 'Analista de inventarios y demanda').",
    )
    hybrid_alpha: float = Field(
        default=0.65,
        ge=0.0,
        le=1.0,
        description="Peso de la senal densa en la busqueda hibrida R2 (0.65 densa + 0.35 lexica TF-IDF).",
    )

    @field_validator("system_role")
    @classmethod
    def clean_system_role(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 3:
            raise ValueError("system_role debe tener al menos 3 caracteres.")
        return cleaned

    @model_validator(mode="after")
    def validate_overlap_vs_chunk_size(self) -> "ChatConfig":
        if self.chunk_overlap >= self.chunk_size:
            raise ValueError("chunk_overlap debe ser estrictamente menor que chunk_size.")
        return self


class ChatConfigUpdate(BaseModel):
    ingestion_mode: Literal["script", "llm"] | None = None
    chunk_size: int | None = Field(default=None, ge=200, le=2000)
    chunk_overlap: int | None = Field(default=None, ge=0, le=500)
    top_k: int | None = Field(default=None, ge=1, le=15)
    temperature: float | None = Field(default=None, ge=0.0, le=1.0)
    output_mode: Literal["chat", "report"] | None = None
    system_role: str | None = Field(default=None, min_length=3, max_length=300)
    hybrid_alpha: float | None = Field(default=None, ge=0.0, le=1.0)


class ChatCreate(BaseModel):
    title: str = Field(default="Nuevo chat", min_length=1, max_length=200)
    config: ChatConfig | None = None

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("El titulo del chat no puede estar vacio.")
        return cleaned


class ChatUpdate(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("El titulo del chat no puede estar vacio.")
        return cleaned


class ChatResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    user_id: str
    title: str
    config: ChatConfig
    source_count: int = 0
    message_count: int = 0
    created_at: datetime
    updated_at: datetime
