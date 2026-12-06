from __future__ import annotations

import inspect
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import pymupdf as fitz
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.api.routes.sources import upload_source
from app.db.base import Base
from app.db import init_db as init_db_module
from app.models.chat import Chat
from app.models.source import Source
from app.models.user import User
from app.services import ingestion_service


def _create_sample_pdf(path: Path, text: str) -> None:
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 72), text, fontsize=12)
    doc.save(str(path))
    doc.close()


class TestPdfIngestionResilience(unittest.TestCase):
    def test_upload_source_runs_in_threadpool_not_event_loop(self) -> None:
        self.assertFalse(
            inspect.iscoroutinefunction(upload_source),
            "upload_source debe ser def sincrono para no bloquear el event loop de Uvicorn.",
        )

    def test_convert_pdf_script_isolated_subprocess_success(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            pdf_path = Path(tmp) / "sample.pdf"
            sample_text = (
                "Proyecto Final SICS: Metodologia de Marco Logico y evaluacion "
                "financiera de proyectos informaticos con indicadores verificables."
            )
            _create_sample_pdf(pdf_path, sample_text)

            md = ingestion_service._convert_pdf_script(pdf_path, "sample.pdf")
            self.assertIn("Metodologia de Marco Logico", md)

    def test_convert_pdf_script_timeout_triggers_plain_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            pdf_path = Path(tmp) / "slow.pdf"
            sample_text = (
                "Documento complejo cuyo analisis vectorial excede el timeout "
                "de pymupdf4llm y debe resolverse via PyMuPDF plano sin bloquear."
            )
            _create_sample_pdf(pdf_path, sample_text)

            with patch.object(
                ingestion_service,
                "_run_pymupdf4llm_isolated",
                side_effect=subprocess.TimeoutExpired(cmd="pymupdf4llm", timeout=35),
            ):
                md = ingestion_service._convert_pdf_script(pdf_path, "slow.pdf")

            self.assertIn("## Pagina 1", md)
            self.assertIn("Documento complejo", md)

    def test_convert_pdf_script_subprocess_error_triggers_plain_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            pdf_path = Path(tmp) / "broken_table.pdf"
            sample_text = (
                "Texto legible extraible mediante fallback plano tras fallo en "
                "el subproceso aislado de pymupdf4llm."
            )
            _create_sample_pdf(pdf_path, sample_text)

            with patch.object(
                ingestion_service,
                "_run_pymupdf4llm_isolated",
                side_effect=RuntimeError("codigo 1"),
            ):
                md = ingestion_service._convert_pdf_script(pdf_path, "broken_table.pdf")

            self.assertIn("## Pagina 1", md)
            self.assertIn("Texto legible extraible", md)

    def test_recover_stuck_pending_sources_marks_only_pending(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "recover.db"
            engine = create_engine(
                f"sqlite:///{db_path}",
                connect_args={"check_same_thread": False},
                future=True,
            )
            Base.metadata.create_all(bind=engine)
            test_session = sessionmaker(
                bind=engine,
                autocommit=False,
                autoflush=False,
                expire_on_commit=False,
            )

            with test_session() as db:
                user = User(
                    username="recover_user",
                    email="recover@test.local",
                    password_hash="hash",
                )
                db.add(user)
                db.flush()
                chat = Chat(user_id=user.id, title="Test Chat")
                db.add(chat)
                db.flush()
                db.add_all(
                    [
                        Source(
                            chat_id=chat.id,
                            user_id=user.id,
                            source_type="file",
                            original_name="stuck.pdf",
                            status="pending",
                        ),
                        Source(
                            chat_id=chat.id,
                            user_id=user.id,
                            source_type="file",
                            original_name="ok.pdf",
                            status="indexed",
                            chunk_count=12,
                        ),
                    ]
                )
                db.commit()

            with patch.object(init_db_module, "SessionLocal", test_session):
                recovered = init_db_module.recover_stuck_pending_sources()

            self.assertEqual(recovered, 1)
            with test_session() as db:
                rows = {
                    s.original_name: s
                    for s in db.execute(select(Source)).scalars().all()
                }
                self.assertEqual(rows["stuck.pdf"].status, "error")
                self.assertIn("reinicio", (rows["stuck.pdf"].error_message or "").lower())
                self.assertEqual(rows["ok.pdf"].status, "indexed")
                self.assertEqual(rows["ok.pdf"].chunk_count, 12)

            engine.dispose()


if __name__ == "__main__":
    unittest.main()
