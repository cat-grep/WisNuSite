#!/bin/sh
# Restore a handoff package (scripts/handoff_export.sh) into a new install; see docs/DEVELOPMENT.md.
# From the repository root, after creating .env from .env.example:
#   sh scripts/handoff_import.sh <package-folder>
# Refuses a database that already holds data, so an existing install is never overwritten.
set -eu
pkg="${1:?Usage: sh scripts/handoff_import.sh <package-folder>}"
[ -f .env ] || { echo "Create .env from .env.example first and set POSTGRES_PASSWORD."; exit 1; }
[ -f "$pkg/wisnusite.dump" ] || { echo "No wisnusite.dump in $pkg"; exit 1; }

echo "Checking the package…"
(cd "$pkg" && sha256sum -c SHA256SUMS)

echo "Starting the database…"
docker compose up -d --wait db
used=$(docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT to_regclass('"'"'app.layers'"'"') IS NOT NULL"')
if [ "$used" != "f" ]; then
  echo "This database already holds data. Restore only into a new install (docker compose down -v deletes the old one)."
  exit 1
fi

echo "Restoring (about 5-10 minutes)…"
docker compose cp "$pkg/wisnusite.dump" db:/tmp/wisnusite.dump
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges --exit-on-error /tmp/wisnusite.dump && rm /tmp/wisnusite.dump'

echo "Unpacking import reports…"
mkdir -p data/processed
# Read through stdin: GNU tar takes "C:/..." for a remote host name.
tar -xzf - -C data/processed < "$pkg/reports.tar.gz"
if [ -f "$pkg/assistant-evals.tar.gz" ]; then tar -xzf - -C data/processed < "$pkg/assistant-evals.tar.gz"; fi

echo "Building and starting the application…"
docker compose up -d --build --wait
layers=$(docker compose exec -T api python -c "import json,urllib.request;print(len(json.load(urllib.request.urlopen('http://127.0.0.1:8000/api/catalog?kind=dataset'))['items']))")
port=$(grep -E '^FRONTEND_PORT=' .env | cut -d= -f2 | tr -d '\r' || true)
echo "Ready: $layers imported datasets. Open http://localhost:${port:-8080}"
