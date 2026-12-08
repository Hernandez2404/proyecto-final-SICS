from __future__ import annotations

from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.api.routes.messages import reset_chat_api_key_rate_limits
from app.core.config import settings
from app.core.crypto import (
    CHAT_API_KEY_PREFIX,
    decrypt_secret,
    encrypt_secret,
    generate_chat_api_key,
    make_key_hint,
    verify_api_key_hash,
)
from app.db.base import Base
from app.db.session import get_db
from app.main import app
from app.services import rag_adapter


class TestCryptoHelpers(unittest.TestCase):
    def test_fernet_roundtrip_and_hint(self) -> None:
        secret = "sk-test-provider-secret-987654"
        encrypted = encrypt_secret(secret)
        self.assertNotEqual(encrypted, secret)
        self.assertNotIn(secret, encrypted)
        self.assertEqual(decrypt_secret(encrypted), secret)
        self.assertEqual(make_key_hint(secret), "...7654")

    def test_chat_api_key_generation_and_verification(self) -> None:
        raw, prefix, key_hash = generate_chat_api_key()
        self.assertTrue(raw.startswith(CHAT_API_KEY_PREFIX))
        self.assertTrue(raw.startswith(prefix))
        self.assertEqual(len(key_hash), 64)
        self.assertTrue(verify_api_key_hash(raw, key_hash))
        self.assertFalse(verify_api_key_hash(raw + "x", key_hash))


class TestProvidersAndChatApiKey(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        tmp = Path(self._tmpdir.name)
        self._orig = {
            "RAG_BACKEND": settings.RAG_BACKEND,
            "STORAGE_DIR": settings.STORAGE_DIR,
            "VECTOR_DB_DIR": settings.VECTOR_DB_DIR,
            "DEEPSEEK_API_KEY": settings.DEEPSEEK_API_KEY,
            "GEMINI_API_KEY": settings.GEMINI_API_KEY,
            "CHAT_API_KEY_RATE_LIMIT_PER_MINUTE": settings.CHAT_API_KEY_RATE_LIMIT_PER_MINUTE,
        }

        settings.RAG_BACKEND = "mock"
        settings.STORAGE_DIR = str(tmp / "storage")
        settings.VECTOR_DB_DIR = str(tmp / "vector_db")
        settings.DEEPSEEK_API_KEY = "sk-server-deepseek-dummy"
        settings.GEMINI_API_KEY = "gm-server-gemini-dummy"
        settings.CHAT_API_KEY_RATE_LIMIT_PER_MINUTE = 5
        Path(settings.STORAGE_DIR).mkdir(parents=True, exist_ok=True)
        Path(settings.VECTOR_DB_DIR).mkdir(parents=True, exist_ok=True)

        db_path = tmp / "test_providers.db"
        self._engine = create_engine(
            f"sqlite:///{db_path}",
            connect_args={"check_same_thread": False},
            future=True,
        )
        Base.metadata.create_all(bind=self._engine)
        self._SessionLocal = sessionmaker(bind=self._engine, autocommit=False, autoflush=False, expire_on_commit=False)

        def _override_get_db():
            db = self._SessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = _override_get_db
        rag_adapter.reset_rag_service()
        reset_chat_api_key_rate_limits()
        self.client = TestClient(app)

    def tearDown(self) -> None:
        app.dependency_overrides.clear()
        rag_adapter.reset_rag_service()
        reset_chat_api_key_rate_limits()
        self._engine.dispose()
        for k, v in self._orig.items():
            setattr(settings, k, v)
        self._tmpdir.cleanup()

    def _create_user_and_chat(self, username: str, email: str, title: str = "Chat Base") -> tuple[dict[str, str], str]:
        r = self.client.post(
            "/api/auth/register",
            json={"username": username, "email": email, "password": "Password123!"},
        )
        self.assertEqual(r.status_code, 201, r.text)
        headers = {"Authorization": f"Bearer {r.json()['access_token']}"}
        c = self.client.post("/api/chats", json={"title": title}, headers=headers)
        self.assertEqual(c.status_code, 201, c.text)
        return headers, c.json()["id"]

    def test_providers_crud_security_isolation_and_config_fallback(self) -> None:
        h1, cid1 = self._create_user_and_chat("prov_u1", "prov_u1@unal.edu.co", "Chat U1")
        h2, cid2 = self._create_user_and_chat("prov_u2", "prov_u2@unal.edu.co", "Chat U2")

        # 1. Catalogo inicial incluye modelos del servidor
        cat = self.client.get("/api/providers/models", headers=h1)
        self.assertEqual(cat.status_code, 200, cat.text)
        server_models = cat.json()["server_models"]
        self.assertTrue(any(m["provider"] == "deepseek" for m in server_models))
        self.assertTrue(any(m["provider"] == "gemini" for m in server_models))
        self.assertEqual(cat.json()["user_credentials"], [])

        # 2. Bloqueos de validacion y SSRF en base_url
        r_missing_url = self.client.post(
            "/api/providers",
            headers=h1,
            json={"label": "Sin URL", "provider": "openai_compatible", "api_key": "sk-12345678"},
        )
        self.assertEqual(r_missing_url.status_code, 422)

        r_ssrf = self.client.post(
            "/api/providers",
            headers=h1,
            json={
                "label": "SSRF",
                "provider": "openai_compatible",
                "api_key": "sk-12345678",
                "base_url": "http://169.254.169.254/v1",
            },
        )
        self.assertEqual(r_ssrf.status_code, 400)

        # 3. Crear credencial valida (nunca expone el secreto en respuesta)
        r_cred = self.client.post(
            "/api/providers",
            headers=h1,
            json={"label": "Mi OpenAI", "provider": "openai", "api_key": "sk-user-secret-9988"},
        )
        self.assertEqual(r_cred.status_code, 201, r_cred.text)
        cred = r_cred.json()
        self.assertEqual(cred["key_hint"], "...9988")
        self.assertNotIn("api_key", cred)
        self.assertNotIn("sk-user-secret-9988", r_cred.text)
        cred_id = cred["id"]

        # 4. Aislamiento entre usuarios
        self.assertEqual(self.client.patch(f"/api/providers/{cred_id}", headers=h2, json={"label": "Hack"}).status_code, 404)
        self.assertEqual(self.client.delete(f"/api/providers/{cred_id}", headers=h2).status_code, 404)
        r_steal = self.client.patch(
            f"/api/chats/{cid2}/config",
            headers=h2,
            json={"llm_source": "user", "llm_credential_id": cred_id, "llm_model": "gpt-4o-mini"},
        )
        self.assertEqual(r_steal.status_code, 404)

        # 5. Descubrir modelos de la credencial (mockeado)
        with patch("app.api.routes.providers.discover_provider_models", return_value=["gpt-4o", "gpt-4o-mini"]):
            disc = self.client.post(f"/api/providers/{cred_id}/models", headers=h1)
        self.assertEqual(disc.status_code, 200, disc.text)
        self.assertEqual(disc.json()["models"], ["gpt-4o", "gpt-4o-mini"])

        # 6. Asignar credencial propia al chat1 y comprobar resolucion dinamica en POST /messages
        cfg = self.client.patch(
            f"/api/chats/{cid1}/config",
            headers=h1,
            json={"llm_source": "user", "llm_credential_id": cred_id, "llm_model": "gpt-4o-mini"},
        )
        self.assertEqual(cfg.status_code, 200, cfg.text)
        self.assertEqual(cfg.json()["config"]["llm_provider"], "openai")
        self.assertEqual(cfg.json()["config"]["llm_model"], "gpt-4o-mini")

        up = self.client.post(
            f"/api/chats/{cid1}/sources/upload",
            headers=h1,
            files={"file": ("doc.md", b"# Guia\nEl codigo de acceso es ALFA-42.\n", "text/markdown")},
        )
        self.assertEqual(up.status_code, 201)

        captured_llm_cfg = {}

        def _fake_invoke(system_prompt, user_prompt, temperature, max_tokens, llm_config=None):
            captured_llm_cfg["source"] = llm_config.source
            captured_llm_cfg["provider"] = llm_config.provider
            captured_llm_cfg["model"] = llm_config.model
            captured_llm_cfg["api_key"] = llm_config.api_key
            return "El codigo es ALFA-42 [doc.md | Guia | L1-L2].", llm_config.model

        with patch("app.services.llm_service._invoke_with_fallback", side_effect=_fake_invoke):
            m = self.client.post(f"/api/chats/{cid1}/messages", headers=h1, json={"content": "Cual es el codigo?"})
        self.assertEqual(m.status_code, 201, m.text)
        self.assertEqual(captured_llm_cfg, {
            "source": "user",
            "provider": "openai",
            "model": "gpt-4o-mini",
            "api_key": "sk-user-secret-9988",
        })

        # 7. Eliminar credencial restaura el chat vinculado a llm_source='server'
        self.assertEqual(self.client.delete(f"/api/providers/{cred_id}", headers=h1).status_code, 204)
        chat_after = self.client.get(f"/api/chats/{cid1}", headers=h1).json()
        self.assertEqual(chat_after["config"]["llm_source"], "server")
        self.assertIsNone(chat_after["config"]["llm_credential_id"])

    def test_chat_api_key_lifecycle_dual_auth_stateless_and_rate_limit(self) -> None:
        h1, cid1 = self._create_user_and_chat("key_u1", "key_u1@unal.edu.co", "Asistente Ventas")
        h2, cid2 = self._create_user_and_chat("key_u2", "key_u2@unal.edu.co", "Asistente U2")

        up = self.client.post(
            f"/api/chats/{cid1}/sources/upload",
            headers=h1,
            files={"file": ("catalogo.md", b"# Catalogo\nLa garantia extendida cubre 36 meses.\n", "text/markdown")},
        )
        self.assertEqual(up.status_code, 201)

        # 1. Estado inicial sin key
        st0 = self.client.get(f"/api/chats/{cid1}/api-key", headers=h1)
        self.assertEqual(st0.status_code, 200)
        self.assertFalse(st0.json()["exists"])

        # 2. Generar API key (save_history=False por defecto)
        gen = self.client.post(f"/api/chats/{cid1}/api-key", headers=h1, json={"save_history": False})
        self.assertEqual(gen.status_code, 201, gen.text)
        raw_key = gen.json()["api_key"]
        self.assertTrue(raw_key.startswith(CHAT_API_KEY_PREFIX))

        # GET ya no expone el secreto
        st1 = self.client.get(f"/api/chats/{cid1}/api-key", headers=h1).json()
        self.assertTrue(st1["exists"] and st1["is_active"] and not st1["save_history"])
        self.assertNotIn("api_key", st1)

        # 3. Consulta externa con X-API-Key sobre /api/chats/{cid1}/messages (stateless: no ensucia BD)
        with patch("app.services.llm_service._invoke_with_fallback", return_value=("Cubre 36 meses [catalogo.md | Catalogo | L1-L2].", "deepseek-v4-pro")):
            ext = self.client.post(
                f"/api/chats/{cid1}/messages",
                headers={"X-API-Key": raw_key},
                json={
                    "content": "Cuanto dura la garantia?",
                    "history": [{"role": "user", "content": "Hola"}],
                },
            )
        self.assertEqual(ext.status_code, 201, ext.text)
        self.assertIn("36 meses", ext.json()["assistant_message"]["content"])
        self.assertGreaterEqual(len(ext.json()["assistant_message"]["citations"]), 1)

        # Historial privado sigue vacio porque save_history=False
        self.assertEqual(self.client.get(f"/api/chats/{cid1}/messages", headers=h1).json(), [])
        self.assertEqual(self.client.get(f"/api/chats/{cid1}/api-key", headers=h1).json()["request_count"], 1)

        # 4. La key del chat1 NO sirve para chat2 ni para endpoints administrativos
        self.assertEqual(
            self.client.post(f"/api/chats/{cid2}/messages", headers={"X-API-Key": raw_key}, json={"content": "Hack"}).status_code,
            401,
        )
        self.assertEqual(self.client.get(f"/api/chats/{cid1}/sources", headers={"X-API-Key": raw_key}).status_code, 401)
        self.assertEqual(self.client.delete(f"/api/chats/{cid1}", headers={"X-API-Key": raw_key}).status_code, 401)
        self.assertEqual(self.client.get(f"/api/chats/{cid1}/api-key", headers=h2).status_code, 404)

        # 5. Pausar key -> 401; reactivar + save_history=True -> guarda en historial
        self.assertEqual(self.client.patch(f"/api/chats/{cid1}/api-key", headers=h1, json={"is_active": False}).status_code, 200)
        self.assertEqual(
            self.client.post(f"/api/chats/{cid1}/messages", headers={"X-API-Key": raw_key}, json={"content": "Hola"}).status_code,
            401,
        )
        self.assertEqual(
            self.client.patch(f"/api/chats/{cid1}/api-key", headers=h1, json={"is_active": True, "save_history": True}).status_code,
            200,
        )
        with patch("app.services.llm_service._invoke_with_fallback", return_value=("Respuesta persistida.", "deepseek-v4-pro")):
            ext2 = self.client.post(
                f"/api/chats/{cid1}/messages",
                headers={"Authorization": f"Bearer {raw_key}"},
                json={"content": "Guardar en historial"},
            )
        self.assertEqual(ext2.status_code, 201, ext2.text)
        self.assertEqual(len(self.client.get(f"/api/chats/{cid1}/messages", headers=h1).json()), 2)

        # 6. Rate limit (limite de prueba = 5/min; llevamos 2 -> 3 mas OK, la 6ta -> 429)
        with patch("app.services.llm_service._invoke_with_fallback", return_value=("OK", "deepseek-v4-pro")):
            for _ in range(3):
                self.assertEqual(
                    self.client.post(f"/api/chats/{cid1}/messages", headers={"X-API-Key": raw_key}, json={"content": "ping"}).status_code,
                    201,
                )
            r429 = self.client.post(f"/api/chats/{cid1}/messages", headers={"X-API-Key": raw_key}, json={"content": "overflow"})
        self.assertEqual(r429.status_code, 429, r429.text)

        # 7. Rotar key invalida la anterior; revocar deja exists=False
        reset_chat_api_key_rate_limits()
        rotated = self.client.post(f"/api/chats/{cid1}/api-key", headers=h1, json={"save_history": False})
        self.assertEqual(rotated.status_code, 201)
        new_key = rotated.json()["api_key"]
        self.assertNotEqual(new_key, raw_key)
        self.assertEqual(
            self.client.post(f"/api/chats/{cid1}/messages", headers={"X-API-Key": raw_key}, json={"content": "vieja"}).status_code,
            401,
        )
        self.assertEqual(self.client.delete(f"/api/chats/{cid1}/api-key", headers=h1).status_code, 204)
        self.assertFalse(self.client.get(f"/api/chats/{cid1}/api-key", headers=h1).json()["exists"])
        self.assertEqual(
            self.client.post(f"/api/chats/{cid1}/messages", headers={"X-API-Key": new_key}, json={"content": "revocada"}).status_code,
            401,
        )

    def test_external_cors_for_chat_messages_only(self) -> None:
        h1, cid1 = self._create_user_and_chat("corsuser", "cors_u1@unal.edu.co")
        created = self.client.post(f"/api/chats/{cid1}/api-key", headers=h1, json={"save_history": False})
        self.assertEqual(created.status_code, 201)
        raw_key = created.json()["api_key"]

        # 1. Preflight OPTIONS desde origen externo arbitrario y desde file:// (Origin: null) -> 204 con ACAO: *
        for origin in ("https://cliente-externo.example", "http://127.0.0.1:5500", "null"):
            pre = self.client.options(
                f"/api/chats/{cid1}/messages",
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "content-type, x-api-key",
                },
            )
            self.assertEqual(pre.status_code, 204, pre.text)
            self.assertEqual(pre.headers.get("access-control-allow-origin"), "*")
            self.assertIn("X-API-Key", pre.headers.get("access-control-allow-headers", ""))

        # 2. POST real desde origen externo -> 201 con Access-Control-Allow-Origin: *
        with patch("app.services.llm_service._invoke_with_fallback", return_value=("Hola CORS", "deepseek-v4-pro")):
            post_ok = self.client.post(
                f"/api/chats/{cid1}/messages",
                headers={"Origin": "null", "X-API-Key": raw_key},
                json={"content": "Prueba desde archivo local"},
            )
        self.assertEqual(post_ok.status_code, 201, post_ok.text)
        self.assertEqual(post_ok.headers.get("access-control-allow-origin"), "*")
        self.assertIsNone(post_ok.headers.get("access-control-allow-credentials"))

        # 3. Error 401 con clave invalida desde origen externo tambien incluye ACAO: * para mostrar el error real
        post_err = self.client.post(
            f"/api/chats/{cid1}/messages",
            headers={"Origin": "http://127.0.0.1:5500", "X-API-Key": "sics_chat_invalida"},
            json={"content": "Clave mala"},
        )
        self.assertEqual(post_err.status_code, 401)
        self.assertEqual(post_err.headers.get("access-control-allow-origin"), "*")

        # 4. Otros metodos (GET /messages) y otras rutas (/providers) siguen bloqueados para origenes externos
        pre_get = self.client.options(
            f"/api/chats/{cid1}/messages",
            headers={"Origin": "https://cliente-externo.example", "Access-Control-Request-Method": "GET"},
        )
        self.assertEqual(pre_get.status_code, 400)

        pre_providers = self.client.options(
            "/api/providers",
            headers={"Origin": "https://cliente-externo.example", "Access-Control-Request-Method": "POST"},
        )
        self.assertEqual(pre_providers.status_code, 400)


if __name__ == "__main__":
    unittest.main()
