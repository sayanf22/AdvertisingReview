#!/usr/bin/env bash
# Build and switch to a new release (D29):
#
#   sudo designtotap-release <git-ref>                 # e.g. main, v1.2.0, a commit sha
#   sudo REPO_URL=<git url> designtotap-release main   # first release: clones the repository
#
# 1. fetch the repository into /srv/designtotap/repo (a mirror, owned by the designtotap user)
# 2. `git archive` the commit into /srv/designtotap/releases/<UTC time>-<sha>
# 3. `npm ci`, then `npm run build` with only the NEXT_PUBLIC_* values (they are inlined at build time)
# 4. check the production environment (the app's own config validation; names only, never values)
#    and, with APP_ENV=production, the legal details for /terms and /privacy (`npm run check:release`):
#    a release with empty legal details stops here unless ALLOW_MISSING_LEGAL=1 is set
#    (`sudo ALLOW_MISSING_LEGAL=1 designtotap-release main`, only before go-live; RUNBOOK section 18 row 24)
# 5. back up the database (from the second release on), then `npm run db:migrate` as dtt_migrator
# 6. switch /srv/designtotap/current, restart web and worker, health check
# 7. on a failed health check, switch back to the previous release automatically
# Migrations must stay backward compatible with the previous release, so a rollback is a switch.
set -euo pipefail

# shellcheck source=deploy/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"
require_root

ref=${1:-}
[[ -n $ref ]] || die "usage: $0 <git-ref>"
[[ $ref =~ ^[A-Za-z0-9][A-Za-z0-9._/@^~-]{0,199}$ ]] || die "not a git ref: $ref"

exec 9>/run/designtotap-release.lock
flock -n 9 || die "another release or rollback is running"

[[ -r $DTT_ENV_FILE && -r $DTT_MIGRATE_ENV_FILE ]] || die "run setup-server.sh first ($DTT_ENV_FILE, $DTT_MIGRATE_ENV_FILE)"
# Node.js is updated by hand (RUNBOOK.md, Maintenance): never release onto a runtime with a known hole.
require_patched_runtime
# Only names that steer this script are loaded here; the app's values stay in the env file.
load_env "$DTT_ENV_FILE" APP_HOSTNAME APP_ENV
host=${APP_HOSTNAME:?APP_HOSTNAME is empty in $DTT_ENV_FILE}

# --- 1. repository -----------------------------------------------------------------------------
if [[ ! -d $DTT_REPO ]]; then
  [[ -n ${REPO_URL:-} ]] || die "first release: set REPO_URL (git URL of the repository)"
  log "cloning the repository"
  run_app - - "$DTT_HOME" git clone --quiet --mirror "$REPO_URL" "$DTT_REPO"
else
  log "fetching the repository"
  run_app - - "$DTT_REPO" git fetch --quiet --prune --tags origin
fi
sha=$(run_app - - "$DTT_REPO" git rev-parse --verify --quiet "$ref^{commit}") || die "unknown ref: $ref"
name="$(date -u +%Y%m%dT%H%M%SZ)-${sha:0:12}"
dir="$DTT_RELEASES/$name"
log "release $name ($ref)"

switched=0
prev=""
finish() {
  local rc=$?
  if ((rc != 0 && switched == 0)) && [[ -d $dir ]]; then
    touch "$dir/.failed" 2>/dev/null || true
    log "release $name failed before the switch; the running release is unchanged"
  fi
  exit "$rc"
}
trap finish EXIT

# --- 2. files ----------------------------------------------------------------------------------
run_app - - "$DTT_REPO" bash -c 'mkdir -m 750 "$1" && git archive "$2" | tar -x -C "$1"' _ "$dir" "$sha"
printf '%s\n' "$sha" | run_app - - "$dir" tee REVISION >/dev/null

# --- 3. install and build ----------------------------------------------------------------------
log "npm ci"
run_app - - "$dir/web" npm ci --no-audit --no-fund --loglevel=error
build() {
  run_app "NODE_ENV NEXT_TELEMETRY_DISABLED APP_ENV NEXT_PUBLIC_APP_URL NEXT_PUBLIC_TURNSTILE_SITE_KEY NEXT_PUBLIC_TRACKING" \
    "$DTT_ENV_FILE" "$dir/web" npm run build
}
log "npm run build"
# The build downloads the Poppins font from Google Fonts (next/font); one retry covers a network blip.
if ! build; then
  warn "build failed, retrying once in 15 s"
  sleep 15
  build
fi
run_app - - "$dir/web" mkdir -p .next/cache

# RUN_CHECKS=1 (auto-deploy when GitHub Actions did not run): the CI checks, run here before anything changes.
if [[ ${RUN_CHECKS:-0} == 1 ]]; then
  log "checks: lint and unit tests"
  run_app - - "$dir/web" npm run --silent lint
  run_app - - "$dir/web" node_modules/.bin/vitest run --project unit --reporter=dot
fi

# --- 4. environment check ----------------------------------------------------------------------
log "checking the production environment"
run_app "*" "$DTT_ENV_FILE" "$dir/web" node_modules/.bin/tsx -e 'require("./src/server/config").config(); console.log("environment ok")'
if [[ ${APP_ENV:-} == production ]]; then
  log "checking the legal details (web/src/lib/legal.ts)"
  if ! run_app - - "$dir/web" npm run --silent check:release; then
    if [[ ${ALLOW_MISSING_LEGAL:-0} == 1 ]]; then
      warn "LEGAL DETAILS MISSING: /terms and /privacy are incomplete. Releasing anyway because ALLOW_MISSING_LEGAL=1. Do not go live like this (RUNBOOK section 18 row 24)."
    else
      die "legal details missing in web/src/lib/legal.ts (listed above): fill them in (RUNBOOK section 18 row 24), or, before go-live only, run again with ALLOW_MISSING_LEGAL=1"
    fi
  fi
fi

# --- 5. backup, migrations ---------------------------------------------------------------------
if [[ -L $DTT_CURRENT ]]; then
  prev=$(readlink -f "$DTT_CURRENT")
  if [[ ${SKIP_BACKUP:-0} != 1 ]]; then
    log "backup before migrating"
    "$DTT_LIB/backup.sh"
  fi
fi
log "npm run db:migrate"
run_app MIGRATOR_DATABASE_URL "$DTT_MIGRATE_ENV_FILE" "$dir/web" npm run --silent db:migrate

# --- 6. switch and restart ---------------------------------------------------------------------
switch_to() {
  ln -sfn "$1" "$DTT_HOME/.current.new"
  mv -Tf "$DTT_HOME/.current.new" "$DTT_CURRENT"
}
switch_to "$dir"
switched=1
systemctl enable --quiet "${DTT_UNITS[@]}"
systemctl restart "${DTT_UNITS[@]}"

healthy() {
  wait_healthy 120 || return 1
  local opts code
  mapfile -t opts < <(self_https_opts "$host")
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "${opts[@]}" "https://$host/api/auth/ok" || true)
  [[ $code == 200 ]]
}

if healthy; then
  printf '%s %s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "release" "$name" "$ref" >>"$DTT_HOME/releases.log"
  log "release $name is live"
else
  warn "health check failed for $name"
  touch "$dir/.failed"
  if [[ -n $prev && -d $prev ]]; then
    switch_to "$prev"
    systemctl restart "${DTT_UNITS[@]}"
    printf '%s %s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "auto-rollback" "$(basename "$prev")" "$ref" >>"$DTT_HOME/releases.log"
    if healthy; then die "release $name failed; rolled back to $(basename "$prev")"; fi
    die "release $name failed and the previous release $(basename "$prev") is not healthy either"
  fi
  die "release $name failed and there is no previous release"
fi

# --- 7. keep the newest 5 releases (never the current or previous one) -------------------------
mapfile -t old < <(find "$DTT_RELEASES" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r | tail -n +6)
for o in "${old[@]}"; do
  [[ $DTT_RELEASES/$o == "$prev" || $DTT_RELEASES/$o == "$dir" ]] && continue
  rm -rf -- "${DTT_RELEASES:?}/$o"
done
