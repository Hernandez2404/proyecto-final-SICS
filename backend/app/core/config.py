from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Aplicacion
    APP_NAME: str = "SICS NotebookLM RAG"
    APP_ENV: str = "production"
    LOG_LEVEL: str = "INFO"

    # Seguridad JWT y cifrado de credenciales BYOK
    JWT_SECRET: str = "CAMBIA_ESTE_SECRETO_EN_PRODUCCION_MINIMO_32_CHARS"
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_MINUTES: int = 1440
    CREDENTIALS_ENCRYPTION_KEY: str = ""
    CHAT_API_KEY_RATE_LIMIT_PER_MINUTE: int = 30
    SERVER_DEEPSEEK_MODELS: str = "deepseek-v4-pro,deepseek-flash"
    SERVER_GEMINI_MODELS: str = "gemini-4-hydrogen,gemini-3.8-flash"

    # Base de datos
    DATABASE_URL: str = "sqlite:////app/data/db/app.db"

    # Almacenamiento y limites
    STORAGE_DIR: str = "/app/data/storage"
    VECTOR_DB_DIR: str = "/app/data/vector_db"
    MAX_UPLOAD_SIZE_MB: int = 25

    # CORS (desarrollo local de Vite; en produccion Nginx unifica origen en puerto 80)
    CORS_ORIGINS: str = "http://localhost,http://localhost:80,http://localhost:5173,http://127.0.0.1:5173"

    # RAG R2 Hibrido (Parcial-2)
    RAG_BACKEND: str = "hybrid_r2"
    RAG_TOKENIZER: str = "cl100k_base"
    RAG_HYBRID_ALPHA: float = 0.65
    RAG_MAX_CONTEXT_TOKENS: int = 3500
    RAG_EMBED_BATCH_SIZE: int = 20
    RAG_DEFAULT_CHUNK_SIZE: int = 800
    RAG_DEFAULT_CHUNK_OVERLAP: int = 150
    RAG_DEFAULT_TOP_K: int = 5

    # Proveedores LLM y Embeddings
    LLM_PROVIDER: str = "deepseek"
    DEEPSEEK_API_KEY: str = ""
    DEEPSEEK_BASE_URL: str = "https://api.deepseek.com"
    DEEPSEEK_MODEL: str = "deepseek-v4-pro"
    DEEPSEEK_DISABLE_THINKING: bool = True

    GEMINI_API_KEY: str = ""
    GEMINI_EMBED_MODEL: str = "gemini-embedding-001"
    GEMINI_LLM_MODEL: str = "gemini-4-hydrogen"
    GEMINI_MULTIMODAL_MODEL: str = "gemini-4-hydrogen"

    LLM_MAX_OUTPUT_TOKENS: int = 1500
    REPORT_MAX_OUTPUT_TOKENS: int = 4096

    # Ingesta Web y PDF
    JINA_READER_BASE_URL: str = "https://r.jina.ai/"
    JINA_API_KEY: str = ""
    INGESTION_TIMEOUT_SECONDS: int = 45
    PDF_SCRIPT_TIMEOUT_SECONDS: int = 35
    PDF_MAX_CONCURRENT_CONVERSIONS: int = 2
    PDF_GRAPHICS_LIMIT: int = 2000

    # Explorador del espacio vectorial 3D
    VECTOR_SPACE_MAX_POINTS: int = 5000
    VECTOR_SPACE_CACHE_SIZE: int = 32
    VECTOR_SPACE_PROBE_PER_MINUTE: int = 30

    @property
    def max_upload_size_bytes(self) -> int:
        return self.MAX_UPLOAD_SIZE_MB * 1024 * 1024

    @property
    def cors_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()]

    @property
    def storage_path(self) -> Path:
        return Path(self.STORAGE_DIR)

    @property
    def vector_db_path(self) -> Path:
        return Path(self.VECTOR_DB_DIR)

    @property
    def server_deepseek_models_list(self) -> list[str]:
        return [m.strip() for m in self.SERVER_DEEPSEEK_MODELS.split(",") if m.strip()]

    @property
    def server_gemini_models_list(self) -> list[str]:
        return [m.strip() for m in self.SERVER_GEMINI_MODELS.split(",") if m.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
