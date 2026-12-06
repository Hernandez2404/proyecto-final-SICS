# Stage 1: Compilacion del frontend React + Vite (o placeholder si aun no existe package.json)
FROM node:20-alpine AS builder

ARG VITE_API_URL=/api
ENV VITE_API_URL=${VITE_API_URL}

WORKDIR /app
COPY frontend/ /app/

RUN if [ -f /app/package.json ]; then \
      if [ -f /app/package-lock.json ]; then \
        npm ci --no-audit --no-fund; \
      else \
        npm install --no-audit --no-fund; \
      fi && \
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
