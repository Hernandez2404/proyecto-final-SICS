# Instrucciones para el Desarrollo del Frontend (Claude)

Esta carpeta `frontend/` esta reservada para la aplicacion web React + Vite + Tailwind CSS + Lucide Icons + `react-markdown` (con `remark-gfm`).

## Contrato Obligatorio

Lee la especificacion tecnica completa antes de crear archivos aqui:
- `../docs/FRONTEND_SPEC_CLAUDE.md`

## Reglas de Integracion con Docker y Nginx

1. Crea el proyecto Vite directamente en `frontend/` (`frontend/package.json`, `frontend/vite.config.*`, `frontend/index.html`, `frontend/src/...`).
2. Usa `import.meta.env.VITE_API_URL || "/api"` como URL base del cliente HTTP.
3. El build de produccion (`npm run build`) debe generar la salida en `frontend/dist/`.
4. No modifiques `frontend/Dockerfile` ni `nginx/default.conf`: detectan automaticamente `package.json`, compilan el bundle y lo sirven en `/` con fallback SPA, mientras `/api/*` se enruta hacia FastAPI.
5. No subas `node_modules/` ni `dist/` a Git (ya estan bloqueados en `.gitignore`).
