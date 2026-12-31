# shellcheck shell=bash
# Shared helpers for the Designtotap deploy scripts. Sourced, never run directly.
#
# Secrets rule: nothing here prints a value read from an env file. Errors name the variable only.

# The constants below are used by the scripts that source this file.
# shellcheck disable=SC2034

DTT_ETC=/etc/designtotap
DTT_ENV_FILE="$DTT_ETC/env"
DTT_MIGRATE_ENV_FILE="$DTT_ETC/migrate.env"
DTT_TLS_DIR="$DTT_ETC/tls"
DTT_HOME=/srv/designtotap
DTT_RELEASES="$DTT_HOME/releases"
DTT_CURRENT="$DTT_HOME/current"
DTT_REPO="$DTT_HOME/repo"
DTT_LIB=/usr/local/lib/designtotap
DTT_STATE=/var/lib/designtotap
DTT_MEDIA="$DTT_STATE/media"
DTT_BACKUPS="$DTT_STATE/backups"
DTT_BACKUP_KEY="$DTT_ETC/backup-key.txt"
DTT_BACKUP_PUB="$DTT_ETC/backup-key.pub"
DTT_USER=designtotap
DTT_DB=designtotap
DTT_NEXT_PORT=3000
DTT_UNITS=(designtotap-web.service designtotap-worker.service)
# Releases kept in $DTT_RELEASES: the current one, the previous one (rollback target) and one more.
DTT_KEEP_RELEASES=3
# Disk use of / (percent) at which uptime-check.sh emails ALERT_EMAIL, once per level.
DTT_DISK_ALERT_LEVELS=(80 90)

# Oldest runtime versions with every known security fix (raise them with each security release).
# Node.js 26.15.1: critical JSON.parse memory corruption, CVE-2026-143945 (nodejs.org, 17 Dec 2026),
# on top of the 9 Dec 2026 release (26.15.0, HTTP/2 and TLS fixes).
# nginx 1.24.0-2ubuntu7.23: USN-9159-1 and USN-9182-1 (19-20 Nov 2026, incl. the HTTP/2 RCEs
# CVE-2026-123007 and CVE-2026-123633) and USN-9796-1 (11 Dec 2026, six more, incl. CVE-2026-132779 and
# CVE-2026-141132). Ubuntu keeps "1.24.0" and raises only the package revision.
DTT_MIN_NODE=26.15.1
DTT_MIN_NGINX_DEB=1.24.0-2ubuntu7.23

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
warn() { log "WARNING: $*" >&2; }
die() {
  log "ERROR: $*" >&2
  exit 1
}

require_root() {
  [[ ${EUID:-$(id -u)} -eq 0 ]] || die "run this as root (sudo $0 ...)"
}

# load_env FILE [NAME...]: exports KEY=VALUE lines from FILE without executing it (no `source`).
# With names, only those keys are exported. Surrounding double quotes are removed, as systemd's
# EnvironmentFile does. Lines that are not KEY=VALUE are ignored.
load_env() {
  local file=$1
  shift
  [[ -r $file ]] || die "$file is missing or not readable"
  load_env_stream "$@" <"$file"
}

# load_env_stream [NAME...]: the same, reading the lines from stdin (run_app passes an already open
# file descriptor: reopening /dev/fd/N would check the root-only file permissions again).
load_env_stream() {
  local -A wanted=()
  local name
  for name in "$@"; do wanted[$name]=1; done
  local line key value
  while IFS= read -r line || [[ -n $line ]]; do
    [[ $line =~ ^[[:space:]]*([A-Z_][A-Z0-9_]*)=(.*)$ ]] || continue
    key=${BASH_REMATCH[1]}
    value=${BASH_REMATCH[2]}
    if [[ $value =~ ^\"(.*)\"[[:space:]]*$ ]]; then value=${BASH_REMATCH[1]}; fi
    if (($# > 0)) && [[ -z ${wanted[$key]:-} ]]; then continue; fi
    export "$key=$value"
  done
}

# env_value FILE NAME: prints one value (for internal use in pipelines, never to the terminal).
env_value() {
  (
    load_env "$1" "$2"
    printf '%s' "${!2:-}"
  )
}

# require_vars NAME...: fails with the names of empty variables.
require_vars() {
  local missing=() name
  for name in "$@"; do [[ -n ${!name:-} ]] || missing+=("$name"); done
  ((${#missing[@]} == 0)) || die "empty in $DTT_ENV_FILE: ${missing[*]}"
}

# curl options to reach this server's own HTTPS site through Nginx on 127.0.0.1.
# A self-signed certificate (TLS_MODE=selfsigned) is trusted explicitly, never with -k.
self_https_opts() {
  local host=$1
  local opts=(--resolve "$host:443:127.0.0.1")
  if [[ -e $DTT_TLS_DIR/selfsigned ]]; then opts+=(--cacert "$DTT_TLS_DIR/fullchain.pem"); fi
  printf '%s\n' "${opts[@]}"
}

# run_app NAMES FILE DIR CMD...: run CMD in DIR as the designtotap user with a clean environment plus
# the variables NAMES (space separated, "*" = all, "-" = none) read from FILE ("-" = none). The file reaches the
# child on file descriptor 3, so no value ever appears on a command line (ps) or in this shell's
# environment. stdin and the terminal stay attached (owner:create asks for a password).
run_app() {
  local names=$1 file=$2 dir=$3
  shift 3
  local src=/dev/null
  if [[ $file != - ]]; then src=$file; fi
  [[ -r $DTT_LIB/lib.sh ]] || die "$DTT_LIB/lib.sh is missing (run setup-server.sh)"
  env -i PATH=/usr/local/bin:/usr/bin:/bin HOME="$DTT_HOME" LANG=C.UTF-8 TERM="${TERM:-dumb}" \
    npm_config_update_notifier=false npm_config_fund=false npm_config_audit=false \
    DTT_ENV_NAMES="$names" DTT_RUN_DIR="$dir" \
    setpriv --reuid="$DTT_USER" --regid="$DTT_USER" --init-groups -- \
    bash -c '
      set -euo pipefail
      . "$0"
      if [[ $DTT_ENV_NAMES == "*" ]]; then
        load_env_stream <&3
      elif [[ $DTT_ENV_NAMES != "-" ]]; then
        read -r -a names <<<"$DTT_ENV_NAMES"
        load_env_stream "${names[@]}" <&3
      fi
      exec 3<&-
      cd "$DTT_RUN_DIR"
      unset DTT_ENV_NAMES DTT_RUN_DIR
      exec "$@"
    ' "$DTT_LIB/lib.sh" "$@" 3<"$src"
}

# require_patched_runtime: stop unless Node.js and the Nginx package are at least the versions above.
require_patched_runtime() {
  local node nginx
  node=$(node -p 'process.versions.node' 2>/dev/null || echo 0)
  dpkg --compare-versions "$node" ge "$DTT_MIN_NODE" ||
    die "Node.js $node is older than $DTT_MIN_NODE (security fixes): sudo apt update && sudo apt install --only-upgrade nodejs"
  # shellcheck disable=SC2016 # ${Version} is a dpkg-query field, not a shell variable
  nginx=$(dpkg-query -W -f='${Version}' nginx 2>/dev/null || echo 0)
  dpkg --compare-versions "$nginx" ge "$DTT_MIN_NGINX_DEB" ||
    die "nginx $nginx is older than $DTT_MIN_NGINX_DEB (security fixes): sudo apt update && sudo apt install --only-upgrade nginx nginx-common, then sudo systemctl restart nginx"
}

# wait_healthy SECONDS: Next.js answers on 127.0.0.1:3000 and both units are active.
wait_healthy() {
  local deadline=$((SECONDS + $1)) code
  while ((SECONDS < deadline)); do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:$DTT_NEXT_PORT/api/auth/ok" || true)
    if [[ $code == 200 ]] && systemctl is-active --quiet "${DTT_UNITS[@]}"; then return 0; fi
    sleep 2
  done
  return 1
}

# send_alert SUBJECT TEXT: one email to ALERT_EMAIL through the Resend HTTP API.
# Needs RESEND_API_KEY, EMAIL_FROM and ALERT_EMAIL in the environment. RESEND_API_URL exists only for
# the container check (local stub). The API key is passed in a header file, never on the command line.
# Optional IDEMPOTENCY_KEY makes Resend drop duplicates. Returns non-zero if the email was not accepted.
send_alert() {
  local subject=$1 text=$2
  if [[ -z ${ALERT_EMAIL:-} || -z ${RESEND_API_KEY:-} || -z ${EMAIL_FROM:-} ]]; then
    warn "alert not sent (ALERT_EMAIL, RESEND_API_KEY or EMAIL_FROM is empty): $subject"
    return 1
  fi
  local body
  body=$(SUBJECT="$subject" TEXT="$text" node -e '
    const e = process.env;
    process.stdout.write(JSON.stringify({ from: e.EMAIL_FROM, to: [e.ALERT_EMAIL], subject: e.SUBJECT, text: e.TEXT }));
  ') || return 1
  local code extra=()
  if [[ -n ${IDEMPOTENCY_KEY:-} ]]; then extra=(-H "Idempotency-Key: $IDEMPOTENCY_KEY"); fi
  code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 15 \
    -H @<(printf 'Authorization: Bearer %s\n' "$RESEND_API_KEY") \
    -H "Content-Type: application/json" \
    "${extra[@]}" \
    --data-binary @- "${RESEND_API_URL:-https://api.resend.com/emails}" <<<"$body" || true)
  if [[ $code == 2* ]]; then
    log "alert sent: $subject"
    return 0
  fi
  warn "alert not accepted by the email API (HTTP $code): $subject"
  return 1
}
