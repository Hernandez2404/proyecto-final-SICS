# Decision Arquitectonica del Pipeline RAG (Seleccion desde Parcial-2)

## 1. Resumen Ejecutivo

Tras auditar las seis configuraciones evaluadas en los dos corpus experimentales de `Parcial-2` (54 corridas sobre diagnostico de hardware en portatiles y 102 corridas sobre normativa academica del DIC - UNAL Manizales), se selecciona **R2 · Hibrida** como la configuracion base del motor RAG de produccion para `proyecto-final-SICS`, encapsulada detras del contrato `BaseRAGService` en `backend/app/services/rag_adapter.py`.

## 2. Evidencia Empirica de Parcial-2

### Experimento 1: Corpus Tecnico de Hardware (54 corridas)

| Configuracion | Cobertura | Correccion | Respaldo de citas | Abstencion | Latencia media |
|---|---|---|---|---|---|
| R0 · Base (denso fijo) | 5/6 | 4/6 | 5/5 | 3/3 | 4.10 s |
| R1 · Secciones | 3/6 | 3/6 | 6/6 | 3/3 | 4.02 s |
| **R2 · Hibrida (denso + TF-IDF)** | **6/6** | **6/6** | 5/6 | **3/3** | **3.88 s** |
| C0 · Sin RAG (control) | N/A | 1/6 | N/A | 0/3 | - |
| B1 · MiniLM (local 384d) | 3/6 | 3/6 | 6/6 | 3/3 | - |
| B2 · Gemini LLM (truncado) | 5/6 | 1/6 | 2/3 | 3/3 | - |

### Experimento 2: Corpus Normativo Bilingue DIC - UNAL (102 corridas)

| Configuracion | Cobertura | Correccion | Respaldo de citas | Abstencion | Latencia media |
|---|---|---|---|---|---|
| R0 · Base | 5/6 | 5/6 | 8/8 | 7/11 | 3.81 s |
| R1 · Secciones | 5/6 | 5/6 | 8/8 | 7/11 | 3.56 s |
| **R2 · Hibrida (denso + TF-IDF)** | **6/6** | **5/6** | **8/8** | **7/11** | **3.47 s** |
| C0 · Sin RAG | N/A | 1/6 | N/A | 4/11 | 5.56 s |
| B1 · MiniLM | 1/6 | 1/6 | 4/4 | 8/11 | 3.12 s |
| B2 · Gemini LLM | 5/6 | 1/6 | 2/4 | 8/11 | 6.13 s |

## 3. Por que R2 · Hibrida es la mejor opcion para esta aplicacion

1. **Unica configuracion con cobertura 6/6 en ambos dominios:** Combina comprension semantica multilingue (`gemini-embedding-001`, 3072 dimensiones, asimetrico `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY`) con coincidencia lexica exacta (`TfidfVectorizer`, unigramas y bigramas) usando fusion `0.65 * minmax(denso) + 0.35 * minmax(lexico)`.
2. **Ideal para inventarios, codigos y normativa:** Los documentos del MVP incluyen SKUs, codigos de producto, codigos de asignaturas y terminos tecnicos exactos donde la busqueda densa pura se diluye; la senal TF-IDF rescata coincidencias exactas sin costo adicional de API.
3. **Bajo consumo de RAM en VM Linux con Docker:** Descarta `sentence-transformers` / PyTorch (B1 obtuvo cobertura 1/6 en corpus bilingue y consume ~1.5-2 GB de RAM). Operar embeddings por API + indice numpy/TF-IDF persistido en volumen Docker `./data/vector_db` permite ejecutar el backend comodamente bajo el limite de memoria de la VM.
4. **LLM principal estable:** DeepSeek via cliente compatible con OpenAI (`DEEPSEEK_API_KEY`, `DEEPSEEK_MODEL`, `thinking` desactivado cuando aplique) entrego 100% de respuestas completas en las variantes RAG, manteniendo compatibilidad opcional con Gemini (`GEMINI_LLM_MODEL`) y usando Gemini Multimodal para ingesta opcional de PDFs escaneados.

## 4. Mejoras sobre Parcial-2 incorporadas al MVP

1. **Aislamiento multiusuario estricto:** Indices particionados y filtrados por `(user_id, chat_id)` y persistidos en `./data/vector_db/<user_id>/<chat_id>/`.
2. **Mejora de encabezados y contexto jerarquico (hallazgos D5 y D7 de Parcial-2):** Deteccion de encabezados Markdown (`#{1,4}`) y numerados con soporte de tildes/espanol, inyectando la ruta jerarquica de encabezados (`H1 > H2 > H3`) en los metadatos del chunk para no perder advertencias de vigencia ni contexto padre.
3. **Mejora de patron lexico TF-IDF (hallazgo D7 de hardware):** Patron de tokens que preserva codigos numericos, SKUs y referencias cortas (ej. `1,6`, `SKU-01`, `4100552`).
4. **Validacion automatica de citas (hallazgo D19 y D26):** Cruce post-generacion entre los localizadores `[archivo | seccion | Lx-Ly]` citados por el LLM y los chunks realmente recuperados antes de persistir `citations_json`.
5. **Parametrizacion en vivo por chat:** `chunk_size`, `chunk_overlap`, `top_k`, `temperature`, `hybrid_alpha`, `output_mode` y `system_role` almacenados en `chats.config` y editables desde la UI.
