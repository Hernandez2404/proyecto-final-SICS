from pathlib import Path

from sqlalchemy.engine import make_url

from app.core.config import settings
from app.db.base import Base
from app.db.session import engine

# Importar todos los modelos para asegurar su registro en Base.metadata
from app.models import Chat, ChatApiKey, Message, Source, User, UserProviderCredential  # noqa: F401


def ensure_data_directories() -> None:
    settings.storage_path.mkdir(parents=True, exist_ok=True)
    settings.vector_db_path.mkdir(parents=True, exist_ok=True)

    url = make_url(settings.DATABASE_URL)
    if url.drivername.startswith("sqlite") and url.database and url.database != ":memory:":
        Path(url.database).parent.mkdir(parents=True, exist_ok=True)


def init_db() -> None:
    ensure_data_directories()
    Base.metadata.create_all(bind=engine)
