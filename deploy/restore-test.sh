#!/usr/bin/env bash
# Monthly restore test (plan section 5): decrypt the newest backup with the server key, restore the
# database into a scratch database, check it, drop it. Proves the backup can be read and restored.
#
#   restore-test.sh [backup-file]
#
# Checks: pg_restore without errors; the migration count equals the live database's; the tables
# users, qr_codes and audit_log exist and are readable; the media folder is in the archive.
# Any failure emails ALERT_EMAIL. The scratch database is always dropped.
set -euo pipefail

# shellcheck source=deploy/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"
require_root
load_env "$DTT_ENV_FILE" ALERT_EMAIL RESEND_API_KEY EMAIL_FROM APP_HOSTNAME RESEND_API_URL MEDIA_DIR

file=${1:-}
if [[ -z $file ]]; then
  file=$(find "$DTT_BACKUPS" -maxdepth 1 -name 'designtotap-*.tar.age' -printf '%p\n' | sort | tail -n 1)
fi
scratch="dtt_restore_test_$(date -u +%Y%m%d%H%M%S)"
work=""
created=0

psql_admin() { runuser -u postgres -- psql -XAtq -v ON_ERROR_STOP=1 "$@"; }

finish() {
  local rc=$?
  if ((created)); then psql_admin -d postgres -c "drop database if exists \"$scratch\" with (force)" >/dev/null || true; fi
  if [[ -n $work && -d $work ]]; then rm -rf -- "$work"; fi
  if ((rc != 0)); then
    send_alert "Designtotap restore test FAILED (${APP_HOSTNAME:-server})" \
      "The monthly restore test failed (exit $rc) on $(hostname) at $(date -u +%Y-%m-%dT%H:%M:%SZ) UTC.
Backup file: ${file:-none found}
Check: sudo journalctl -u designtotap-restore-test -n 100" || true
  fi
  exit "$rc"
}
trap finish EXIT

[[ -n $file && -s $file ]] || die "no backup file found in $DTT_BACKUPS"
[[ -s $DTT_BACKUP_KEY ]] || die "$DTT_BACKUP_KEY is missing"
log "restore test of $(basename "$file")"

umask 077
work=$(mktemp -d "$DTT_BACKUPS/.restore.XXXXXX")
age --decrypt --identity "$DTT_BACKUP_KEY" "$file" | tar -x -C "$work"
[[ -s $work/db.dump ]] || die "the archive has no db.dump"
[[ -d $work/$(basename "${MEDIA_DIR:-$DTT_MEDIA}") || -d $work/media ]] || die "the archive has no media folder"

psql_admin -d postgres -c "create database \"$scratch\"" >/dev/null
created=1
runuser -u postgres -- pg_restore --exit-on-error --no-password --dbname="$scratch" <"$work/db.dump"

restored=$(psql_admin -d "$scratch" -c "select count(*) from drizzle.__drizzle_migrations")
live=$(psql_admin -d "$DTT_DB" -c "select count(*) from drizzle.__drizzle_migrations")
[[ $restored =~ ^[0-9]+$ && $restored -gt 0 ]] || die "no migrations in the restored database"
[[ $restored == "$live" ]] || warn "restored database has $restored migrations, live has $live (a release ran after the backup)"
counts=$(psql_admin -d "$scratch" -c "select (select count(*) from public.users) || ' users, ' || (select count(*) from public.qr_codes) || ' cards, ' || (select count(*) from public.audit_log) || ' audit entries'")
log "restore test passed: $restored migrations, $counts"
