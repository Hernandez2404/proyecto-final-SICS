from collections import deque
from datetime import datetime, timezone
import logging
import re
import threading
import time
import unicodedata
import uuid

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import ChatAccessContext, get_chat_for_message_post, get_owned_chat
from app.core.config import settings
from app.db.session import get_db
from app.models.chat import Chat, default_chat_config
from app.models.message import Message
from app.models.source import Source
from app.schemas.message import ChatQueryRequest, ChatTurnResponse, CitationItem, MessageResponse
from app.services.ingestion_service import IngestionError, read_markdown_safe
from app.services.llm_service import LLMServiceError, generate_rag_response, resolve_llm_config
from app.services.rag_adapter import BaseRAGService, get_rag_service, retrieve_with_compat

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/chats/{chat_id}/messages", tags=["messages"])

_api_key_hits: dict[str, deque[float]] = {}
_api_key_hits_lock = threading.Lock()


def reset_chat_api_key_rate_limits() -> None:
    with _api_key_hits_lock:
        _api_key_hits.clear()


def _enforce_chat_api_key_rate_limit(chat_id: str) -> None:
    limit = max(1, int(settings.CHAT_API_KEY_RATE_LIMIT_PER_MINUTE))
    now = time.monotonic()
    cutoff = now - 60.0
    with _api_key_hits_lock:
        bucket = _api_key_hits.setdefault(chat_id, deque())
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        if len(bucket) >= limit:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Limite de peticiones por minuto alcanzado para la API Key de este chat.",
            )
        bucket.append(now)


def _serialize_message(msg: Message) -> MessageResponse:
    raw_citations = msg.citations_json or []
    citations = [CitationItem.model_validate(item) for item in raw_citations]
    return MessageResponse(
        id=msg.id,
        chat_id=msg.chat_id,
        role=msg.role,
        output_mode=msg.output_mode,
        content=msg.content,
        citations=citations,
        created_at=msg.created_at,
    )


def _slugify(value: str, fallback: str = "chat") -> str:
    text = unicodedata.normalize("NFKD", value or "")
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    text = re.sub(r"[^a-zA-Z0-9]+", "_", text.lower()).strip("_")
    return (text[:48] or fallback)


def _ensure_sources_hydrated(
    db: Session,
    chat: Chat,
    sources: list[Source],
    chat_cfg: dict,
    rag_service: BaseRAGService,
) -> None:
    chunk_size = int(chat_cfg.get("chunk_size", settings.RAG_DEFAULT_CHUNK_SIZE))
    chunk_overlap = int(chat_cfg.get("chunk_overlap", settings.RAG_DEFAULT_CHUNK_OVERLAP))
    changed = False

    for src in sources:
        if rag_service.has_source_indexed(chat.user_id, chat.id, src.id):
            continue
        try:
            md_text = read_markdown_safe(src.markdown_path)
            result = rag_service.index_markdown(
                user_id=chat.user_id,
                chat_id=chat.id,
                source_id=src.id,
                source_name=src.original_name,
                markdown_text=md_text,
                chunk_size=chunk_size,
                chunk_overlap=chunk_overlap,
            )
            if isinstance(result, dict) and "chunk_count" in result:
                src.chunk_count = int(result["chunk_count"])
                changed = True
        except (IngestionError, Exception) as exc:
            logger.warning("Auto-hidratacion fallo para fuente %s: %s", src.id, exc)

    if changed:
        db.commit()


@router.get("", response_model=list[MessageResponse], summary="Obtener historial de mensajes del chat")
def list_messages(
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
) -> list[MessageResponse]:
    messages = db.execute(
        select(Message)
        .where(
            Message.chat_id == chat.id,
            Message.user_id == chat.user_id,
        )
        .order_by(Message.created_at.asc())
    ).scalars().all()
    return [_serialize_message(m) for m in messages]


@router.post(
    "",
    response_model=ChatTurnResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Enviar consulta puntual o reporte (acepta JWT Bearer o X-API-Key del chat)",
)
def send_message(
    payload: ChatQueryRequest,
    access: ChatAccessContext = Depends(get_chat_for_message_post),
    db: Session = Depends(get_db),
) -> ChatTurnResponse:
    chat = access.chat
    query = payload.content.strip()
    if not query:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El contenido del mensaje no puede estar vacio.",
        )

    if access.auth_mode == "api_key" and access.api_key_record is not None:
        _enforce_chat_api_key_rate_limit(chat.id)

    chat_cfg = {**default_chat_config(), **(chat.config or {})}
    effective_mode = payload.output_mode or chat_cfg.get("output_mode", "chat")
    top_k = int(chat_cfg.get("top_k", settings.RAG_DEFAULT_TOP_K))
    temperature = float(chat_cfg.get("temperature", 0.2))
    system_role = str(chat_cfg.get("system_role", "Analista documental experto"))
    hybrid_alpha = float(chat_cfg.get("hybrid_alpha", settings.RAG_HYBRID_ALPHA))

    should_persist = (access.auth_mode == "jwt") or bool(
        access.api_key_record and access.api_key_record.save_history
    )

    indexed_sources = db.execute(
        select(Source)
        .where(
            Source.chat_id == chat.id,
            Source.user_id == chat.user_id,
            Source.status == "indexed",
        )
        .order_by(Source.created_at.asc())
    ).scalars().all()

    now_user = datetime.now(timezone.utc)

    if not indexed_sources:
        assistant_content = (
            "Este espacio de trabajo todavia no cuenta con fuentes indexadas. "
            "Sube uno o mas documentos (PDF, DOCX, TXT, MD, CSV, XLSX) o agrega una URL en la pestana **Fuentes** "
            "para responder con evidencia verificada y citas exactas."
        )
        now_asst = datetime.now(timezone.utc)

        if access.auth_mode == "api_key" and access.api_key_record is not None:
            access.api_key_record.request_count += 1
            access.api_key_record.last_used_at = now_asst

        if should_persist:
            user_msg = Message(
                chat_id=chat.id,
                user_id=chat.user_id,
                role="user",
                output_mode=effective_mode,
                content=query,
                citations_json=[],
                created_at=now_user,
            )
            assistant_msg = Message(
                chat_id=chat.id,
                user_id=chat.user_id,
                role="assistant",
                output_mode=effective_mode,
                content=assistant_content,
                citations_json=[],
                created_at=now_asst,
            )
            db.add(user_msg)
            db.add(assistant_msg)
            chat.updated_at = now_asst
            db.commit()
            db.refresh(user_msg)
            db.refresh(assistant_msg)
            return ChatTurnResponse(
                user_message=_serialize_message(user_msg),
                assistant_message=_serialize_message(assistant_msg),
            )

        db.commit()
        return ChatTurnResponse(
            user_message=MessageResponse(
                id=str(uuid.uuid4()),
                chat_id=chat.id,
                role="user",
                output_mode=effective_mode,
                content=query,
                citations=[],
                created_at=now_user,
            ),
            assistant_message=MessageResponse(
                id=str(uuid.uuid4()),
                chat_id=chat.id,
                role="assistant",
                output_mode=effective_mode,
                content=assistant_content,
                citations=[],
                created_at=now_asst,
            ),
        )

    rag_service = get_rag_service()
    _ensure_sources_hydrated(db, chat, indexed_sources, chat_cfg, rag_service)

    try:
        retrieved_chunks = retrieve_with_compat(
            rag_service=rag_service,
            user_id=chat.user_id,
            chat_id=chat.id,
            query=query,
            top_k=top_k,
            hybrid_alpha=hybrid_alpha,
        )
    except Exception as exc:
        logger.exception("Error recuperando contexto RAG para chat %s", chat.id)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Error al recuperar evidencia desde el motor RAG: {exc}",
        ) from exc

    tabular_sources = [
        {"name": s.original_name, "summary": s.tabular_summary_json}
        for s in indexed_sources
        if s.tabular_summary_json
    ]

    # En modo X-API-Key con save_history=false nunca se filtra el historial privado del dueno
    if access.auth_mode == "api_key" and not should_persist:
        recent_history = [
            {"role": turn.role, "content": turn.content}
            for turn in (payload.history or [])[-6:]
        ]
    else:
        recent_rows = db.execute(
            select(Message)
            .where(
                Message.chat_id == chat.id,
                Message.user_id == chat.user_id,
            )
            .order_by(Message.created_at.desc())
            .limit(6)
        ).scalars().all()
        recent_history = [
            {"role": m.role, "content": m.content}
            for m in reversed(recent_rows)
        ]

    try:
        llm_config = resolve_llm_config(db, chat.user_id, chat_cfg)
        llm_result = generate_rag_response(
            query=query,
            retrieved_chunks=retrieved_chunks,
            system_role=system_role,
            output_mode=effective_mode,
            temperature=temperature,
            tabular_sources=tabular_sources,
            recent_history=recent_history,
            llm_config=llm_config,
        )
    except LLMServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    now_asst = datetime.now(timezone.utc)
    if access.auth_mode == "api_key" and access.api_key_record is not None:
        access.api_key_record.request_count += 1
        access.api_key_record.last_used_at = now_asst

    if should_persist:
        user_msg = Message(
            chat_id=chat.id,
            user_id=chat.user_id,
            role="user",
            output_mode=effective_mode,
            content=query,
            citations_json=[],
            created_at=now_user,
        )
        assistant_msg = Message(
            chat_id=chat.id,
            user_id=chat.user_id,
            role="assistant",
            output_mode=effective_mode,
            content=llm_result["content"],
            citations_json=llm_result["citations"],
            created_at=now_asst,
        )
        db.add(user_msg)
        db.add(assistant_msg)
        chat.updated_at = now_asst
        db.commit()
        db.refresh(user_msg)
        db.refresh(assistant_msg)
        return ChatTurnResponse(
            user_message=_serialize_message(user_msg),
            assistant_message=_serialize_message(assistant_msg),
        )

    db.commit()
    citations = [CitationItem.model_validate(item) for item in llm_result["citations"]]
    return ChatTurnResponse(
        user_message=MessageResponse(
            id=str(uuid.uuid4()),
            chat_id=chat.id,
            role="user",
            output_mode=effective_mode,
            content=query,
            citations=[],
            created_at=now_user,
        ),
        assistant_message=MessageResponse(
            id=str(uuid.uuid4()),
            chat_id=chat.id,
            role="assistant",
            output_mode=effective_mode,
            content=llm_result["content"],
            citations=citations,
            created_at=now_asst,
        ),
    )


@router.get(
    "/{message_id}/export",
    summary="Exportar mensaje o reporte del asistente en formato Markdown (.md)",
)
def export_message_markdown(
    message_id: str,
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
) -> Response:
    msg = db.execute(
        select(Message).where(
            Message.id == message_id,
            Message.chat_id == chat.id,
            Message.user_id == chat.user_id,
        )
    ).scalar_one_or_none()

    if msg is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Mensaje no encontrado.",
        )

    chat_cfg = {**default_chat_config(), **(chat.config or {})}
    date_str = (msg.created_at or datetime.now(timezone.utc)).strftime("%Y-%m-%d")
    ts_str = (msg.created_at or datetime.now(timezone.utc)).strftime("%Y-%m-%d %H:%M UTC")
    mode_label = "Reporte estructurado" if msg.output_mode == "report" else "Consulta puntual"

    lines: list[str] = [
        f"# {chat.title}",
        "",
        f"- **Tipo:** {mode_label}",
        f"- **Fecha:** {ts_str}",
        f"- **Rol configurado:** {chat_cfg.get('system_role', 'Analista documental experto')}",
        "",
        "---",
        "",
        msg.content.strip(),
        "",
    ]

    citations = msg.citations_json or []
    if citations:
        lines.extend(["---", "", "## Fuentes consultadas", ""])
        for idx, c in enumerate(citations, start=1):
            line_range = ""
            if c.get("line_start") is not None:
                line_range = f" (L{c['line_start']}-L{c.get('line_end', c['line_start'])})"
            score_parts = ""
            if c.get("score_dense") is not None and c.get("score_lexical") is not None:
                score_parts = f" | semantica={c['score_dense']:.4f}, lexica={c['score_lexical']:.4f}"
            verified_str = "si" if c.get("verified", True) else "no"
            lines.append(f"{idx}. **{c.get('source_name', 'Fuente')}** — `{c.get('locator', '')}`")
            lines.append(
                f"   - Seccion: {c.get('section', 'Sin seccion')}{line_range} | "
                f"Score: {float(c.get('score', 0.0)):.4f}{score_parts} | Verificada: {verified_str}"
            )
            if c.get("excerpt"):
                clean_excerpt = re.sub(r"\s+", " ", str(c["excerpt"])).strip()
                lines.append(f"   > {clean_excerpt}")
            lines.append("")

    markdown_body = "\n".join(lines).strip() + "\n"
    slug = _slugify(chat.title)
    filename = f"reporte_{slug}_{date_str}.md"

    return Response(
        content=markdown_body.encode("utf-8"),
        media_type="text/markdown; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
        },
    )
