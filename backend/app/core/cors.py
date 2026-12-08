from __future__ import annotations

import re

from starlette.datastructures import MutableHeaders
from starlette.responses import Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send

_CHAT_MESSAGES_PATH_RE = re.compile(r"^/api/chats/[^/]+/messages/?$")
_ALLOWED_EXTERNAL_HEADERS = "Content-Type, X-API-Key, Authorization, Accept, X-Requested-With"


class ChatMessagesExternalCorsMiddleware:
    """
    Habilita CORS abierto (Access-Control-Allow-Origin: *) exclusivamente para
    consumo externo de POST /api/chats/{chat_id}/messages (autenticado por
    cabecera X-API-Key o Bearer, sin cookies).

    - Los origenes declarados en CORS_ORIGINS (ej. frontend local en Vite)
      siguen pasando por el CORSMiddleware estandar.
    - El resto de endpoints (auth, providers, api-key, sources, GET messages)
      conservan la politica CORS restrictiva del servidor.
    """

    def __init__(self, app: ASGIApp, allowed_app_origins: list[str] | None = None) -> None:
        self.app = app
        self.allowed_app_origins = {o.strip() for o in (allowed_app_origins or []) if o.strip()}

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        if not _CHAT_MESSAGES_PATH_RE.match(path):
            await self.app(scope, receive, send)
            return

        headers = {k.lower(): v for k, v in scope.get("headers", [])}
        origin_bytes = headers.get(b"origin")
        if not origin_bytes:
            await self.app(scope, receive, send)
            return

        origin = origin_bytes.decode("latin-1").strip()
        if origin in self.allowed_app_origins:
            await self.app(scope, receive, send)
            return

        method = scope.get("method", "").upper()

        # Preflight CORS para consumo externo POST (incluye Origin: null desde file://)
        if method == "OPTIONS":
            req_method = headers.get(b"access-control-request-method", b"").decode("latin-1").strip().upper()
            if req_method == "POST":
                response = Response(
                    status_code=204,
                    headers={
                        "Access-Control-Allow-Origin": "*",
                        "Access-Control-Allow-Methods": "POST, OPTIONS",
                        "Access-Control-Allow-Headers": _ALLOWED_EXTERNAL_HEADERS,
                        "Access-Control-Max-Age": "600",
                    },
                )
                await response(scope, receive, send)
                return

            await self.app(scope, receive, send)
            return

        if method == "POST":
            async def send_with_cors(message: Message) -> None:
                if message["type"] == "http.response.start":
                    resp_headers = MutableHeaders(scope=message)
                    # Nunca combinar ACAO: * con Access-Control-Allow-Credentials: true
                    if "access-control-allow-credentials" in resp_headers:
                        del resp_headers["access-control-allow-credentials"]
                    resp_headers["Access-Control-Allow-Origin"] = "*"
                    if "access-control-expose-headers" not in resp_headers:
                        resp_headers["Access-Control-Expose-Headers"] = "Retry-After"
                await send(message)

            await self.app(scope, receive, send_with_cors)
            return

        await self.app(scope, receive, send)
