from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import secrets

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import settings

logger = logging.getLogger(__name__)

CHAT_API_KEY_PREFIX = "sics_chat_"


def _build_fernet() -> Fernet:
    raw = settings.CREDENTIALS_ENCRYPTION_KEY.strip()
    if raw:
        try:
            return Fernet(raw.encode("utf-8"))
        except Exception as exc:
            raise ValueError(
                "CREDENTIALS_ENCRYPTION_KEY invalida; debe ser una clave Fernet base64 de 32 bytes."
            ) from exc

    # Fallback determinista derivado de JWT_SECRET para entornos sin clave dedicada
    if settings.APP_ENV == "production":
        logger.warning(
            "CREDENTIALS_ENCRYPTION_KEY no definida; derivando clave de cifrado desde JWT_SECRET."
        )
    digest = hashlib.sha256(f"sics-fernet::{settings.JWT_SECRET}".encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_secret(plaintext: str) -> str:
    token = _build_fernet().encrypt(plaintext.encode("utf-8"))
    return token.decode("utf-8")


def decrypt_secret(ciphertext: str) -> str:
    try:
        plain = _build_fernet().decrypt(ciphertext.encode("utf-8"))
        return plain.decode("utf-8")
    except InvalidToken as exc:
        raise ValueError("No se pudo descifrar la credencial almacenada.") from exc


def make_key_hint(secret: str) -> str:
    cleaned = secret.strip()
    if len(cleaned) <= 4:
        return "****"
    return f"...{cleaned[-4:]}"


def generate_chat_api_key() -> tuple[str, str, str]:
    """
    Genera una API key unica para un chat.
    Retorna: (raw_api_key, key_prefix, key_hash_sha256)
    """
    raw_secret = f"{CHAT_API_KEY_PREFIX}{secrets.token_urlsafe(32)}"
    prefix = raw_secret[:16]
    key_hash = hash_api_key(raw_secret)
    return raw_secret, prefix, key_hash


def hash_api_key(raw_api_key: str) -> str:
    return hashlib.sha256(raw_api_key.strip().encode("utf-8")).hexdigest()


def verify_api_key_hash(raw_api_key: str, expected_hash: str) -> bool:
    computed = hash_api_key(raw_api_key)
    return hmac.compare_digest(computed, expected_hash)
