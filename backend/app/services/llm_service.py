from __future__ import annotations

from dataclasses import dataclass
import json
import logging
import re
import time
from typing import Any

from google import genai
from google.genai import types
import httpx
from openai import OpenAI
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.crypto import decrypt_secret
from app.models.provider_credential import UserProviderCredential
from app.services.ingestion_service import IngestionError, validate_public_url
from app.services.rag_adapter import count_tokens

logger = logging.getLogger(__name__)

_CITATION_INLINE_RE = re.compile(r"\[([^[\]\n]+?\|[^[\]\n]+?)\](?!\()")
_NON_CHAT_MODEL_TOKENS = (
    "embedding",
    "tts",
    "image",
    "imagen",
    "lyria",
    "veo",
    "audio",
    "whisper",
    "dall-e",
    "moderation",
    "transcribe",
    "robotics",
    "computer-use",
    "live",
    "aqa",
)


class LLMServiceError(Exception):
    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


@dataclass(frozen=True)
class ResolvedLLMConfig:
    source: str                      # "server" | "user"
    provider: str                    # "deepseek" | "gemini" | "openai" | "openai_compatible"
    model: str
    api_key: str
    base_url: str | None = None


def _norm_locator(value: str) -> str:
    return re.sub(r"\s+", " ", str(value or "").replace("–", "-").replace("—", "-")).strip().lower()


def get_server_models_catalog() -> list[dict[str, Any]]:
    options: list[dict[str, Any]] = []
    default_provider = settings.LLM_PROVIDER.strip().lower()

    if settings.DEEPSEEK_API_KEY.strip():
        for model in settings.server_deepseek_models_list:
            options.append(
                {
                    "provider": "deepseek",
                    "model": model,
                    "label": f"DeepSeek · {model}",
                    "is_default": (default_provider == "deepseek" and model == settings.DEEPSEEK_MODEL),
                }
            )

    if settings.GEMINI_API_KEY.strip():
        for model in settings.server_gemini_models_list:
            options.append(
                {
                    "provider": "gemini",
                    "model": model,
                    "label": f"Google Gemini · {model}",
                    "is_default": (default_provider == "gemini" and model == settings.GEMINI_LLM_MODEL),
                }
            )

    if options and not any(o["is_default"] for o in options):
        options[0]["is_default"] = True
    return options


def resolve_llm_config(db: Session | None, user_id: str, chat_cfg: dict[str, Any]) -> ResolvedLLMConfig:
    source = str(chat_cfg.get("llm_source") or "server").strip().lower()
    provider = str(chat_cfg.get("llm_provider") or settings.LLM_PROVIDER).strip().lower()
    model = str(chat_cfg.get("llm_model") or "").strip()

    if source == "user":
        cred_id = chat_cfg.get("llm_credential_id")
        if not cred_id or db is None:
            raise LLMServiceError(
                "El chat esta configurado con proveedor propio, pero falta llm_credential_id.",
                status_code=400,
            )
        cred = db.execute(
            select(UserProviderCredential).where(
                UserProviderCredential.id == cred_id,
                UserProviderCredential.user_id == user_id,
            )
        ).scalar_one_or_none()
        if cred is None:
            raise LLMServiceError(
                "La credencial de proveedor configurada en el chat ya no existe. Selecciona otro modelo en Parametros.",
                status_code=400,
            )
        try:
            api_key = decrypt_secret(cred.api_key_encrypted)
        except ValueError as exc:
            raise LLMServiceError(str(exc), status_code=500) from exc

        base_url = cred.base_url
        if cred.provider == "openai_compatible":
            if not base_url:
                raise LLMServiceError("La credencial openai_compatible no tiene base_url.", status_code=400)
            try:
                base_url = validate_public_url(base_url)
            except IngestionError as exc:
                raise LLMServiceError(exc.message, status_code=400) from exc
        elif cred.provider == "deepseek" and not base_url:
            base_url = settings.DEEPSEEK_BASE_URL.strip()

        resolved_model = model or (
            settings.GEMINI_LLM_MODEL if cred.provider == "gemini" else settings.DEEPSEEK_MODEL
        )
        return ResolvedLLMConfig(
            source="user",
            provider=cred.provider,
            model=resolved_model,
            api_key=api_key,
            base_url=base_url,
        )

    # source == "server"
    if provider not in {"deepseek", "gemini"}:
        provider = settings.LLM_PROVIDER.strip().lower()
        if provider not in {"deepseek", "gemini"}:
            provider = "deepseek"

    if provider == "gemini":
        resolved_model = model or settings.GEMINI_LLM_MODEL
        return ResolvedLLMConfig(
            source="server",
            provider="gemini",
            model=resolved_model,
            api_key=settings.GEMINI_API_KEY.strip(),
            base_url=None,
        )

    resolved_model = model or settings.DEEPSEEK_MODEL
    return ResolvedLLMConfig(
        source="server",
        provider="deepseek",
        model=resolved_model,
        api_key=settings.DEEPSEEK_API_KEY.strip(),
        base_url=settings.DEEPSEEK_BASE_URL.strip(),
    )


def discover_provider_models(provider: str, api_key: str, base_url: str | None = None) -> list[str]:
    """
    Consulta en vivo los modelos disponibles para una credencial externa.
    Filtra modelos de embeddings/audio/imagen para mostrar modelos de chat.
    """
    prov = provider.strip().lower()
    if prov == "gemini":
        try:
            client = genai.Client(api_key=api_key.strip())
            names: list[str] = []
            for m in client.models.list():
                raw_name = (m.name or "").removeprefix("models/").strip()
                lower = raw_name.lower()
                if not raw_name:
                    continue
                if any(tok in lower for tok in _NON_CHAT_MODEL_TOKENS):
                    continue
                if lower.startswith(("gemini-", "gemma-")):
                    names.append(raw_name)
            return sorted(set(names))
        except Exception as exc:
            raise LLMServiceError(f"No se pudo conectar con Google Gemini: {exc}", status_code=502) from exc

    # DeepSeek / OpenAI / OpenAI-compatible
    if prov == "deepseek":
        target_base = (base_url or settings.DEEPSEEK_BASE_URL).strip().rstrip("/")
    elif prov == "openai":
        target_base = (base_url or "https://api.openai.com/v1").strip().rstrip("/")
    else:
        if not base_url:
            raise LLMServiceError("base_url es obligatorio para openai_compatible.", status_code=400)
        try:
            target_base = validate_public_url(base_url).rstrip("/")
        except IngestionError as exc:
            raise LLMServiceError(exc.message, status_code=400) from exc

    models_url = f"{target_base}/models"
    try:
        with httpx.Client(timeout=20.0, follow_redirects=True) as client:
            resp = client.get(models_url, headers={"Authorization": f"Bearer {api_key.strip()}"})
        if resp.status_code in (401, 403):
            raise LLMServiceError("API Key rechazada por el proveedor (401/403).", status_code=400)
        if resp.status_code >= 400:
            raise LLMServiceError(
                f"El proveedor respondio HTTP {resp.status_code} al listar modelos.",
                status_code=502,
            )
        payload = resp.json()
        raw_items = payload.get("data", []) if isinstance(payload, dict) else []
        ids: list[str] = []
        for item in raw_items:
            mid = str(item.get("id") or "").strip() if isinstance(item, dict) else ""
            lower = mid.lower()
            if not mid or any(tok in lower for tok in _NON_CHAT_MODEL_TOKENS):
                continue
            ids.append(mid)
        return sorted(set(ids))[:150]
    except LLMServiceError:
        raise
    except Exception as exc:
        raise LLMServiceError(f"Error conectando con {models_url}: {exc}", status_code=502) from exc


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


def _call_openai_style(
    provider_label: str,
    api_key: str,
    base_url: str | None,
    model_id: str,
    system_prompt: str,
    user_prompt: str,
    temperature: float,
    max_tokens: int,
) -> str:
    if not api_key:
        raise LLMServiceError(f"API key no configurada para {provider_label}.", status_code=503)

    client_kwargs: dict[str, Any] = {"api_key": api_key}
    if base_url:
        client_kwargs["base_url"] = base_url
    client = OpenAI(**client_kwargs)

    kwargs_extra: dict[str, Any] = {}
    if (
        provider_label == "deepseek"
        and settings.DEEPSEEK_DISABLE_THINKING
        and model_id.lower().startswith("deepseek")
    ):
        kwargs_extra["extra_body"] = {"thinking": {"type": "disabled"}}

    last_exc: Exception | None = None
    for attempt in range(3):
        try:
            resp = client.chat.completions.create(
                model=model_id,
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
                raise LLMServiceError(f"{provider_label} devolvio una respuesta vacia.", status_code=502)
            return content
        except Exception as exc:
            last_exc = exc
            if attempt < 2:
                wait_s = 2 ** (attempt + 1)
                logger.warning("Error llamando a %s/%s (%s); reintentando en %ss...", provider_label, model_id, exc, wait_s)
                time.sleep(wait_s)
    raise LLMServiceError(f"Error al consultar {provider_label} ({model_id}): {last_exc}", status_code=502)


def _call_gemini_model(
    api_key: str,
    model_id: str,
    system_prompt: str,
    user_prompt: str,
    temperature: float,
    max_tokens: int,
) -> str:
    if not api_key:
        raise LLMServiceError("GEMINI_API_KEY no esta configurada.", status_code=503)

    client = genai.Client(api_key=api_key)
    last_exc: Exception | None = None
    use_thinking_cfg = True

    for attempt in range(3):
        try:
            cfg_kwargs: dict[str, Any] = {
                "system_instruction": system_prompt,
                "temperature": temperature,
                "max_output_tokens": max_tokens,
            }
            if use_thinking_cfg:
                cfg_kwargs["thinking_config"] = types.ThinkingConfig(thinking_budget=0)
            resp = client.models.generate_content(
                model=model_id,
                contents=user_prompt,
                config=types.GenerateContentConfig(**cfg_kwargs),
            )
            content = (resp.text or "").strip()
            if not content:
                raise LLMServiceError("Gemini devolvio una respuesta vacia.", status_code=502)
            return content
        except Exception as exc:
            last_exc = exc
            if use_thinking_cfg and "thinking" in str(exc).lower():
                use_thinking_cfg = False
                continue
            if attempt < 2:
                wait_s = 2 ** (attempt + 1)
                logger.warning("Error llamando a Gemini/%s (%s); reintentando en %ss...", model_id, exc, wait_s)
                time.sleep(wait_s)
    raise LLMServiceError(f"Error al consultar Gemini ({model_id}): {last_exc}", status_code=502)


def _invoke_with_fallback(
    system_prompt: str,
    user_prompt: str,
    temperature: float,
    max_tokens: int,
    llm_config: ResolvedLLMConfig | None = None,
) -> tuple[str, str]:
    # Si el usuario configuro explicitamente su propia credencial externa, se respeta sin fallback oculto al servidor
    if llm_config is not None and llm_config.source == "user":
        if llm_config.provider == "gemini":
            content = _call_gemini_model(
                api_key=llm_config.api_key,
                model_id=llm_config.model,
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                temperature=temperature,
                max_tokens=max_tokens,
            )
        else:
            content = _call_openai_style(
                provider_label=llm_config.provider,
                api_key=llm_config.api_key,
                base_url=llm_config.base_url,
                model_id=llm_config.model,
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                temperature=temperature,
                max_tokens=max_tokens,
            )
        return content, llm_config.model

    # Modo servidor: intenta el proveedor/modelo elegido en el chat y cae al proveedor alternativo del servidor si falla
    primary_provider = (
        llm_config.provider
        if llm_config is not None and llm_config.provider in {"deepseek", "gemini"}
        else settings.LLM_PROVIDER.strip().lower()
    )
    primary_model = llm_config.model if llm_config is not None else None

    if primary_provider == "gemini":
        attempts = [
            ("gemini", primary_model or settings.GEMINI_LLM_MODEL),
            ("deepseek", settings.DEEPSEEK_MODEL),
        ]
    else:
        attempts = [
            ("deepseek", primary_model or settings.DEEPSEEK_MODEL),
            ("gemini", settings.GEMINI_LLM_MODEL),
        ]

    errors: list[str] = []
    for provider, model_id in attempts:
        if provider == "deepseek" and not settings.DEEPSEEK_API_KEY.strip():
            errors.append("deepseek: sin API key en servidor")
            continue
        if provider == "gemini" and not settings.GEMINI_API_KEY.strip():
            errors.append("gemini: sin API key en servidor")
            continue
        try:
            if provider == "deepseek":
                text = _call_openai_style(
                    provider_label="deepseek",
                    api_key=settings.DEEPSEEK_API_KEY.strip(),
                    base_url=settings.DEEPSEEK_BASE_URL.strip(),
                    model_id=model_id,
                    system_prompt=system_prompt,
                    user_prompt=user_prompt,
                    temperature=temperature,
                    max_tokens=max_tokens,
                )
            else:
                text = _call_gemini_model(
                    api_key=settings.GEMINI_API_KEY.strip(),
                    model_id=model_id,
                    system_prompt=system_prompt,
                    user_prompt=user_prompt,
                    temperature=temperature,
                    max_tokens=max_tokens,
                )
            return text, model_id
        except LLMServiceError as exc:
            logger.warning("Proveedor LLM '%s/%s' fallo: %s", provider, model_id, exc.message)
            errors.append(f"{provider}/{model_id}: {exc.message}")

    raise LLMServiceError(
        "Ningun proveedor LLM configurado pudo completar la solicitud: " + " | ".join(errors),
        status_code=502,
    )


def build_verified_citations(
    answer_text: str,
    context_chunks: list[dict[str, Any]],
) -> list[dict[str, Any]]:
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
    llm_config: ResolvedLLMConfig | None = None,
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
    if llm_config is not None:
        answer_text, model_used = _invoke_with_fallback(
            system_prompt,
            user_prompt,
            temperature,
            max_tokens,
            llm_config=llm_config,
        )
    else:
        answer_text, model_used = _invoke_with_fallback(
            system_prompt,
            user_prompt,
            temperature,
            max_tokens,
        )

    citations = build_verified_citations(answer_text, used_chunks)

    return {
        "content": answer_text,
        "citations": citations,
        "model_used": model_used,
        "tokens_context": tokens_context,
        "context_truncated": context_truncated,
    }
