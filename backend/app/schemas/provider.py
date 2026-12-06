from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

ProviderType = Literal["deepseek", "gemini", "openai", "openai_compatible"]


class ServerModelOption(BaseModel):
    provider: Literal["deepseek", "gemini"]
    model: str
    label: str
    is_default: bool = False


class ProviderCredentialCreate(BaseModel):
    label: str = Field(..., min_length=2, max_length=100, description="Nombre descriptivo de la clave")
    provider: ProviderType
    api_key: str = Field(..., min_length=6, max_length=512, description="API Key del proveedor")
    base_url: str | None = Field(
        default=None,
        max_length=500,
        description="URL base publica (obligatoria para openai_compatible, opcional para el resto).",
    )

    @field_validator("label", "api_key")
    @classmethod
    def strip_required(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("El campo no puede estar vacio.")
        return cleaned

    @field_validator("base_url")
    @classmethod
    def clean_base_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().rstrip("/")
        return cleaned or None

    @model_validator(mode="after")
    def validate_base_url_for_compatible(self) -> "ProviderCredentialCreate":
        if self.provider == "openai_compatible" and not self.base_url:
            raise ValueError("base_url es obligatorio cuando provider es 'openai_compatible'.")
        return self


class ProviderCredentialUpdate(BaseModel):
    label: str | None = Field(default=None, min_length=2, max_length=100)
    api_key: str | None = Field(default=None, min_length=6, max_length=512)
    base_url: str | None = Field(default=None, max_length=500)

    @field_validator("label", "api_key")
    @classmethod
    def strip_optional(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("El campo no puede estar vacio.")
        return cleaned

    @field_validator("base_url")
    @classmethod
    def clean_base_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().rstrip("/")
        return cleaned or None


class ProviderCredentialResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    label: str
    provider: ProviderType
    base_url: str | None = None
    key_hint: str
    created_at: datetime
    updated_at: datetime


class ProviderCatalogResponse(BaseModel):
    server_models: list[ServerModelOption] = Field(default_factory=list)
    user_credentials: list[ProviderCredentialResponse] = Field(default_factory=list)


class ProviderModelsDiscoveryResponse(BaseModel):
    credential_id: str
    provider: ProviderType
    models: list[str] = Field(default_factory=list)
    ok: bool = True
