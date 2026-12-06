from datetime import datetime, timezone
from typing import Any
import uuid

from sqlalchemy import DateTime, ForeignKey, Index, JSON, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.config import settings
from app.db.base import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def default_chat_config() -> dict[str, Any]:
    default_provider = settings.LLM_PROVIDER.strip().lower()
    if default_provider not in {"deepseek", "gemini"}:
        default_provider = "deepseek"
    default_model = (
        settings.GEMINI_LLM_MODEL if default_provider == "gemini" else settings.DEEPSEEK_MODEL
    )
    return {
        "ingestion_mode": "script",
        "chunk_size": settings.RAG_DEFAULT_CHUNK_SIZE,
        "chunk_overlap": settings.RAG_DEFAULT_CHUNK_OVERLAP,
        "top_k": settings.RAG_DEFAULT_TOP_K,
        "temperature": 0.2,
        "output_mode": "chat",
        "system_role": "Analista documental experto",
        "hybrid_alpha": settings.RAG_HYBRID_ALPHA,
        "llm_source": "server",
        "llm_provider": default_provider,
        "llm_model": default_model,
        "llm_credential_id": None,
    }


class Chat(Base):
    __tablename__ = "chats"
    __table_args__ = (
        Index("ix_chats_user_updated", "user_id", "updated_at"),
    )

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4()),
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(200), default="Nuevo chat", nullable=False)
    config: Mapped[dict[str, Any]] = mapped_column(
        JSON,
        default=default_chat_config,
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utc_now,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utc_now,
        onupdate=utc_now,
        nullable=False,
    )

    owner = relationship("User", back_populates="chats")
    sources = relationship("Source", back_populates="chat", cascade="all, delete-orphan")
    messages = relationship("Message", back_populates="chat", cascade="all, delete-orphan")
    api_key = relationship(
        "ChatApiKey",
        back_populates="chat",
        uselist=False,
        cascade="all, delete-orphan",
    )
