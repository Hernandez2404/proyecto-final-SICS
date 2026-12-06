from pathlib import Path

from sqlalchemy import select
from sqlalchemy.engine import make_url

from app.core.config import settings
from app.db.base import Base
from app.db.session import SessionLocal, engine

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


def recover_stuck_pending_sources() -> int:
    """Marca como error las fuentes que quedaron en 'pending' tras un reinicio abrupto."""
    with SessionLocal() as db:
        stuck = db.execute(select(Source).where(Source.status == "pending")).scalars().all()
        if not stuck:
            return 0
        for source in stuck:
            source.status = "error"
            source.error_message = (
                "Procesamiento interrumpido por reinicio del servidor. "
                "Vuelve a subir el documento."
            )
        db.commit()
        return len(stuck)
