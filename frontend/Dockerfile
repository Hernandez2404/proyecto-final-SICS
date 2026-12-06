# Stage 1: Compilacion del frontend React 19 + Vite 8 + Tailwind 4 (Node 22 Debian glibc)
FROM node:22-slim AS builder

ARG VITE_API_URL=/api
ENV VITE_API_URL=${VITE_API_URL}

WORKDIR /app
COPY frontend/ /app/

RUN if [ -f /app/package.json ]; then \
      rm -rf /app/node_modules /app/dist /app/package-lock.json && \
      npm install --no-audit --no-fund && \
      npm run build; \
    else \
      mkdir -p /app/dist && \
      cp /app/placeholder/index.html /app/dist/index.html; \
    fi

# Stage 2: Nginx sirviendo el SPA en / y proxy inverso de /api/* -> backend:8000
FROM nginx:1.27-alpine

RUN rm -f /etc/nginx/conf.d/default.conf
COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
