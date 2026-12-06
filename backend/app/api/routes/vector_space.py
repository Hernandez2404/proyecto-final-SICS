from fastapi import APIRouter, Depends, Request, Response, status
from sqlalchemy.orm import Session

from app.api.deps import get_owned_chat
from app.db.session import get_db
from app.models.chat import Chat
from app.schemas.vector_space import (
    VectorChunkDetail,
    VectorProbeRequest,
    VectorProbeResponse,
    VectorSpaceResponse,
)
from app.services.vector_space import get_vector_space_service

router = APIRouter(prefix="/chats/{chat_id}/vector-space", tags=["vector-space"])


def _etag_matches(if_none_match: str | None, etag: str) -> bool:
    if not if_none_match:
        return False
    for raw_tag in if_none_match.split(","):
        cleaned = raw_tag.strip()
        if cleaned == "*" or cleaned == etag or cleaned == f"W/{etag}":
            return True
    return False


@router.get(
    "",
    response_model=VectorSpaceResponse,
    summary="Obtener nube 3D proyectada y estadisticas del indice del chat",
)
def get_vector_space(
    request: Request,
    response: Response,
    include_excerpt: bool = True,
    chat: Chat = Depends(get_owned_chat),
    db: Session = Depends(get_db),
):
    service = get_vector_space_service()
    space = service.get_space(db, chat, include_excerpt=include_excerpt)
    etag = f'"{space.index_version}"'

    if _etag_matches(request.headers.get("if-none-match"), etag):
        return Response(
            status_code=status.HTTP_304_NOT_MODIFIED,
            headers={
                "ETag": etag,
                "Cache-Control": "private, no-cache",
            },
        )

    response.headers["ETag"] = etag
    response.headers["Cache-Control"] = "private, no-cache"
    return space


@router.get(
    "/chunks/{chunk_id}",
    response_model=VectorChunkDetail,
    summary="Obtener detalle de un fragmento, su vector real y vecinos cercanos",
)
def get_chunk_detail(
    chunk_id: str,
    chat: Chat = Depends(get_owned_chat),
) -> VectorChunkDetail:
    return get_vector_space_service().get_chunk_detail(chat, chunk_id)


@router.post(
    "/probe",
    response_model=VectorProbeResponse,
    summary="Simular recuperacion hibrida R2 en vivo sin invocar al LLM",
)
def probe_vector_space(
    payload: VectorProbeRequest,
    chat: Chat = Depends(get_owned_chat),
) -> VectorProbeResponse:
    return get_vector_space_service().probe(chat, payload)
