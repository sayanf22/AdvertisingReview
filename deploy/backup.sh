#!/usr/bin/env bash
# Daily encrypted backup (plan section 5, D29): pg_dump of the designtotap database (custom format,
# as the postgres OS user) plus the media directory, in one tar stream encrypted with age to:
#   - the server's own key /etc/designtotap/backup-key.pub (used by the monthly restore test), and
#   - every recipient in BACKUP_AGE_RECIPIENT (keep at least one private key OFF the server).
# Writes /var/lib/designtotap/backups/designtotap-<UTC time>.tar.age, keeps the newest 14, and copies
# the new file to BACKUP_RCLONE_REMOTE when set. Plain data never touches the disk outside a
# private temporary directory that is removed on exit. Any failure emails ALERT_EMAIL.
# With MEDIA_STORAGE=r2 (RUNBOOK step 19) new images live in the R2 media bucket, not in MEDIA_DIR: they
# are then copied from BACKUP_MEDIA_RCLONE_REMOTE (an rclone remote with a read-only token for the media
# bucket) to BACKUP_RCLONE_REMOTE/media. Both must be set then, or the run fails (and emails ALERT_EMAIL)
# after the database backup is written and copied. rclone keeps its keys in root's rclone.conf; this
# script and its log only ever see remote names.
set -euo pipefail

# shellcheck source=deploy/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"
require_root
load_env "$DTT_ENV_FILE" BACKUP_AGE_RECIPIENT BACKUP_RCLONE_REMOTE BACKUP_MEDIA_RCLONE_REMOTE MEDIA_STORAGE MEDIA_DIR ALERT_EMAIL RESEND_API_KEY EMAIL_FROM APP_HOSTNAME RESEND_API_URL

KEEP=${BACKUP_KEEP:-14}
media_dir=${MEDIA_DIR:-$DTT_MEDIA}
stamp=$(date -u +%Y%m%dT%H%M%SZ)
target="$DTT_BACKUPS/designtotap-$stamp.tar.age"

work=""
finish() {
  local rc=$?
  if [[ -n $work && -d $work ]]; then rm -rf -- "$work"; fi
  rm -f -- "$target.partial"
  if ((rc != 0)); then
    send_alert "Desintotap backup FAILED (${APP_HOSTNAME:-server})" \
      "The daily backup failed (exit $rc) on $(hostname) at $(date -u +%Y-%m-%dT%H:%M:%SZ) UTC.
Check: sudo journalctl -u designtotap-backup -n 100" || true
  fi
  exit "$rc"
}
trap finish EXIT

umask 077
install -d -m 700 -o root -g root "$DTT_BACKUPS"
[[ -s $DTT_BACKUP_PUB ]] || die "$DTT_BACKUP_PUB is missing (run setup-server.sh)"

work=$(mktemp -d "$DTT_BACKUPS/.work.XXXXXX")
recipients="$work/recipients"
cp "$DTT_BACKUP_PUB" "$recipients"
# BACKUP_AGE_RECIPIENT: comma separated (ssh public keys contain spaces).
IFS=',' read -r -a extra <<<"${BACKUP_AGE_RECIPIENT:-}"
for r in "${extra[@]}"; do
  r=$(printf '%s' "$r" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')
  if [[ -n $r ]]; then printf '%s\n' "$r" >>"$recipients"; fi
done

log "dumping database $DTT_DB"
runuser -u postgres -- pg_dump --format=custom --compress=6 --no-password "$DTT_DB" >"$work/db.dump"
[[ -s $work/db.dump ]] || die "pg_dump wrote nothing"

mkdir -p "$work/meta"
{
  printf 'created=%s\n' "$stamp"
  printf 'host=%s\n' "$(hostname)"
  printf 'postgres=%s\n' "$(runuser -u postgres -- psql -XAtq -c 'show server_version')"
  printf 'release=%s\n' "$(basename "$(readlink -f "$DTT_CURRENT" 2>/dev/null || echo none)")"
} >"$work/meta/backup.txt"

log "encrypting to $(grep -c . "$recipients") recipient(s)"
media_parent=$(dirname "$media_dir")
media_name=$(basename "$media_dir")
tar -C "$work" -cf - db.dump meta -C "$media_parent" "$media_name" |
  age --encrypt --recipients-file "$recipients" --output "$target.partial"
mv -- "$target.partial" "$target"
chmod 600 "$target"
log "backup written: $target ($(du -h "$target" | cut -f1))"

# Keep the newest $KEEP files.
mapfile -t old < <(find "$DTT_BACKUPS" -maxdepth 1 -name 'designtotap-*.tar.age' -printf '%f\n' | sort -r | tail -n +"$((KEEP + 1))")
for f in "${old[@]}"; do rm -f -- "${DTT_BACKUPS:?}/$f"; done

if [[ -n ${BACKUP_RCLONE_REMOTE:-} ]]; then
  log "copying to the off-server remote"
  rclone copyto --immutable --retries 5 "$target" "${BACKUP_RCLONE_REMOTE%/}/$(basename "$target")"
  log "off-server copy done"
else
  warn "BACKUP_RCLONE_REMOTE is empty: this backup exists only on this server"
fi
if [[ ${MEDIA_STORAGE:-local} == r2 ]]; then
  [[ -n ${BACKUP_MEDIA_RCLONE_REMOTE:-} ]] || die "MEDIA_STORAGE=r2 but BACKUP_MEDIA_RCLONE_REMOTE is empty: images in R2 have no backup (RUNBOOK step 19)"
  [[ -n ${BACKUP_RCLONE_REMOTE:-} ]] || die "MEDIA_STORAGE=r2 but BACKUP_RCLONE_REMOTE is empty: nowhere to copy the images (RUNBOOK step 13)"
  # Image names are random and never reused, so files already copied are skipped (and the bucket lock
  # of the backups bucket never sees an overwrite). The 31-day lifecycle rule on media/ (RUNBOOK step 13)
  # deletes each copy the day after its 30-day lock ends, so a live image is copied again with a fresh
  # lock; images deleted by clean-up or erasure are not copied again and leave the backups.
  log "copying new images from the media bucket to the off-server remote"
  rclone copy --ignore-existing --retries 5 --include '*.webp' "$BACKUP_MEDIA_RCLONE_REMOTE" "${BACKUP_RCLONE_REMOTE%/}/media"
  log "image copy done"
fi
