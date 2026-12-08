from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from app.api.routes import auth, chat_api_keys, chats, health, messages, providers, sources, vector_space
from app.core.config import settings
from app.core.cors import ChatMessagesExternalCorsMiddleware
from app.db.init_db import init_db, recover_stuck_pending_sources

logging.basicConfig(
    level=getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO),
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if (
        settings.APP_ENV == "production"
        and settings.JWT_SECRET.startswith("CAMBIA_ESTE_SECRETO")
    ):
        logger.warning(
            "JWT_SECRET conserva el valor de ejemplo. Define una clave aleatoria robusta en .env."
        )
    init_db()
    recovered = recover_stuck_pending_sources()
    if recovered:
        logger.warning("Recuperadas %d fuente(s) huerfana(s) en estado pending tras reinicio.", recovered)
    logger.info("Base de datos y directorios de almacenamiento inicializados.")
    yield


app = FastAPI(
    title=settings.APP_NAME,
    version="0.1.0",
    description="API backend multiusuario tipo NotebookLM con RAG parametrizable (R2 Hibrida).",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
    lifespan=lifespan,
)

app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
# Se registra despues de CORSMiddleware para interceptar primero peticiones externas a POST /api/chats/{id}/messages
app.add_middleware(
    ChatMessagesExternalCorsMiddleware,
    allowed_app_origins=settings.cors_origins_list,
)

app.include_router(health.router, prefix="/api")
app.include_router(auth.router, prefix="/api")
app.include_router(providers.router, prefix="/api")
app.include_router(chats.router, prefix="/api")
app.include_router(chat_api_keys.router, prefix="/api")
app.include_router(sources.router, prefix="/api")
app.include_router(messages.router, prefix="/api")
app.include_router(vector_space.router, prefix="/api")
