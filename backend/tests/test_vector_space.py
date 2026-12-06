from __future__ import annotations

import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import quote

from fastapi.testclient import TestClient
import numpy as np
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import settings
from app.db.base import Base
from app.db.session import get_db
from app.main import app
from app.models.message import Message
from app.services import rag_adapter
from app.services.vector_space import fit_lsa, fit_pca, get_vector_space_service


class TestProjectionsUnit(unittest.TestCase):
    """Criterios 1 a 4 del plan docs/VECTOR_SPACE_BACKEND_PLAN.md."""

    def test_fit_pca_sizes_bounds_and_explained(self) -> None:
        rng = np.random.default_rng(123)
        d = 3072
        for n in (0, 1, 2, 3, 600):
            if n == 0:
                emb = np.zeros((0, d), dtype=np.float32)
            else:
                raw = rng.standard_normal((n, d)).astype(np.float32)
                norms = np.linalg.norm(raw, axis=1, keepdims=True)
                emb = raw / np.where(norms == 0, 1.0, norms)

            proj = fit_pca(emb)
            self.assertEqual(proj.components.shape, (3, d))
            self.assertEqual(len(proj.explained), 3)
            if n > 0:
                coords = proj.transform(emb)
                self.assertEqual(coords.shape, (n, 3))
                self.assertLessEqual(float(np.abs(coords).max()), 1.0 + 1e-5)
                if n == 1:
                    self.assertTrue(np.allclose(coords[0], [0.0, 0.0, 0.0], atol=1e-6))

    def test_fit_pca_stable_signs_across_runs_and_permutations(self) -> None:
        rng = np.random.default_rng(77)
        # Construir datos con varianza diferenciada en 3 ejes para evitar autovalores degenerados
        factors = rng.standard_normal((40, 3)).astype(np.float32) * np.array([5.0, 2.5, 1.2], dtype=np.float32)
        basis = rng.standard_normal((3, 128)).astype(np.float32)
        noise = rng.standard_normal((40, 128)).astype(np.float32) * 0.05
        raw = factors @ basis + noise
        emb = raw / np.linalg.norm(raw, axis=1, keepdims=True)

        p1 = fit_pca(emb)
        p2 = fit_pca(emb)
        perm = rng.permutation(len(emb))
        p3 = fit_pca(emb[perm])

        self.assertTrue(np.allclose(p1.components, p2.components, atol=1e-5))
        # Mismo signo en los 3 componentes tras permutar las filas
        for axis in range(3):
            dot = float(np.dot(p1.components[axis], p3.components[axis]))
            self.assertGreater(dot, 0.999, f"Signo invertido en componente {axis}: dot={dot}")

    def test_fit_pca_query_projection_matches_cloud(self) -> None:
        rng = np.random.default_rng(99)
        raw = rng.standard_normal((25, 256)).astype(np.float32)
        emb = raw / np.linalg.norm(raw, axis=1, keepdims=True)
        proj = fit_pca(emb)
        cloud = proj.transform(emb)
        for i in (0, 7, 24):
            single = proj.transform(emb[i : i + 1])[0]
            self.assertTrue(np.allclose(single, cloud[i], atol=1e-5))

    def test_fit_lsa_edge_and_normal_cases(self) -> None:
        for count in (1, 2, 50):
            texts = [f"documento_{i} inventario demanda rotacion producto_{i % 7}" for i in range(count)]
            proj = fit_lsa(texts)
            self.assertEqual(proj.method, "lsa_tfidf")
            self.assertEqual(len(proj.explained), 3)
            self.assertEqual(proj.components.shape[0], 3)
            if proj.vectorizer is not None:
                coords = proj.transform(proj.vectorizer.transform(texts))
                self.assertEqual(coords.shape, (count, 3))
                self.assertLessEqual(float(np.abs(coords).max()), 1.0 + 1e-5)


class TestVectorSpaceAPI(unittest.TestCase):
    """Criterios 5 a 11 del plan docs/VECTOR_SPACE_BACKEND_PLAN.md (modo mock + SQLite temporal)."""

    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        tmp = Path(self._tmpdir.name)
        self._orig_backend = settings.RAG_BACKEND
        self._orig_storage = settings.STORAGE_DIR
        self._orig_vector = settings.VECTOR_DB_DIR
        self._orig_limit = settings.VECTOR_SPACE_PROBE_PER_MINUTE

        settings.RAG_BACKEND = "mock"
        settings.STORAGE_DIR = str(tmp / "storage")
        settings.VECTOR_DB_DIR = str(tmp / "vector_db")
        settings.VECTOR_SPACE_PROBE_PER_MINUTE = 30
        Path(settings.STORAGE_DIR).mkdir(parents=True, exist_ok=True)
        Path(settings.VECTOR_DB_DIR).mkdir(parents=True, exist_ok=True)

        db_path = tmp / "test.db"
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
        vs = get_vector_space_service()
        vs.clear_cache()
        vs.reset_rate_limits()
        self.client = TestClient(app)

    def tearDown(self) -> None:
        app.dependency_overrides.clear()
        rag_adapter.reset_rag_service()
        vs = get_vector_space_service()
        vs.clear_cache()
        vs.reset_rate_limits()
        self._engine.dispose()
        settings.RAG_BACKEND = self._orig_backend
        settings.STORAGE_DIR = self._orig_storage
        settings.VECTOR_DB_DIR = self._orig_vector
        settings.VECTOR_SPACE_PROBE_PER_MINUTE = self._orig_limit
        self._tmpdir.cleanup()

    def _register_and_chat(self, username: str, email: str, title: str = "Chat Test") -> tuple[dict[str, str], str, str]:
        r = self.client.post(
            "/api/auth/register",
            json={"username": username, "email": email, "password": "Password123!"},
        )
        self.assertEqual(r.status_code, 201, r.text)
        token = r.json()["access_token"]
        uid = r.json()["user"]["id"]
        headers = {"Authorization": f"Bearer {token}"}
        c = self.client.post("/api/chats", json={"title": title}, headers=headers)
        self.assertEqual(c.status_code, 201, c.text)
        return headers, uid, c.json()["id"]

    def _upload_md(self, headers: dict[str, str], chat_id: str, name: str, content: str) -> dict:
        r = self.client.post(
            f"/api/chats/{chat_id}/sources/upload",
            headers=headers,
            files={"file": (name, content.encode("utf-8"), "text/markdown")},
        )
        self.assertEqual(r.status_code, 201, r.text)
        return r.json()

    def test_empty_chat_returns_empty_points_and_null_projection(self) -> None:
        h1, _, cid = self._register_and_chat("vs_empty", "vs_empty@unal.edu.co")
        r = self.client.get(f"/api/chats/{cid}/vector-space", headers=h1)
        self.assertEqual(r.status_code, 200, r.text)
        body = r.json()
        self.assertEqual(body["points"], [])
        self.assertIsNone(body["projection"])
        self.assertIsNone(body["embedding"])
        self.assertEqual(body["stats"]["total_chunks"], 0)
        self.assertIn("etag", {k.lower() for k in r.headers})

    def test_index_etag_304_change_isolation_detail_probe_and_rate_limit(self) -> None:
        h1, u1_id, cid1 = self._register_and_chat("vs_u1", "vs_u1@unal.edu.co", "Espacio U1")
        h2, _, cid2 = self._register_and_chat("vs_u2", "vs_u2@unal.edu.co", "Espacio U2")

        # Criterio 6: indexar 2 fuentes, validar ETag, 304 y cambio al subir una tercera
        s1 = self._upload_md(
            h1,
            cid1,
            "inventario.md",
            "# Inventario Q4\n\n## Stock\nProducto SKU-101 tiene riesgo de quiebre de stock por alta demanda.\n",
        )
        s2 = self._upload_md(
            h1,
            cid1,
            "politica.md",
            "# Politica de Compras\n\n## Reposicion\nEl punto de reorden minimo es de 20 unidades en bodega.\n",
        )
        s_other = self._upload_md(
            h2,
            cid2,
            "privado_u2.md",
            "# Privado U2\nInformacion exclusiva del usuario dos.\n",
        )
        self.assertEqual(s1["status"], "indexed")
        self.assertEqual(s2["status"], "indexed")
        self.assertEqual(s_other["status"], "indexed")

        r1 = self.client.get(f"/api/chats/{cid1}/vector-space", headers=h1)
        self.assertEqual(r1.status_code, 200, r1.text)
        etag1 = r1.headers.get("ETag")
        self.assertIsNotNone(etag1)
        self.assertEqual(r1.headers.get("Cache-Control"), "private, no-cache")

        data1 = r1.json()
        self.assertEqual(data1["backend"], "mock")
        self.assertIsNone(data1["embedding"])
        self.assertEqual(data1["projection"]["method"], "lsa_tfidf")
        chunk_ids = [p["chunk_id"] for p in data1["points"]]
        self.assertEqual(len(chunk_ids), len(set(chunk_ids)))
        self.assertEqual(data1["stats"]["total_chunks"], s1["chunk_count"] + s2["chunk_count"])

        # Repetir con If-None-Match -> 304
        r304 = self.client.get(f"/api/chats/{cid1}/vector-space", headers={**h1, "If-None-Match": etag1})
        self.assertEqual(r304.status_code, 304)

        # Subir tercera fuente cambia ETag
        self._upload_md(
            h1,
            cid1,
            "proveedores.md",
            "# Proveedores\n\n## Tiempos\nProveedor Andina entrega en 48 horas para equipos de red.\n",
        )
        r2 = self.client.get(f"/api/chats/{cid1}/vector-space", headers=h1)
        self.assertEqual(r2.status_code, 200)
        self.assertNotEqual(r2.headers.get("ETag"), etag1)
        points = r2.json()["points"]
        self.assertGreaterEqual(len(points), 3)

        # Criterio 7: aislamiento multiusuario
        self.assertEqual(self.client.get(f"/api/chats/{cid1}/vector-space", headers=h2).status_code, 404)
        other_chunk_id = self.client.get(f"/api/chats/{cid2}/vector-space", headers=h2).json()["points"][0]["chunk_id"]
        self.assertEqual(
            self.client.get(f"/api/chats/{cid1}/vector-space/chunks/{quote(other_chunk_id, safe='')}", headers=h1).status_code,
            404,
        )

        # Criterio 8: detalle de chunk valido y 422 en malformado
        target_cid = points[0]["chunk_id"]
        detail_resp = self.client.get(
            f"/api/chats/{cid1}/vector-space/chunks/{quote(target_cid, safe='')}",
            headers=h1,
        )
        self.assertEqual(detail_resp.status_code, 200, detail_resp.text)
        detail = detail_resp.json()
        self.assertEqual(detail["chunk_id"], target_cid)
        self.assertIsNone(detail["vector"])
        self.assertTrue(detail["text"])
        self.assertNotIn(target_cid, [n["chunk_id"] for n in detail["neighbors"]])

        bad_resp = self.client.get(f"/api/chats/{cid1}/vector-space/chunks/no-es-un-chunk-valido", headers=h1)
        self.assertEqual(bad_resp.status_code, 422)

        # Criterio 9: sonda sin guardar mensajes en BD
        probe_resp = self.client.post(
            f"/api/chats/{cid1}/vector-space/probe",
            headers=h1,
            json={"query": "riesgo de quiebre de stock SKU-101", "top_k": 3},
        )
        self.assertEqual(probe_resp.status_code, 200, probe_resp.text)
        probe_data = probe_resp.json()
        self.assertEqual(len(probe_data["query_xyz"]), 3)
        self.assertEqual(len(probe_data["results"]), 3)
        self.assertEqual([item["rank"] for item in probe_data["results"]], [1, 2, 3])
        self.assertTrue(probe_data["lexical_only"])

        msgs = self.client.get(f"/api/chats/{cid1}/messages", headers=h1)
        self.assertEqual(msgs.status_code, 200)
        self.assertEqual(msgs.json(), [])

        # Criterio 10: 30 sondas permitidas (ya hicimos 1 -> 29 mas OK, la 31 devuelve 429)
        for _ in range(29):
            ok_r = self.client.post(
                f"/api/chats/{cid1}/vector-space/probe",
                headers=h1,
                json={"query": "punto de reorden", "top_k": 2},
            )
            self.assertEqual(ok_r.status_code, 200, ok_r.text)
        r429 = self.client.post(
            f"/api/chats/{cid1}/vector-space/probe",
            headers=h1,
            json={"query": "exceso de sondas", "top_k": 2},
        )
        self.assertEqual(r429.status_code, 429, r429.text)

        # Criterio 11: POST /messages incluye chunk_id en citas verificadas y GET /messages tolera citas legacy sin chunk_id
        # Insertar un mensaje antiguo sin chunk_id en citations_json
        with self._SessionLocal() as db:
            legacy = Message(
                chat_id=cid1,
                user_id=u1_id,
                role="assistant",
                output_mode="chat",
                content="Respuesta historica sin chunk_id.",
                citations_json=[
                    {
                        "source_id": s1["id"],
                        "source_name": "inventario.md",
                        "locator": "inventario.md | Stock | L1-L4",
                        "section": "Stock",
                        "line_start": 1,
                        "line_end": 4,
                        "score": 0.85,
                        "excerpt": "extracto historico",
                        "verified": True,
                    }
                ],
            )
            db.add(legacy)
            db.commit()

        first_locator = detail["locator"]
        fake_llm_answer = f"Segun la politica, existe riesgo de quiebre [{first_locator}]."
        with patch("app.services.llm_service._invoke_with_fallback", return_value=(fake_llm_answer, "mock-llm")):
            m_resp = self.client.post(
                f"/api/chats/{cid1}/messages",
                headers=h1,
                json={"content": "Que dice sobre quiebre de stock?"},
            )
        self.assertEqual(m_resp.status_code, 201, m_resp.text)
        asst_cites = m_resp.json()["assistant_message"]["citations"]
        self.assertGreaterEqual(len(asst_cites), 1)
        self.assertTrue(all(c["chunk_id"] is not None for c in asst_cites if c["verified"]))

        hist = self.client.get(f"/api/chats/{cid1}/messages", headers=h1)
        self.assertEqual(hist.status_code, 200, hist.text)
        hist_items = hist.json()
        self.assertEqual(len(hist_items), 3)
        self.assertIsNone(hist_items[0]["citations"][0]["chunk_id"])


if __name__ == "__main__":
    unittest.main()
