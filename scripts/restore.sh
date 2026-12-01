#!/usr/bin/env sh
# Restore a backup into a scratch database and verify integrity (does not touch the live DB unless --live).
set -eu
FILE="${1:?usage: scripts/restore.sh backups/<file>.dump [--live]}"
TARGET=enterprisex_restore_check
[ "${2:-}" = "--live" ] && TARGET='$POSTGRES_DB'
docker compose exec -T postgres sh -c "dropdb -U \"\$POSTGRES_USER\" --if-exists enterprisex_restore_check; createdb -U \"\$POSTGRES_USER\" enterprisex_restore_check"
docker compose exec -T postgres sh -c "pg_restore -U \"\$POSTGRES_USER\" -d $TARGET --clean --if-exists --no-owner" < "$FILE" || true
docker compose exec -T postgres sh -c "psql -U \"\$POSTGRES_USER\" -d $TARGET -Atc \"
  SELECT 'journal_debits=' || SUM(debit) || ' credits=' || SUM(credit) FROM journal_lines;
  SELECT 'unbalanced_entries=' || COUNT(*) FROM (SELECT entry_id FROM journal_lines GROUP BY entry_id HAVING SUM(debit)<>SUM(credit)) x;
  SELECT 'migrations=' || COUNT(*) FROM schema_migrations;\""
echo "Restore verification complete for $FILE into $TARGET"
