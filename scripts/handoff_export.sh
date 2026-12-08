#!/bin/sh
# Package the populated database for backup or another machine (docs/DEVELOPMENT.md). Run from the repository root
# with the stack running: sh scripts/handoff_export.sh [--with-evals]
# Writes data/processed/handoff-<date>/: wisnusite.dump (pg_dump custom format), reports.tar.gz (import
# reports the Information card reads), optionally assistant-evals.tar.gz, and SHA256SUMS. No credentials
# are included; the receiver sets their own database password.
set -eu
out="data/processed/handoff-$(date -u +%Y-%m-%d)"
mkdir -p "$out"

echo "Dumping the database (this takes a few minutes)…"
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -Z 6 --no-owner --no-privileges -f /tmp/wisnusite.dump'
# Copied out of the container, never through a shell redirect: PowerShell would corrupt the binary file.
docker compose cp db:/tmp/wisnusite.dump "$out/wisnusite.dump"
docker compose exec -T db rm -f /tmp/wisnusite.dump

echo "Packing import reports…"
(cd data/processed && find . -path ./assistant-evals -prune -o -path ./batches -prune -o -name report.json -print) > "$out/reports.list"
tar -czf "$out/reports.tar.gz" -C data/processed -T "$out/reports.list"
rm "$out/reports.list"

if [ "${1:-}" = "--with-evals" ]; then
  echo "Packing assistant evaluation evidence…"
  tar -czf "$out/assistant-evals.tar.gz" -C data/processed assistant-evals
fi

(cd "$out" && sha256sum wisnusite.dump *.tar.gz > SHA256SUMS)
git rev-parse HEAD > "$out/COMMIT"
echo "Done: $out"
ls -lh "$out"
