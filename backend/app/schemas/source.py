from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, HttpUrl


class SourceUrlCreate(BaseModel):
    url: HttpUrl = Field(..., description="URL publica a ingerir y convertir a Markdown")


class SourceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    chat_id: str
    user_id: str
    source_type: Literal["file", "url", "tabular"]
    original_name: str
    status: Literal["pending", "indexed", "error"]
    error_message: str | None = None
    chunk_count: int = 0
    has_tabular_summary: bool = False
    created_at: datetime


class SourceMarkdownPreview(BaseModel):
    source_id: str
    original_name: str
    source_type: Literal["file", "url", "tabular"]
    markdown: str
    tabular_summary: dict[str, Any] | None = None
