from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class CitationItem(BaseModel):
    chunk_id: str | None = None
    source_id: str
    source_name: str
    locator: str
    section: str
    line_start: int | None = None
    line_end: int | None = None
    score: float
    score_dense: float | None = None
    score_lexical: float | None = None
    excerpt: str
    verified: bool = True


class ChatQueryRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=8000, description="Pregunta o instruccion del usuario")
    output_mode: Literal["chat", "report"] | None = Field(
        default=None,
        description="Sobrescribe temporalmente el modo de salida configurado en el chat.",
    )


class MessageResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    chat_id: str
    role: Literal["user", "assistant"]
    output_mode: Literal["chat", "report"]
    content: str
    citations: list[CitationItem] = Field(default_factory=list)
    created_at: datetime


class ChatTurnResponse(BaseModel):
    user_message: MessageResponse
    assistant_message: MessageResponse
