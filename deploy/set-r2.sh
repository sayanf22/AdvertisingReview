#!/usr/bin/env bash
# set-r2.sh: move Desintotap's uploaded images to Cloudflare R2 and turn on the off-server backup copy
# (deploy/RUNBOOK.md steps 13 and 20), from a key file copied to ~/r2.env. Run it as the deploy user:
#
#   scp -i "$HOME\.ssh\designtotap_vps" "$HOME\.ssh\desintotap-r2.env" deploy@<server>:r2.env
#   ssh -t -i "$HOME\.ssh\designtotap_vps" deploy@<server> "./set-r2.sh"
#
# Order (as in the runbook): check the key file -> check every token against its bucket (list, the
# read-only token can't write, the backups bucket refuses a delete) -> write root's rclone remotes and
# the env values with MEDIA_STORAGE unchanged -> copy the images -> MEDIA_STORAGE=r2 and restart ->
# copy again (uploads made meanwhile) -> check the site and one image -> one backup to R2.
#
# Never prints a key: messages name variables and buckets only. Keys reach root's files on stdin, never
# on a command line. Before the restart any failure puts /etc/designtotap/env and root's rclone.conf back
# as they were. Local images are never deleted. ~/r2.env is shredded at the end, also after a failure.
# Safe to run again (copy the key file again first).
set -euo pipefail
set +x
umask 077

KEYS=$HOME/r2.env
ENV_FILE=/etc/designtotap/env
RCONF_DIR=/root/.config/rclone
RCONF=$RCONF_DIR/rclone.conf
MEDIA_DIR=/var/lib/designtotap/media
BACKUP_DIR=/var/lib/designtotap/backups
UNITS=(designtotap-web designtotap-worker)
NAMES=(R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET
  BACKUP_R2_ACCESS_KEY_ID BACKUP_R2_SECRET_ACCESS_KEY BACKUP_R2_BUCKET
  MEDIA_BACKUP_R2_ACCESS_KEY_ID MEDIA_BACKUP_R2_SECRET_ACCESS_KEY)
# Error codes worth naming from rclone's messages (the rest of a message is never printed).
CODES='InvalidAccessKeyId|SignatureDoesNotMatch|AccessDenied|Unauthorized|NoSuchBucket|ObjectLockedByBucketPolicy|InvalidArgument|InvalidBucketName|directory not found|no such host|i/o timeout|connection refused|certificate'

say() { printf '%s\n' "$*"; }
step() { printf '\n== %s\n' "$*"; }
stop() {
  printf '\nSTOPPED: %s\n' "$*" >&2
  exit 1
}

phase=start # start -> changed (files written, not restarted) -> switched (restarted on R2) -> finished
tmp="" keep="" timer_was_active=0 had_rconf=0
declare -A V=()

restore_files() {
  sudo install -m 600 -o root -g root "$ENV_FILE.bak" "$ENV_FILE"
  if ((had_rconf)); then
    sudo install -m 600 -o root -g root "$RCONF.bak" "$RCONF"
  else
    sudo rm -f -- "$RCONF"
  fi
}

on_exit() {
  local rc=$?
  set +e
  if ((rc != 0)) && [[ $phase == changed ]]; then
    restore_files && say "Put /etc/designtotap/env and root's rclone.conf back as they were. The site was not restarted and keeps running as before." >&2
  elif ((rc != 0)) && [[ $phase == switched ]]; then
    say "The site runs on R2 now, but a later step failed (above). Tell Kiro." >&2
  fi
  if [[ -n $tmp ]]; then
    sudo find "$tmp" -type f -exec shred -u {} + 2>/dev/null
    sudo rm -rf -- "$tmp"
  fi
  if ((timer_was_active)); then sudo systemctl start designtotap-autodeploy.timer; fi
  if [[ -f $KEYS ]]; then shred -u "$KEYS" && say "$KEYS deleted (shred)."; fi
  V=()
  if [[ -n $keep ]]; then kill "$keep" 2>/dev/null; fi
  exit "$rc"
}
trap on_exit EXIT
trap 'exit 130' INT TERM HUP

[[ $(id -u) -ne 0 ]] || stop "run this as the deploy user (./set-r2.sh), not with sudo."
[[ -f $KEYS ]] || stop "$KEYS is missing. On your computer run the scp command first, then this one again."
chmod 600 "$KEYS"

# --- 1. key file ------------------------------------------------------------------------------
step "1/8 key file"
# KEY=VALUE lines, never sourced. Windows line ends, UTF-16 and BOMs are tolerated; # lines are comments.
unknown=()
while IFS= read -r line || [[ -n $line ]]; do
  [[ $line =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=(.*)$ ]] || continue
  key=${BASH_REMATCH[2]} val=${BASH_REMATCH[3]}
  val=${val%%[[:space:]]#*}
  val=${val#"${val%%[![:space:]]*}"}
  val=${val%"${val##*[![:space:]]}"}
  if [[ $val =~ ^\"(.*)\"$ || $val =~ ^\'(.*)\'$ ]]; then val=${BASH_REMATCH[1]}; fi
  V[$key]=$val
  [[ " ${NAMES[*]} BACKUP_AGE_RECIPIENT " == *" $key "* ]] || unknown+=("$key")
done < <(LC_ALL=C tr -d '\000\r' <"$KEYS" | LC_ALL=C sed '1s/^\xEF\xBB\xBF//; 1s/^\xFF\xFE//; 1s/^\xFE\xFF//')

V[R2_ACCOUNT_ID]=${V[R2_ACCOUNT_ID]:-}
V[R2_ACCOUNT_ID]=${V[R2_ACCOUNT_ID],,}
missing=() bad=()
want() { # NAME REGEX WHAT
  local v=${V[$1]:-}
  if [[ -z $v ]]; then
    missing+=("$1")
  elif [[ ! $v =~ $2 ]]; then bad+=("$1 should be $3"); fi
}
for n in "${NAMES[@]}"; do # in the order of the key file
  case $n in
    R2_ACCOUNT_ID) want "$n" '^[0-9a-f]{32}$' "the 32-character Account ID (digits and a-f only, not the URL)" ;;
    *_ACCESS_KEY_ID) want "$n" '^[0-9a-fA-F]{32}$' "the 32-character Access Key ID of its token" ;;
    *_SECRET_ACCESS_KEY) want "$n" '^[0-9a-fA-F]{64}$' "the 64-character Secret Access Key of its token (not the token value)" ;;
    *_BUCKET) want "$n" '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$' "a bucket name (3-63 characters: a-z, 0-9 and -)" ;;
  esac
done
if [[ -n ${V[BACKUP_AGE_RECIPIENT]:-} && ! ${V[BACKUP_AGE_RECIPIENT]} =~ ^age1[02-9ac-hj-np-z]{58}$ ]]; then
  bad+=("BACKUP_AGE_RECIPIENT should be an age public key (age1... , 62 characters), or leave the line out")
fi
if ((${#missing[@]} == 0 && ${#bad[@]} == 0)); then
  [[ ${V[R2_BUCKET]} != "${V[BACKUP_R2_BUCKET]}" ]] || bad+=("R2_BUCKET and BACKUP_R2_BUCKET must be two different buckets")
  [[ ${V[R2_ACCESS_KEY_ID]} != "${V[BACKUP_R2_ACCESS_KEY_ID]}" ]] || bad+=("R2_ACCESS_KEY_ID and BACKUP_R2_ACCESS_KEY_ID are the same token: each bucket needs its own token")
  [[ ${V[R2_ACCESS_KEY_ID]} != "${V[MEDIA_BACKUP_R2_ACCESS_KEY_ID]}" ]] || bad+=("R2_ACCESS_KEY_ID and MEDIA_BACKUP_R2_ACCESS_KEY_ID are the same token: token 3 must be a separate read-only token")
  [[ ${V[BACKUP_R2_ACCESS_KEY_ID]} != "${V[MEDIA_BACKUP_R2_ACCESS_KEY_ID]}" ]] || bad+=("BACKUP_R2_ACCESS_KEY_ID and MEDIA_BACKUP_R2_ACCESS_KEY_ID are the same token")
fi
if ((${#missing[@]} + ${#bad[@]} > 0)); then
  ((${#missing[@]} == 0)) || say "Empty or missing in the key file: ${missing[*]}" >&2
  for b in "${bad[@]}"; do say "Wrong format: $b" >&2; done
  ((${#unknown[@]} == 0)) || say "Names this script doesn't use (a typo?): ${unknown[*]}" >&2
  stop "nothing was changed on the server. Fix desintotap-r2.env on your computer, then run both commands again."
fi
((${#unknown[@]} == 0)) || say "  ignored names: ${unknown[*]}"
MB=${V[R2_BUCKET]} BB=${V[BACKUP_R2_BUCKET]}
say "  9 values present and in the right format (media bucket $MB, backups bucket $BB)"

# --- 2. sudo and preflight --------------------------------------------------------------------
step "2/8 sudo"
say "Enter the deploy user's sudo password:"
sudo -v
(while sleep 50; do sudo -n true || exit 0; done) </dev/null >/dev/null 2>&1 &
keep=$!

sudo test -f "$ENV_FILE" || stop "$ENV_FILE is missing (setup-server.sh was not run?)"
command -v rclone >/dev/null || stop "rclone is not installed (sudo apt install rclone)"
command -v python3 >/dev/null || stop "python3 is not installed"
if sudo test -x /usr/local/sbin/designtotap-media-to-r2; then
  media_tool=(designtotap-media-to-r2)
elif sudo test -f /srv/designtotap/current/deploy/media-to-r2.sh; then
  media_tool=(bash /srv/designtotap/current/deploy/media-to-r2.sh)
else
  stop "the running release has no media-to-r2.sh: release the newest main first"
fi
if systemctl is-active --quiet designtotap-autodeploy.timer; then
  sudo systemctl stop designtotap-autodeploy.timer
  timer_was_active=1
fi
sudo flock -n /run/designtotap-release.lock true || stop "a release is running right now; run this again in 10 minutes"
host=$(sudo sed -n 's/^APP_HOSTNAME=//p' "$ENV_FILE" | tail -n 1 | tr -d '"')
[[ $host =~ ^[a-z0-9.-]+$ ]] || host=desintotap.in
say "  ok (auto-deploy paused during this run)"

# --- 3. tokens --------------------------------------------------------------------------------
step "3/8 checking the three tokens against their buckets (nothing switched yet)"
tmp=$(sudo mktemp -d /root/.set-r2.XXXXXX)
section() { # NAME KEY_ID SECRET [extra line]
  local extra=""
  if [[ -n ${4:-} ]]; then extra="$4"$'\n'; fi
  printf '[%s]\ntype = s3\nprovider = Cloudflare\naccess_key_id = %s\nsecret_access_key = %s\nendpoint = https://%s.r2.cloudflarestorage.com\nregion = auto\n%s# needed with a token scoped to one bucket (it may not list or create buckets)\nno_check_bucket = true\n# rclone 1.60 (Ubuntu 24.04) with R2: the upload succeeds but the follow-up calls answer 501 NotImplemented\n# without these (tested on this server, Dec 31 2026). Single PUTs up to 5 GB; backups are far smaller.\nno_head = true\nuse_multipart_uploads = false\ndisable_checksum = true\nlist_version = 2\n\n' \
    "$1" "$2" "$3" "${V[R2_ACCOUNT_ID]}" "$extra"
}
# The two remotes that stay (RUNBOOK 13.6 and 20.3) and, for this check only, the app's media token.
# acl = private on every remote: rclone 1.60 (Ubuntu 24.04) otherwise sends an x-amz-acl header R2 answers with
# "NotImplemented"; R2 only accepts "private" (all R2 objects are private).
remotes() {
  section offsite "${V[BACKUP_R2_ACCESS_KEY_ID]}" "${V[BACKUP_R2_SECRET_ACCESS_KEY]}" "acl = private"
  section media-ro "${V[MEDIA_BACKUP_R2_ACCESS_KEY_ID]}" "${V[MEDIA_BACKUP_R2_SECRET_ACCESS_KEY]}" "acl = private"
}
{
  remotes
  section media-rw "${V[R2_ACCESS_KEY_ID]}" "${V[R2_SECRET_ACCESS_KEY]}" "acl = private"
} | sudo sh -c 'umask 077; cat >"$1"' _ "$tmp/check.conf"

R=(sudo rclone --config "$tmp/check.conf" --retries 1 --low-level-retries 2 --contimeout 15s --timeout 60s)
why=""
rcl() { # rclone with the check config; stdout kept, the error reduced to a code name in $why
  local err
  err=$(mktemp)
  if "${R[@]}" "$@" 2>"$err"; then
    rm -f -- "$err"
    why=""
    return 0
  fi
  why=$(grep -oE "$CODES" "$err" | head -n 1 || true)
  # No known code: show rclone's last error line (it never contains keys), shortened.
  [[ -n $why ]] || why=$(grep -iE 'error|failed|denied|forbidden' "$err" | tail -n 1 | sed -E 's/^[0-9/: .]+//' | cut -c1-220)
  why=${why:-unknown error}
  rm -f -- "$err"
  return 1
}

fails=()
rcl lsf --max-depth 1 "offsite:$BB" >/dev/null || fails+=("Token 2 (BACKUP_R2_ACCESS_KEY_ID) can't list bucket $BB: $why")
rcl lsf --max-depth 1 "media-rw:$MB" >/dev/null || fails+=("Token 1 (R2_ACCESS_KEY_ID) can't list bucket $MB: $why")
rcl lsf --max-depth 1 "media-ro:$MB" >/dev/null || fails+=("Token 3 (MEDIA_BACKUP_R2_ACCESS_KEY_ID) can't list bucket $MB: $why")
if ((${#fails[@]} > 0)); then
  for f in "${fails[@]}"; do say "  $f" >&2; done
  say "  Check R2_ACCOUNT_ID, that each Access Key ID and Secret belong to the same token, and that the token" >&2
  say "  is limited to the right bucket (InvalidAccessKeyId/SignatureDoesNotMatch = wrong key or account ID," >&2
  say "  AccessDenied = token not allowed on that bucket, directory not found = bucket name)." >&2
  stop "nothing was changed on the server."
fi
say "  each token lists its bucket: ok"

stamp=$(date -u +%Y%m%dT%H%M%SZ)
obj="set-r2-check/ro-$stamp.txt"
if rcl rcat "media-ro:$MB/$obj" <<<'set-r2 check'; then
  rcl deletefile "media-rw:$MB/$obj" || true
  stop "token 3 (MEDIA_BACKUP_R2_ACCESS_KEY_ID) could write to $MB. Delete it in the dashboard and create it again with permission Object Read only. Nothing was changed."
fi
say "  token 3 can't write to $MB: ok (read-only)"

obj="set-r2-check/rw-$stamp.txt"
rcl rcat "media-rw:$MB/$obj" <<<'set-r2 check' ||
  stop "token 1 (R2_ACCESS_KEY_ID) can't write to $MB ($why): it needs Object Read & Write. Nothing was changed."
if ! rcl cat "media-ro:$MB/$obj" >/dev/null; then
  rcl deletefile "media-rw:$MB/$obj" || true
  stop "token 3 (MEDIA_BACKUP_R2_ACCESS_KEY_ID) can't read objects in $MB ($why). Nothing was changed."
fi
if rcl deletefile "media-ro:$MB/$obj"; then
  stop "token 3 (MEDIA_BACKUP_R2_ACCESS_KEY_ID) could delete in $MB: create it again with Object Read only. Nothing was changed."
fi
rcl deletefile "media-rw:$MB/$obj" ||
  stop "token 1 can't delete a test file in $MB ($why). The media bucket must have NO bucket lock rule (clean-up and erasure delete images): R2 -> $MB -> Settings -> Bucket lock rules -> remove it. Nothing was changed."
say "  token 1 writes and deletes in $MB, token 3 reads it: ok"

obj="set-r2-check/lock-$stamp.txt"
rcl rcat "offsite:$BB/$obj" <<<'set-r2 bucket lock check, kept by the lock rule' ||
  stop "token 2 (BACKUP_R2_ACCESS_KEY_ID) can't write to $BB ($why): it needs Object Read & Write. Nothing was changed."
if rcl deletefile "offsite:$BB/$obj"; then
  say "  $BB has NO bucket lock: a stolen key could delete every backup." >&2
  say "  Fix: Cloudflare dashboard -> R2 object storage -> $BB -> Settings -> Bucket lock rules -> Add rule:" >&2
  say "       name keep-30-days, no prefix, retention 30 days. Then run both commands again." >&2
  stop "nothing was changed on the server."
fi
lock_reason=$why
say "  $BB refused to delete a fresh file: bucket lock on ($lock_reason)"

# Lifecycle rules: R2 answers this only to a token with bucket settings rights. Object tokens usually
# get AccessDenied, so a missing answer is a reminder to check by hand, never a failure.
lifecycle() { # KEY_ID SECRET BUCKET -> sets lc_code (HTTP status) and lc_body
  local out
  out=$(printf 'user = "%s:%s"\naws-sigv4 = "aws:amz:auto:s3"\n' "$1" "$2" |
    curl --disable -sS --max-time 15 -K - -w '\n%{http_code}' \
      "https://${V[R2_ACCOUNT_ID]}.r2.cloudflarestorage.com/$3?lifecycle" 2>/dev/null) || out=$'\n000'
  lc_code=${out##*$'\n'}
  lc_body=${out%$'\n'*}
}
notes=()
lifecycle_steps="Cloudflare dashboard -> R2 object storage -> $BB -> Settings -> Object lifecycle rules -> Add rule: 'delete-after-90-days', no prefix, delete objects 90 days after upload; Add rule: 'media-after-31-days', prefix media/, delete objects 31 days after upload."
lifecycle "${V[BACKUP_R2_ACCESS_KEY_ID]}" "${V[BACKUP_R2_SECRET_ACCESS_KEY]}" "$BB"
case $lc_code in
  200)
    lc_missing=()
    grep -q '<Days>90</Days>' <<<"$lc_body" || lc_missing+=("delete-after-90-days")
    grep -q '<Prefix>media/</Prefix>' <<<"$lc_body" || lc_missing+=("media-after-31-days")
    if ((${#lc_missing[@]} == 0)); then
      lifecycle_note="found (90 days, media/ 31 days)"
    else
      lifecycle_note="MISSING: ${lc_missing[*]}"
      notes+=("Lifecycle rules missing on $BB (${lc_missing[*]}). $lifecycle_steps")
    fi
    ;;
  404)
    lifecycle_note="MISSING (no rules)"
    notes+=("Lifecycle rules missing on $BB. $lifecycle_steps")
    ;;
  *)
    lifecycle_note="not readable with these tokens: check by hand"
    notes+=("Check by hand that $BB has both lifecycle rules. $lifecycle_steps")
    ;;
esac
say "  lifecycle rules on $BB: $lifecycle_note"
lifecycle "${V[R2_ACCESS_KEY_ID]}" "${V[R2_SECRET_ACCESS_KEY]}" "$MB"
if [[ $lc_code == 200 ]] && grep -q '<Rule>' <<<"$lc_body"; then
  notes+=("$MB has a lifecycle rule: R2 would delete live images. Remove it: R2 object storage -> $MB -> Settings -> Object lifecycle rules.")
  say "  WARNING: $MB has a lifecycle rule (it would delete live images)" >&2
fi
if [[ -n ${V[BACKUP_AGE_RECIPIENT]:-} ]]; then
  printf 'age check\n' | age -r "${V[BACKUP_AGE_RECIPIENT]}" >/dev/null 2>&1 ||
    stop "BACKUP_AGE_RECIPIENT is not a key age accepts. Nothing was changed."
fi

# --- 4. write the settings --------------------------------------------------------------------
step "4/8 writing root's rclone remotes and the env file (MEDIA_STORAGE unchanged)"
sudo cp -p -- "$ENV_FILE" "$ENV_FILE.bak"
if sudo test -f "$RCONF"; then
  had_rconf=1
  sudo cp -p -- "$RCONF" "$RCONF.bak"
fi
phase=changed

# env_set: NAME=VALUE lines on stdin, each replacing its line in the env file or added at the end.
env_set() {
  sudo python3 -I -c '
import os, re, sys
p = "/etc/designtotap/env"
t = open(p).read()
for line in sys.stdin.read().splitlines():
    if "=" not in line:
        continue
    name, val = line.split("=", 1)
    new = name + "=" + val
    pat = r"^" + re.escape(name) + r"=.*$"
    if re.search(pat, t, re.M):
        t = re.sub(pat, lambda m: new, t, flags=re.M)
    else:
        t = t.rstrip("\n") + "\n" + new + "\n"
tmp = p + ".set-r2.tmp"
fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w") as f:
    f.write(t)
os.chown(tmp, 0, 0)
os.chmod(tmp, 0o600)
os.replace(tmp, p)
'
}

# root's rclone.conf: the [offsite] and [media-ro] sections are replaced, any other remote is kept.
sudo install -d -m 700 -o root -g root /root/.config "$RCONF_DIR"
remotes | sudo python3 -I -c '
import os, re, sys
p = sys.argv[1]
new = sys.stdin.read()
old = open(p).read() if os.path.exists(p) else ""
keep, skip = [], False
for line in old.splitlines(keepends=True):
    m = re.match(r"\s*\[([^\]]+)\]\s*$", line)
    if m:
        skip = m.group(1).strip() in ("offsite", "media-ro")
    if not skip:
        keep.append(line)
text = "".join(keep).strip("\n")
text = (text + "\n\n" if text else "") + new
tmp = p + ".set-r2.tmp"
fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w") as f:
    f.write(text)
os.chown(tmp, 0, 0)
os.chmod(tmp, 0o600)
os.replace(tmp, p)
' "$RCONF"

# BACKUP_AGE_RECIPIENT: an age key from the key file is added to the list, never replaces it.
age_list=$(sudo sed -n 's/^BACKUP_AGE_RECIPIENT=//p' "$ENV_FILE" | tail -n 1 | sed 's/^"//; s/"$//')
if [[ -n ${V[BACKUP_AGE_RECIPIENT]:-} ]]; then
  if [[ ",$age_list," != *",${V[BACKUP_AGE_RECIPIENT]},"* ]]; then
    age_list=${age_list:+$age_list,}${V[BACKUP_AGE_RECIPIENT]}
  fi
fi

{
  printf 'R2_ACCOUNT_ID=%s\nR2_ACCESS_KEY_ID=%s\nR2_SECRET_ACCESS_KEY=%s\nR2_BUCKET=%s\n' \
    "${V[R2_ACCOUNT_ID]}" "${V[R2_ACCESS_KEY_ID]}" "${V[R2_SECRET_ACCESS_KEY]}" "$MB"
  printf 'BACKUP_RCLONE_REMOTE=offsite:%s\nBACKUP_MEDIA_RCLONE_REMOTE=media-ro:%s\n' "$BB" "$MB"
  if [[ -n ${V[BACKUP_AGE_RECIPIENT]:-} ]]; then printf 'BACKUP_AGE_RECIPIENT=%s\n' "$age_list"; fi
} | env_set

sudo rclone --config "$RCONF" lsf --max-depth 1 "offsite:$BB" >/dev/null 2>&1 || stop "root's rclone.conf doesn't work after writing it"
sudo rclone --config "$RCONF" lsf --max-depth 1 "media-ro:$MB" >/dev/null 2>&1 || stop "root's rclone.conf doesn't work after writing it"
sudo stat -c '  %n: %a %U:%G' "$ENV_FILE" "$RCONF"
say "  set: R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET BACKUP_RCLONE_REMOTE BACKUP_MEDIA_RCLONE_REMOTE${V[BACKUP_AGE_RECIPIENT]:+ BACKUP_AGE_RECIPIENT}"

# --- 5. copy the images -----------------------------------------------------------------------
step "5/8 copying the images on this server to $MB"
local_count=$(sudo find "$MEDIA_DIR" -maxdepth 1 -type f -name '*.webp' | wc -l)
say "  images on this server: $local_count (they stay here)"
media_copy() { # [--dry-run]: runs the copy tool (it prints counts and file names only), fails unless "failed 0"
  local out code=0
  out=$(sudo "${media_tool[@]}" "$@" 2>&1) || code=$?
  tail -n 20 <<<"$out" | sed 's/^/  /'
  return "$code"
}
media_copy --dry-run || stop "the copy tool's dry run failed (above)."
media_copy || stop "not every image was copied (above). Run both commands again; images already in R2 are skipped."

# --- 6. switch and restart --------------------------------------------------------------------
step "6/8 switching to MEDIA_STORAGE=r2 and restarting"
printf 'MEDIA_STORAGE=r2\n' | env_set
sudo systemctl restart "${UNITS[@]}"
phase=switched

healthy() { # SECONDS: /api/auth/ok answers 200 through Nginx and both units are active
  local deadline=$((SECONDS + $1)) code
  while ((SECONDS < deadline)); do
    code=$(curl --disable -s -o /dev/null -w '%{http_code}' --max-time 5 --resolve "$host:443:127.0.0.1" "https://$host/api/auth/ok" || true)
    if [[ $code == 200 ]] && systemctl is-active --quiet "${UNITS[@]}"; then return 0; fi
    sleep 2
  done
  return 1
}
back_to_before() { # REASON: put both files back, restart, wait
  say "  $1. Putting the previous settings back..." >&2
  restore_files
  sudo systemctl restart "${UNITS[@]}"
  phase=restored
  if healthy 120; then
    say "  The site works again with the previous settings (local images)." >&2
  else
    say "  The site does not answer even with the previous settings: sudo journalctl -u designtotap-web -n 50" >&2
  fi
}
if ! healthy 120; then
  sudo journalctl -u designtotap-web -n 15 --no-pager -o cat | sed 's/^/  web: /' >&2 || true
  back_to_before "https://$host/api/auth/ok did not answer 200 within 2 minutes after the switch"
  stop "the switch to R2 did not work (the app's own message is above; it names variables only). Tell Kiro."
fi
say "  https://$host/api/auth/ok answers 200, ${UNITS[*]} active"
media_copy || notes+=("The second image copy (photos uploaded during the switch) reported failures: run 'sudo designtotap-media-to-r2' again until it says failed 0.")

# --- 7. one image through /media/ -------------------------------------------------------------
step "7/8 checking an existing image through https://$host/media/"
mapfile -t ids < <(sudo bash -c 'cd / && runuser -u postgres -- psql -XAtq -d designtotap -c "select id from media order by created_at desc limit 50"' 2>/dev/null || true)
img=""
for id in "${ids[@]}"; do
  [[ $id =~ ^[0-9a-f-]{36}$ ]] || continue
  if sudo test -f "$MEDIA_DIR/$id.webp"; then
    img=$id
    break
  fi
done
image_note="no images uploaded yet: skipped"
if [[ -n $img ]]; then
  got=$(mktemp)
  code=$(curl --disable -s -o "$got" -w '%{http_code}' --max-time 20 --resolve "$host:443:127.0.0.1" "https://$host/media/$img.webp" || true)
  want_sum=$(sudo sha256sum "$MEDIA_DIR/$img.webp" | cut -d' ' -f1)
  got_sum=$(sha256sum "$got" | cut -d' ' -f1)
  rm -f -- "$got"
  if [[ $code != 200 || $want_sum != "$got_sum" ]]; then
    back_to_before "an existing image did not load from R2 (HTTP $code)"
    stop "images did not load from R2. Local images are untouched. Tell Kiro."
  fi
  image_note="an existing image loads from R2, same bytes as the local copy"
fi
say "  $image_note"
phase=finished

# --- 8. one backup to R2 ----------------------------------------------------------------------
step "8/8 one backup, copied to $BB"
backup_note=""
if sudo designtotap-backup 2>&1 | sed -E 's/^[0-9TZ:-]+ /  /'; then
  newest=$(sudo find "$BACKUP_DIR" -maxdepth 1 -name 'designtotap-*.tar.age' -printf '%f\n' | sort | tail -n 1)
  if [[ -n $newest ]] && grep -qxF "$newest" < <(sudo rclone --config "$RCONF" lsf "offsite:$BB" --include "$newest" 2>/dev/null); then
    copies=$(sudo rclone --config "$RCONF" lsf "offsite:$BB/media" --include '*.webp' 2>/dev/null | wc -l)
    backup_note="$newest is in $BB; image copies in $BB/media: $copies"
  else
    backup_note="FAILED: the newest backup file is not in $BB"
    notes+=("The backup ran but its file is not in $BB. Run 'sudo designtotap-backup' and tell Kiro what it prints.")
  fi
else
  backup_note="FAILED (above)"
  notes+=("The backup failed (above): the site works on R2, but fix this before tonight's backup. Tell Kiro.")
fi
say "  $backup_note"

# --- summary ----------------------------------------------------------------------------------
age_count=0
if [[ -n $age_list ]]; then age_count=$(tr ',' '\n' <<<"$age_list" | grep -c .); fi
step "Summary"
say "  Images:          MEDIA_STORAGE=r2, bucket $MB ($local_count local images copied; the local copies stay"
say "                   in $MEDIA_DIR, delete them after 30 days: RUNBOOK step 20.11)"
say "  Image check:     $image_note"
say "  Off-server copy: BACKUP_RCLONE_REMOTE=offsite:$BB"
say "  Image backup:    BACKUP_MEDIA_RCLONE_REMOTE=media-ro:$MB (read-only token)"
say "  Backup now:      $backup_note"
say "  Bucket lock:     on ($BB refused a delete)"
say "  Lifecycle:       $lifecycle_note"
if ((age_count > 0)); then
  say "  Your backup key: BACKUP_AGE_RECIPIENT has $age_count key(s)"
else
  say "  Your backup key: BACKUP_AGE_RECIPIENT is EMPTY"
  notes+=("BACKUP_AGE_RECIPIENT is empty. Backups are encrypted only to this server's own key, and its private half is on this server: if the VPS is lost, the copies in $BB can't be opened. On your computer: 'winget install FiloSottile.age', open a new PowerShell, run 'age-keygen -o \$HOME\\.ssh\\designtotap-backup-key.txt' (it prints 'Public key: age1...'), keep that file in your password manager and never put it on the server, add the line BACKUP_AGE_RECIPIENT=age1... (the public key) to desintotap-r2.env, and run both commands again.")
fi
say "  Previous settings: $ENV_FILE.bak$( ((had_rconf)) && printf ' and %s.bak' "$RCONF")"
if ((${#notes[@]} > 0)); then
  say ""
  say "To do:"
  for n in "${notes[@]}"; do say "  - $n"; done
fi
say ""
say "Done. Keep desintotap-r2.env in your password manager (or delete it) on your computer, then tell Kiro."
case $backup_note in FAILED*) exit 1 ;; esac
