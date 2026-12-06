from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_owned_chat
from app.core.crypto import generate_chat_api_key
from app.db.session import get_db
from app.models.chat import Chat
from app.models.chat_api_key import ChatApiKey
from app.schemas.chat_api_key import (
    ChatApiKeyCreated,
    ChatApiKeyCreateRequest,
    ChatApiKeyStatus,
    ChatApiKeyUpdate,
)

router = APIRouter(prefix="/chats/{chat_id}/api-key", tags=["chat-api-key"])


def _endpoint_path(chat_id: str) -> str:
    return f"/api/chats/{chat_id}/messages"


def _get_chat_key(db: Session, chat: Chat) -> ChatApiKey | None:
    return db.execute(
        select(ChatApiKey).where(
            ChatApiKey.chat_id == chat.id,
            ChatApiKey.user_id == chat.user_id,
        )
    ).scalar_one_or_none()


@router.get(
    "",
    response_model=ChatApiKeyStatus,
    summary="Consultar estado de la API Key de un chat",
)
def get_chat_api_key_status(
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
) -> ChatApiKeyStatus:
    key_rec = _get_chat_key(db, chat)
    if key_rec is None:
        return ChatApiKeyStatus(
            exists=False,
            chat_id=chat.id,
            endpoint_path=_endpoint_path(chat.id),
        )
    return ChatApiKeyStatus(
        exists=True,
        chat_id=chat.id,
        endpoint_path=_endpoint_path(chat.id),
        key_prefix=key_rec.key_prefix,
        is_active=key_rec.is_active,
        save_history=key_rec.save_history,
        request_count=key_rec.request_count,
        last_used_at=key_rec.last_used_at,
        created_at=key_rec.created_at,
    )


@router.post(
    "",
    response_model=ChatApiKeyCreated,
    status_code=status.HTTP_201_CREATED,
    summary="Generar o rotar la API Key del chat (el secreto se muestra una sola vez)",
)
def create_or_rotate_chat_api_key(
    payload: ChatApiKeyCreateRequest | None = None,
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
) -> ChatApiKeyCreated:
    req = payload or ChatApiKeyCreateRequest()
    raw_key, key_prefix, key_hash = generate_chat_api_key()

    existing = _get_chat_key(db, chat)
    now = datetime.now(timezone.utc)
    if existing is not None:
        existing.key_prefix = key_prefix
        existing.key_hash = key_hash
        existing.is_active = True
        existing.save_history = req.save_history
        existing.request_count = 0
        existing.last_used_at = None
        existing.created_at = now
        key_rec = existing
    else:
        key_rec = ChatApiKey(
            chat_id=chat.id,
            user_id=chat.user_id,
            key_prefix=key_prefix,
            key_hash=key_hash,
            is_active=True,
            save_history=req.save_history,
            created_at=now,
        )
        db.add(key_rec)

    db.commit()
    db.refresh(key_rec)

    return ChatApiKeyCreated(
        chat_id=chat.id,
        endpoint_path=_endpoint_path(chat.id),
        api_key=raw_key,
        key_prefix=key_rec.key_prefix,
        is_active=key_rec.is_active,
        save_history=key_rec.save_history,
        created_at=key_rec.created_at,
    )


@router.patch(
    "",
    response_model=ChatApiKeyStatus,
    summary="Activar/pausar la API Key del chat o alternar save_history",
)
def update_chat_api_key(
    payload: ChatApiKeyUpdate,
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
) -> ChatApiKeyStatus:
    key_rec = _get_chat_key(db, chat)
    if key_rec is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Este chat aun no tiene una API Key generada.",
        )

    updates = payload.model_dump(exclude_unset=True)
    if "is_active" in updates and updates["is_active"] is not None:
        key_rec.is_active = updates["is_active"]
    if "save_history" in updates and updates["save_history"] is not None:
        key_rec.save_history = updates["save_history"]

    db.commit()
    db.refresh(key_rec)
    return ChatApiKeyStatus(
        exists=True,
        chat_id=chat.id,
        endpoint_path=_endpoint_path(chat.id),
        key_prefix=key_rec.key_prefix,
        is_active=key_rec.is_active,
        save_history=key_rec.save_history,
        request_count=key_rec.request_count,
        last_used_at=key_rec.last_used_at,
        created_at=key_rec.created_at,
    )


@router.delete(
    "",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Revocar y eliminar la API Key del chat",
)
def delete_chat_api_key(
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
) -> Response:
    key_rec = _get_chat_key(db, chat)
    if key_rec is not None:
        db.delete(key_rec)
        db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
