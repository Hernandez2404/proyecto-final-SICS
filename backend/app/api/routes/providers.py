from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.crypto import decrypt_secret, encrypt_secret, make_key_hint
from app.db.session import get_db
from app.models.chat import Chat, default_chat_config
from app.models.provider_credential import UserProviderCredential
from app.models.user import User
from app.schemas.provider import (
    ProviderCatalogResponse,
    ProviderCredentialCreate,
    ProviderCredentialResponse,
    ProviderCredentialUpdate,
    ProviderModelsDiscoveryResponse,
    ServerModelOption,
)
from app.services.ingestion_service import IngestionError, validate_public_url
from app.services.llm_service import LLMServiceError, discover_provider_models, get_server_models_catalog

router = APIRouter(prefix="/providers", tags=["providers"])


def _get_owned_credential(
    db: Session,
    user_id: str,
    credential_id: str,
) -> UserProviderCredential:
    cred = db.execute(
        select(UserProviderCredential).where(
            UserProviderCredential.id == credential_id,
            UserProviderCredential.user_id == user_id,
        )
    ).scalar_one_or_none()
    if cred is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Credencial de proveedor no encontrada.",
        )
    return cred


def _validate_optional_base_url(provider: str, base_url: str | None) -> str | None:
    if not base_url:
        if provider == "openai_compatible":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="base_url es obligatorio para proveedores openai_compatible.",
            )
        return None
    try:
        return validate_public_url(base_url).rstrip("/")
    except IngestionError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=exc.message) from exc


@router.get(
    "/models",
    response_model=ProviderCatalogResponse,
    summary="Listar modelos por defecto del servidor y credenciales guardadas del usuario",
)
def get_provider_catalog(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProviderCatalogResponse:
    creds = db.execute(
        select(UserProviderCredential)
        .where(UserProviderCredential.user_id == current_user.id)
        .order_by(UserProviderCredential.created_at.desc())
    ).scalars().all()

    server_models = [ServerModelOption(**item) for item in get_server_models_catalog()]
    user_credentials = [ProviderCredentialResponse.model_validate(c) for c in creds]
    return ProviderCatalogResponse(
        server_models=server_models,
        user_credentials=user_credentials,
    )


@router.post(
    "",
    response_model=ProviderCredentialResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Guardar API Key cifrada de un proveedor externo para el usuario",
)
def create_provider_credential(
    payload: ProviderCredentialCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProviderCredentialResponse:
    clean_base_url = _validate_optional_base_url(payload.provider, payload.base_url)

    cred = UserProviderCredential(
        user_id=current_user.id,
        label=payload.label,
        provider=payload.provider,
        base_url=clean_base_url,
        api_key_encrypted=encrypt_secret(payload.api_key),
        key_hint=make_key_hint(payload.api_key),
    )
    db.add(cred)
    db.commit()
    db.refresh(cred)
    return ProviderCredentialResponse.model_validate(cred)


@router.patch(
    "/{credential_id}",
    response_model=ProviderCredentialResponse,
    summary="Actualizar etiqueta, API Key o base_url de una credencial propia",
)
def update_provider_credential(
    credential_id: str,
    payload: ProviderCredentialUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProviderCredentialResponse:
    cred = _get_owned_credential(db, current_user.id, credential_id)
    updates = payload.model_dump(exclude_unset=True)

    if "label" in updates and updates["label"] is not None:
        cred.label = updates["label"]
    if "api_key" in updates and updates["api_key"] is not None:
        cred.api_key_encrypted = encrypt_secret(updates["api_key"])
        cred.key_hint = make_key_hint(updates["api_key"])
    if "base_url" in updates:
        cred.base_url = _validate_optional_base_url(cred.provider, updates["base_url"])

    cred.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(cred)
    return ProviderCredentialResponse.model_validate(cred)


@router.delete(
    "/{credential_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Eliminar credencial propia y restaurar chats vinculados al proveedor del servidor",
)
def delete_provider_credential(
    credential_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    cred = _get_owned_credential(db, current_user.id, credential_id)

    # Restaurar cualquier chat que referenciaba esta credencial hacia los modelos del servidor
    defaults = default_chat_config()
    chats = db.execute(select(Chat).where(Chat.user_id == current_user.id)).scalars().all()
    for chat in chats:
        cfg = dict(chat.config or {})
        if cfg.get("llm_credential_id") == cred.id:
            cfg["llm_source"] = "server"
            cfg["llm_provider"] = defaults["llm_provider"]
            cfg["llm_model"] = defaults["llm_model"]
            cfg["llm_credential_id"] = None
            chat.config = cfg
            chat.updated_at = datetime.now(timezone.utc)

    db.delete(cred)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{credential_id}/models",
    response_model=ProviderModelsDiscoveryResponse,
    summary="Probar credencial del usuario y listar los modelos disponibles en vivo",
)
def list_credential_models(
    credential_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProviderModelsDiscoveryResponse:
    cred = _get_owned_credential(db, current_user.id, credential_id)
    try:
        raw_key = decrypt_secret(cred.api_key_encrypted)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc

    try:
        models = discover_provider_models(
            provider=cred.provider,
            api_key=raw_key,
            base_url=cred.base_url,
        )
    except LLMServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    return ProviderModelsDiscoveryResponse(
        credential_id=cred.id,
        provider=cred.provider,
        models=models,
        ok=True,
    )
