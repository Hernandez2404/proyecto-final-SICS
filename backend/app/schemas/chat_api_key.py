from datetime import datetime

from pydantic import BaseModel, Field


class ChatApiKeyCreateRequest(BaseModel):
    save_history: bool = Field(
        default=False,
        description="Si es true, las consultas externas con esta key se guardan en el historial del chat.",
    )


class ChatApiKeyUpdate(BaseModel):
    is_active: bool | None = None
    save_history: bool | None = None


class ChatApiKeyStatus(BaseModel):
    exists: bool
    chat_id: str
    endpoint_path: str
    key_prefix: str | None = None
    is_active: bool = False
    save_history: bool = False
    request_count: int = 0
    last_used_at: datetime | None = None
    created_at: datetime | None = None


class ChatApiKeyCreated(BaseModel):
    chat_id: str
    endpoint_path: str
    api_key: str = Field(..., description="Clave completa visible una unica vez al generarla.")
    key_prefix: str
    is_active: bool = True
    save_history: bool = False
    created_at: datetime
