#!/usr/bin/env sh
# Logical backup of the EnterpriseX database from the running compose stack.
set -eu
mkdir -p backups
FILE="backups/enterprisex-$(date +%Y%m%d-%H%M%S).dump"
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$FILE"
echo "Backup written to $FILE ($(wc -c < "$FILE") bytes)"
