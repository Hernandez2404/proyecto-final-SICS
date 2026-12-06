from datetime import datetime, timezone
import logging

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_owned_chat
from app.db.session import get_db
from app.models.chat import Chat, default_chat_config
from app.models.message import Message
from app.models.provider_credential import UserProviderCredential
from app.models.source import Source
from app.models.user import User
from app.schemas.chat import ChatConfig, ChatConfigUpdate, ChatCreate, ChatResponse, ChatUpdate
from app.services.ingestion_service import delete_chat_storage, read_markdown_safe
from app.services.rag_adapter import get_rag_service
from app.services.vector_space import get_vector_space_service

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/chats", tags=["chats"])


def _serialize_chat(chat: Chat, source_count: int = 0, message_count: int = 0) -> ChatResponse:
    merged_config = {**default_chat_config(), **(chat.config or {})}
    return ChatResponse(
        id=chat.id,
        user_id=chat.user_id,
        title=chat.title,
        config=ChatConfig.model_validate(merged_config),
        source_count=source_count,
        message_count=message_count,
        created_at=chat.created_at,
        updated_at=chat.updated_at,
    )


def _get_chat_counts(db: Session, chat_id: str, user_id: str) -> tuple[int, int]:
    source_count = db.execute(
        select(func.count(Source.id)).where(
            Source.chat_id == chat_id,
            Source.user_id == user_id,
        )
    ).scalar_one()
    message_count = db.execute(
        select(func.count(Message.id)).where(
            Message.chat_id == chat_id,
            Message.user_id == user_id,
        )
    ).scalar_one()
    return int(source_count), int(message_count)


@router.get("", response_model=list[ChatResponse], summary="Listar chats del usuario")
def list_chats(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ChatResponse]:
    source_counts_subq = (
        select(Source.chat_id, func.count(Source.id).label("cnt"))
        .where(Source.user_id == current_user.id)
        .group_by(Source.chat_id)
        .subquery()
    )
    message_counts_subq = (
        select(Message.chat_id, func.count(Message.id).label("cnt"))
        .where(Message.user_id == current_user.id)
        .group_by(Message.chat_id)
        .subquery()
    )

    rows = db.execute(
        select(
            Chat,
            func.coalesce(source_counts_subq.c.cnt, 0).label("source_count"),
            func.coalesce(message_counts_subq.c.cnt, 0).label("message_count"),
        )
        .outerjoin(source_counts_subq, Chat.id == source_counts_subq.c.chat_id)
        .outerjoin(message_counts_subq, Chat.id == message_counts_subq.c.chat_id)
        .where(Chat.user_id == current_user.id)
        .order_by(Chat.updated_at.desc(), Chat.created_at.desc())
    ).all()

    return [
        _serialize_chat(chat, source_count=int(src_cnt), message_count=int(msg_cnt))
        for chat, src_cnt, msg_cnt in rows
    ]


def _resolve_and_validate_llm_config(
    db: Session,
    user_id: str,
    merged: dict,
) -> ChatConfig:
    if merged.get("llm_source") == "user":
        cred_id = merged.get("llm_credential_id")
        if not cred_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=[
                    {
                        "loc": ["body", "llm_credential_id"],
                        "msg": "Debes seleccionar una credencial propia cuando llm_source es 'user'.",
                        "type": "value_error",
                    }
                ],
            )
        cred = db.execute(
            select(UserProviderCredential).where(
                UserProviderCredential.id == cred_id,
                UserProviderCredential.user_id == user_id,
            )
        ).scalar_one_or_none()
        if cred is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Credencial de proveedor no encontrada.",
            )
        merged["llm_provider"] = cred.provider

    try:
        return ChatConfig.model_validate(merged)
    except ValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=exc.errors(include_context=False),
        ) from exc


@router.post(
    "",
    response_model=ChatResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Crear nuevo espacio de trabajo (chat)",
)
def create_chat(
    payload: ChatCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ChatResponse:
    if payload.config is not None:
        config_obj = _resolve_and_validate_llm_config(
            db, current_user.id, payload.config.model_dump()
        )
    else:
        config_obj = ChatConfig(**default_chat_config())
    chat = Chat(
        user_id=current_user.id,
        title=payload.title,
        config=config_obj.model_dump(),
    )
    db.add(chat)
    db.commit()
    db.refresh(chat)
    return _serialize_chat(chat, source_count=0, message_count=0)


@router.get("/{chat_id}", response_model=ChatResponse, summary="Obtener detalle de un chat")
def get_chat(
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
) -> ChatResponse:
    src_cnt, msg_cnt = _get_chat_counts(db, chat.id, chat.user_id)
    return _serialize_chat(chat, source_count=src_cnt, message_count=msg_cnt)


@router.patch("/{chat_id}", response_model=ChatResponse, summary="Renombrar un chat")
def update_chat(
    payload: ChatUpdate,
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
) -> ChatResponse:
    chat.title = payload.title
    chat.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(chat)
    src_cnt, msg_cnt = _get_chat_counts(db, chat.id, chat.user_id)
    return _serialize_chat(chat, source_count=src_cnt, message_count=msg_cnt)


@router.patch(
    "/{chat_id}/config",
    response_model=ChatResponse,
    summary="Actualizar parametros RAG del chat",
)
def update_chat_config(
    payload: ChatConfigUpdate,
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
) -> ChatResponse:
    current_config = {**default_chat_config(), **(chat.config or {})}
    updates = payload.model_dump(exclude_unset=True)
    merged = {**current_config, **updates}
    if merged.get("llm_source") == "server":
        merged["llm_credential_id"] = None

    validated = _resolve_and_validate_llm_config(db, chat.user_id, merged)

    # Asignar nuevo diccionario para garantizar deteccion de cambio en columnas JSON
    chunk_changed = (
        validated.chunk_size != current_config.get("chunk_size")
        or validated.chunk_overlap != current_config.get("chunk_overlap")
    )
    chat.config = dict(validated.model_dump())
    chat.updated_at = datetime.now(timezone.utc)
    db.commit()

    # Re-indexar fuentes existentes si cambiaron parametros de fragmentacion
    if chunk_changed:
        sources = db.execute(
            select(Source).where(
                Source.chat_id == chat.id,
                Source.user_id == chat.user_id,
                Source.status == "indexed",
            )
        ).scalars().all()
        if sources:
            rag_service = get_rag_service()
            for src in sources:
                try:
                    md_text = read_markdown_safe(src.markdown_path)
                    res = rag_service.index_markdown(
                        user_id=chat.user_id,
                        chat_id=chat.id,
                        source_id=src.id,
                        source_name=src.original_name,
                        markdown_text=md_text,
                        chunk_size=validated.chunk_size,
                        chunk_overlap=validated.chunk_overlap,
                    )
                    if isinstance(res, dict) and "chunk_count" in res:
                        src.chunk_count = int(res["chunk_count"])
                except Exception as exc:
                    logger.warning("No se pudo re-indexar fuente %s tras cambio de config: %s", src.id, exc)
            db.commit()

    db.refresh(chat)
    src_cnt, msg_cnt = _get_chat_counts(db, chat.id, chat.user_id)
    return _serialize_chat(chat, source_count=src_cnt, message_count=msg_cnt)


@router.delete(
    "/{chat_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Eliminar chat y sus datos asociados",
)
def delete_chat(
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
) -> Response:
    user_id, chat_id = chat.user_id, chat.id
    db.delete(chat)
    db.commit()
    delete_chat_storage(user_id, chat_id)
    get_vector_space_service().forget(user_id, chat_id)
    try:
        get_rag_service().delete_chat_index(user_id, chat_id)
    except Exception as exc:
        logger.warning("No se pudo limpiar indice vectorial del chat %s: %s", chat_id, exc)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
