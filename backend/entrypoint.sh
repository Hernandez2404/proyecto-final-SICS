#!/bin/sh
set -e

mkdir -p /app/data/db /app/data/storage /app/data/vector_db

# Garantizar permisos de escritura sobre volumenes montados en la VM Linux
if [ "$(id -u)" = "0" ]; then
    chown -R appuser:appuser /app/data
    exec gosu appuser "$@"
fi

exec "$@"
