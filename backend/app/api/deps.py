from dataclasses import dataclass
from typing import Literal

from fastapi import Depends, Header, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.crypto import CHAT_API_KEY_PREFIX, hash_api_key, verify_api_key_hash
from app.core.security import decode_access_token
from app.db.session import get_db
from app.models.chat import Chat
from app.models.chat_api_key import ChatApiKey
from app.models.user import User

bearer_scheme = HTTPBearer(auto_error=False)


@dataclass
class ChatAccessContext:
    chat: Chat
    auth_mode: Literal["jwt", "api_key"]
    api_key_record: ChatApiKey | None = None


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Se requiere autenticacion Bearer.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    payload = decode_access_token(credentials.credentials)
    user_id = payload.get("sub")
    user = db.execute(select(User).where(User.id == user_id)).scalar_one_or_none()
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Usuario no encontrado o sesion invalida.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def get_owned_chat(
    chat_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Chat:
    """Garantiza aislamiento estricto por (user_id, chat_id)."""
    chat = db.execute(
        select(Chat).where(
            Chat.id == chat_id,
            Chat.user_id == current_user.id,
        )
    ).scalar_one_or_none()

    if chat is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Chat no encontrado.",
        )
    return chat


def get_chat_for_message_post(
    chat_id: str,
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> ChatAccessContext:
    """
    Autenticacion dual exclusivamente para POST /api/chats/{chat_id}/messages:
    - Si llega X-API-Key (o Bearer con prefijo sics_chat_), valida que la key pertenezca
      al chat_id exacto y este activa.
    - De lo contrario, exige JWT Bearer del dueno del chat.
    """
    raw_api_key: str | None = None
    if x_api_key and x_api_key.strip():
        raw_api_key = x_api_key.strip()
    elif (
        credentials is not None
        and credentials.scheme.lower() == "bearer"
        and credentials.credentials.strip().startswith(CHAT_API_KEY_PREFIX)
    ):
        raw_api_key = credentials.credentials.strip()

    if raw_api_key is not None:
        key_hash = hash_api_key(raw_api_key)
        key_rec = db.execute(
            select(ChatApiKey).where(
                ChatApiKey.chat_id == chat_id,
                ChatApiKey.key_hash == key_hash,
                ChatApiKey.is_active.is_(True),
            )
        ).scalar_one_or_none()

        if key_rec is None or not verify_api_key_hash(raw_api_key, key_rec.key_hash):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="API Key invalida, pausada o no autorizada para este chat.",
            )

        chat = db.execute(
            select(Chat).where(
                Chat.id == chat_id,
                Chat.user_id == key_rec.user_id,
            )
        ).scalar_one_or_none()
        if chat is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Chat no encontrado.",
            )
        return ChatAccessContext(chat=chat, auth_mode="api_key", api_key_record=key_rec)

    current_user = get_current_user(credentials=credentials, db=db)
    chat = get_owned_chat(chat_id=chat_id, current_user=current_user, db=db)
    return ChatAccessContext(chat=chat, auth_mode="jwt", api_key_record=None)
