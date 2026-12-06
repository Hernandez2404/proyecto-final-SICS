from __future__ import annotations

import json
import logging
import re
import time
from typing import Any

from google import genai
from google.genai import types
from openai import OpenAI

from app.core.config import settings
from app.services.rag_adapter import count_tokens

logger = logging.getLogger(__name__)

_CITATION_INLINE_RE = re.compile(r"\[([^[\]\n]+?\|[^[\]\n]+?)\](?!\()")


class LLMServiceError(Exception):
    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def _norm_locator(value: str) -> str:
    return re.sub(r"\s+", " ", str(value or "").replace("–", "-").replace("—", "-")).strip().lower()


def _build_system_prompt(system_role: str, output_mode: str) -> str:
    base_rules = (
        f"Rol asignado: {system_role}.\n"
        "REGLAS ESTRICTAS DE ANCLAJE Y TRAZABILIDAD:\n"
        "1. Responde siempre en ESPANOL salvo que el usuario pida explicitamente otro idioma.\n"
        "2. Basa tus afirmaciones UNICAMENTE en la informacion explicita del [CONTEXTO RECUPERADO] "
        "y, cuando este presente, del [RESUMEN TABULAR VERIFICADO POR PANDAS].\n"
        "3. Para sumas, promedios, rotaciones, rankings, porcentajes o conteos de archivos CSV/XLSX, "
        "usa EXCLUSIVAMENTE las cifras exactas del [RESUMEN TABULAR VERIFICADO POR PANDAS] y nunca recalcules ni inventes numeros.\n"
        "4. Cita obligatoriamente la evidencia de cada afirmacion relevante usando EXACTAMENTE el localizador "
        "indicado en el encabezado de cada fragmento, con formato [archivo | seccion | Lx-Ly]. No alteres el nombre del archivo ni las lineas.\n"
        "5. Si la evidencia es insuficiente, parcial o la pregunta queda fuera del alcance de las fuentes, "
        "ABSTENTE explicitamente en esa parte, indica que informacion falta y NO completes con conocimiento externo.\n"
        "6. Presta especial atencion a las rutas jerarquicas de seccion y notas de vigencia cuando aparezcan en los fragmentos."
    )

    if output_mode == "report":
        return (
            f"{base_rules}\n\n"
            "FORMATO OBLIGATORIO DE REPORTE ESTRUCTURADO (Markdown GFM):\n"
            "Entrega un informe ejecutivo claro y accionable con las siguientes secciones:\n"
            "# Titulo descriptivo del reporte\n"
            "## 1. Resumen Ejecutivo\n"
            "## 2. Hallazgos Principales con Evidencia (incluye citas [archivo | seccion | Lx-Ly])\n"
            "## 3. Analisis Cuantitativo y Tablas Comparativas (usa tablas Markdown GFM con cifras verificadas si existen datos numericos)\n"
            "## 4. Alertas, Riesgos y Brechas de Informacion (indica explicitamente cualquier dato no cubierto por las fuentes)\n"
            "## 5. Recomendaciones Accionables"
        )

    return (
        f"{base_rules}\n\n"
        "FORMATO DE CONSULTA PUNTUAL:\n"
        "Responde de forma directa, estructurada y concisa en Markdown limpio (puedes usar listas o tablas breves cuando ayuden), "
        "incluyendo las citas [archivo | seccion | Lx-Ly] inmediatamente junto a los hechos que respaldan."
    )


def build_context_block(
    retrieved_chunks: list[dict[str, Any]],
    max_context_tokens: int | None = None,
) -> tuple[str, list[dict[str, Any]], int, bool]:
    limit = max_context_tokens or settings.RAG_MAX_CONTEXT_TOKENS
    blocks: list[str] = []
    used_chunks: list[dict[str, Any]] = []
    tokens_used = 0
    truncated = False

    for chunk in retrieved_chunks:
        heading_path = chunk.get("heading_path") or chunk.get("section") or ""
        path_line = f"Ruta de seccion: {heading_path}\n" if heading_path and heading_path != "Inicio" else ""
        block = f"[{chunk['locator']}] (score={chunk['score']:.4f})\n{path_line}{chunk['text']}"
        t_block = count_tokens(block + "\n\n---\n\n")

        if blocks and tokens_used + t_block > limit:
            truncated = True
            break
        if not blocks and t_block > limit:
            # Conservar al menos el primer fragmento recortado de forma segura
            approx_chars = max(500, limit * 3)
            blocks.append(block[:approx_chars])
            used_chunks.append(chunk)
            tokens_used = limit
            truncated = True
            break

        blocks.append(block)
        used_chunks.append(chunk)
        tokens_used += t_block

    return "\n\n---\n\n".join(blocks), used_chunks, tokens_used, truncated


def _build_tabular_context(tabular_sources: list[dict[str, Any]], max_chars: int = 8000) -> str:
    if not tabular_sources:
        return ""

    parts: list[str] = []
    used_chars = 0
    for src in tabular_sources:
        summary = src.get("summary")
        if not summary:
            continue
        compact = {
            "archivo": src["name"],
            "rows": summary.get("rows"),
            "columns": summary.get("columns"),
            "inventory_kpis": summary.get("inventory_kpis"),
            "numeric_stats": summary.get("numeric_stats"),
            "top_items": (summary.get("top_items") or [])[:15],
            "stockout_items": (summary.get("stockout_items") or [])[:20],
            "low_coverage_items": (summary.get("low_coverage_items") or [])[:10],
            "missing_values": summary.get("missing_values"),
        }
        compact = {k: v for k, v in compact.items() if v is not None}
        serialized = json.dumps(compact, ensure_ascii=False, indent=2)
        if used_chars + len(serialized) > max_chars and parts:
            break
        parts.append(serialized)
        used_chars += len(serialized)

    return "\n\n".join(parts)


def _call_deepseek(
    system_prompt: str,
    user_prompt: str,
    temperature: float,
    max_tokens: int,
) -> str:
    api_key = settings.DEEPSEEK_API_KEY.strip()
    if not api_key:
        raise LLMServiceError("DEEPSEEK_API_KEY no esta configurada en el servidor.", status_code=503)

    client = OpenAI(api_key=api_key, base_url=settings.DEEPSEEK_BASE_URL.strip())
    kwargs_extra: dict[str, Any] = {}
    if settings.DEEPSEEK_DISABLE_THINKING and settings.DEEPSEEK_MODEL.lower().startswith("deepseek"):
        kwargs_extra["extra_body"] = {"thinking": {"type": "disabled"}}

    last_exc: Exception | None = None
    for attempt in range(3):
        try:
            resp = client.chat.completions.create(
                model=settings.DEEPSEEK_MODEL,
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                temperature=temperature,
                max_tokens=max_tokens,
                **kwargs_extra,
            )
            content = (resp.choices[0].message.content or "").strip()
            if not content:
                raise LLMServiceError("DeepSeek devolvio una respuesta vacia.", status_code=502)
            return content
        except Exception as exc:
            last_exc = exc
            if attempt < 2:
                wait_s = 2 ** (attempt + 1)
                logger.warning("Error llamando a DeepSeek (%s); reintentando en %ss...", exc, wait_s)
                time.sleep(wait_s)
    raise LLMServiceError(f"Error al consultar DeepSeek ({settings.DEEPSEEK_MODEL}): {last_exc}", status_code=502)


def _call_gemini(
    system_prompt: str,
    user_prompt: str,
    temperature: float,
    max_tokens: int,
) -> str:
    api_key = settings.GEMINI_API_KEY.strip()
    if not api_key:
        raise LLMServiceError("GEMINI_API_KEY no esta configurada en el servidor.", status_code=503)

    client = genai.Client(api_key=api_key)
    last_exc: Exception | None = None
    for attempt in range(3):
        try:
            resp = client.models.generate_content(
                model=settings.GEMINI_LLM_MODEL,
                contents=user_prompt,
                config=types.GenerateContentConfig(
                    system_instruction=system_prompt,
                    temperature=temperature,
                    max_output_tokens=max_tokens,
                    thinking_config=types.ThinkingConfig(thinking_budget=0),
                ),
            )
            content = (resp.text or "").strip()
            if not content:
                raise LLMServiceError("Gemini devolvio una respuesta vacia.", status_code=502)
            return content
        except Exception as exc:
            last_exc = exc
            if attempt < 2:
                wait_s = 2 ** (attempt + 1)
                logger.warning("Error llamando a Gemini (%s); reintentando en %ss...", exc, wait_s)
                time.sleep(wait_s)
    raise LLMServiceError(f"Error al consultar Gemini ({settings.GEMINI_LLM_MODEL}): {last_exc}", status_code=502)


def _invoke_with_fallback(
    system_prompt: str,
    user_prompt: str,
    temperature: float,
    max_tokens: int,
) -> tuple[str, str]:
    primary = settings.LLM_PROVIDER.strip().lower()
    order = ["gemini", "deepseek"] if primary == "gemini" else ["deepseek", "gemini"]

    errors: list[str] = []
    for provider in order:
        if provider == "deepseek" and not settings.DEEPSEEK_API_KEY.strip():
            errors.append("deepseek: sin API key")
            continue
        if provider == "gemini" and not settings.GEMINI_API_KEY.strip():
            errors.append("gemini: sin API key")
            continue
        try:
            if provider == "deepseek":
                return _call_deepseek(system_prompt, user_prompt, temperature, max_tokens), settings.DEEPSEEK_MODEL
            return _call_gemini(system_prompt, user_prompt, temperature, max_tokens), settings.GEMINI_LLM_MODEL
        except LLMServiceError as exc:
            logger.warning("Proveedor LLM '%s' fallo: %s", provider, exc.message)
            errors.append(f"{provider}: {exc.message}")

    raise LLMServiceError(
        "Ningun proveedor LLM configurado pudo completar la solicitud: " + " | ".join(errors),
        status_code=502,
    )


def build_verified_citations(
    answer_text: str,
    context_chunks: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Valida automaticamente los localizadores [archivo | seccion | Lx-Ly] citados
    por el LLM contra los fragmentos realmente recuperados (mejoras D19 y D26 de Parcial-2).
    """
    by_norm_locator: dict[str, dict[str, Any]] = {
        _norm_locator(c["locator"]): c for c in context_chunks
    }

    cited_items: list[dict[str, Any]] = []
    seen_chunk_ids: set[str] = set()
    seen_unverified: set[str] = set()

    for match in _CITATION_INLINE_RE.finditer(answer_text or ""):
        raw_inner = match.group(1).strip()
        norm_key = _norm_locator(raw_inner)

        matched_chunk = by_norm_locator.get(norm_key)
        if matched_chunk is None:
            # Coincidencia flexible: mismo archivo + mismo rango de lineas
            for c in context_chunks:
                src_norm = _norm_locator(c["source_name"])
                line_tag = f"l{c['line_start']}-l{c['line_end']}" if c.get("line_start") is not None else ""
                if src_norm and norm_key.startswith(src_norm) and line_tag and line_tag in norm_key:
                    matched_chunk = c
                    break

        if matched_chunk is not None:
            cid = matched_chunk["chunk_id"]
            if cid not in seen_chunk_ids:
                seen_chunk_ids.add(cid)
                cited_items.append(
                    {
                        "chunk_id": matched_chunk["chunk_id"],
                        "source_id": matched_chunk["source_id"],
                        "source_name": matched_chunk["source_name"],
                        "locator": matched_chunk["locator"],
                        "section": matched_chunk["section"],
                        "line_start": matched_chunk.get("line_start"),
                        "line_end": matched_chunk.get("line_end"),
                        "score": matched_chunk["score"],
                        "score_dense": matched_chunk.get("score_dense"),
                        "score_lexical": matched_chunk.get("score_lexical"),
                        "excerpt": matched_chunk["excerpt"],
                        "verified": True,
                    }
                )
        elif norm_key not in seen_unverified:
            seen_unverified.add(norm_key)
            parts = [p.strip() for p in raw_inner.split("|")]
            cited_items.append(
                {
                    "chunk_id": None,
                    "source_id": "unverified",
                    "source_name": parts[0] if parts else raw_inner,
                    "locator": raw_inner,
                    "section": parts[1] if len(parts) > 1 else "Sin seccion",
                    "line_start": None,
                    "line_end": None,
                    "score": 0.0,
                    "score_dense": None,
                    "score_lexical": None,
                    "excerpt": "Localizador mencionado en la respuesta que no coincide exactamente con un fragmento recuperado.",
                    "verified": False,
                }
            )

    # Anexar fragmentos recuperados restantes usados en contexto para trazabilidad completa
    for c in context_chunks:
        if c["chunk_id"] not in seen_chunk_ids:
            seen_chunk_ids.add(c["chunk_id"])
            cited_items.append(
                {
                    "chunk_id": c["chunk_id"],
                    "source_id": c["source_id"],
                    "source_name": c["source_name"],
                    "locator": c["locator"],
                    "section": c["section"],
                    "line_start": c.get("line_start"),
                    "line_end": c.get("line_end"),
                    "score": c["score"],
                    "score_dense": c.get("score_dense"),
                    "score_lexical": c.get("score_lexical"),
                    "excerpt": c["excerpt"],
                    "verified": True,
                }
            )

    return cited_items


def generate_rag_response(
    query: str,
    retrieved_chunks: list[dict[str, Any]],
    system_role: str,
    output_mode: str,
    temperature: float,
    tabular_sources: list[dict[str, Any]] | None = None,
    recent_history: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    context_text, used_chunks, tokens_context, context_truncated = build_context_block(retrieved_chunks)
    tabular_block = _build_tabular_context(tabular_sources or [])

    system_prompt = _build_system_prompt(system_role=system_role, output_mode=output_mode)

    prompt_sections: list[str] = []
    if recent_history and output_mode == "chat":
        hist_lines = [
            f"- {'Usuario' if m['role'] == 'user' else 'Asistente'}: {m['content'][:450]}"
            for m in recent_history[-6:]
        ]
        prompt_sections.append("[HISTORIAL RECIENTE]\n" + "\n".join(hist_lines))

    prompt_sections.append(
        "[CONTEXTO RECUPERADO]\n" + (context_text if context_text else "(No se recuperaron fragmentos relevantes.)")
    )

    if tabular_block:
        prompt_sections.append(
            "[RESUMEN TABULAR VERIFICADO POR PANDAS]\n"
            "Usa estas cifras exactas para calculos, totales, promedios, rotacion y rankings:\n"
            + tabular_block
        )

    prompt_sections.append(f"[SOLICITUD DEL USUARIO]\n{query.strip()}")
    user_prompt = "\n\n".join(prompt_sections)

    max_tokens = (
        settings.REPORT_MAX_OUTPUT_TOKENS if output_mode == "report" else settings.LLM_MAX_OUTPUT_TOKENS
    )
    answer_text, model_used = _invoke_with_fallback(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        temperature=temperature,
        max_tokens=max_tokens,
    )
    citations = build_verified_citations(answer_text, used_chunks)

    return {
        "content": answer_text,
        "citations": citations,
        "model_used": model_used,
        "tokens_context": tokens_context,
        "context_truncated": context_truncated,
    }
