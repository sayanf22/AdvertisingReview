#!/usr/bin/env bash
# Auto-deploy from GitHub (pull-based). designtotap-autodeploy.timer runs this as root every minute:
#
# 1. read the newest commit of BRANCH with `git ls-remote` (as the designtotap user, no credentials);
# 2. nothing to do when it is the running release (/srv/designtotap/current/REVISION);
# 3. with REQUIRE_CI=1, wait until GitHub Actions reports the "ci" check (.github/workflows/ci.yml) as
#    successful for exactly that commit; a failed check is never deployed;
# 4. run designtotap-release <sha> (the exact commit, not the branch name), which backs up, migrates,
#    health-checks and rolls back on its own;
# 5. email ALERT_EMAIL when CI failed or a release failed. Each commit is tried once: a failed commit is
#    retried only after a new push (or by hand: sudo designtotap-release main).
#
# Why pull and not push: GitHub never holds an SSH key or any way into this server. The trust boundary
# is push access to the repository (keep 2FA on the GitHub account and protect the main branch).
# Settings: /etc/designtotap/autodeploy.conf (AUTODEPLOY=1 to switch it on). Status for anyone on the
# server: /var/lib/designtotap-autodeploy/status. Release output: /var/log/designtotap-release.log.
set -euo pipefail

# shellcheck source=deploy/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"
require_root

conf=$DTT_ETC/autodeploy.conf
state_dir=${STATE_DIRECTORY:-/var/lib/designtotap-autodeploy}
release_log=/var/log/designtotap-release.log
mkdir -p "$state_dir"

[[ -r $conf ]] || exit 0
load_env "$conf" AUTODEPLOY REPO_SLUG BRANCH REQUIRE_CI ALLOW_MISSING_LEGAL CI_WAIT_MINUTES CI_FALLBACK
[[ ${AUTODEPLOY:-0} == 1 ]] || exit 0
slug=${REPO_SLUG:?REPO_SLUG is empty in $conf}
branch=${BRANCH:-main}
[[ $slug =~ ^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$ ]] || die "REPO_SLUG is not owner/name: $slug"
[[ $branch =~ ^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$ ]] || die "BRANCH is not a branch name: $branch"
ci_wait=${CI_WAIT_MINUTES:-15}
[[ $ci_wait =~ ^[0-9]{1,4}$ ]] || ci_wait=15
# CI_FALLBACK=server: when GitHub never runs or finishes CI within CI_WAIT_MINUTES (queued runners, Actions
# outage), release anyway with the same lint and unit tests run on this server first (RUN_CHECKS=1).
# CI_FALLBACK=none: wait for CI forever. A CI run that FAILED is never deployed either way.
fallback=${CI_FALLBACK:-server}
run_checks=0

status() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >"$state_dir/status"; }

alert() {
  (
    load_env "$DTT_ENV_FILE" RESEND_API_KEY EMAIL_FROM ALERT_EMAIL
    IDEMPOTENCY_KEY="autodeploy-$2" send_alert "$1" "$3" || true
  )
}

# --- 1. newest commit on GitHub --------------------------------------------------------------------
sha=$(run_app - - "$DTT_HOME" timeout 30 git ls-remote --heads "https://github.com/$slug.git" "refs/heads/$branch" |
  awk 'NR == 1 { print $1 }') || true
if [[ ! ${sha:-} =~ ^[0-9a-f]{40}$ ]]; then
  status "github unreachable or branch $branch missing; will retry"
  exit 0
fi

# --- 2. already running? ---------------------------------------------------------------------------
current=$(cat "$DTT_CURRENT/REVISION" 2>/dev/null || true)
if [[ $sha == "$current" ]]; then
  status "up to date ${sha:0:12}"
  exit 0
fi

# A commit is tried once. State file: "<sha> <result> <first seen epoch>".
last_sha="" last_result="" first_seen=""
if [[ -r $state_dir/last ]]; then read -r last_sha last_result first_seen <"$state_dir/last" || true; fi
if [[ $last_sha == "$sha" && $last_result =~ ^(failed|ci-failed|ci-missing)$ ]]; then
  status "${sha:0:12} not deployed ($last_result); waiting for a new push"
  exit 0
fi
if [[ $last_sha != "$sha" || ! $first_seen =~ ^[0-9]+$ ]]; then
  first_seen=$(date +%s)
  printf '%s %s %s\n' "$sha" "seen" "$first_seen" >"$state_dir/last"
fi
remember() { printf '%s %s %s\n' "$sha" "$1" "$first_seen" >"$state_dir/last"; }

# --- 3. CI gate ------------------------------------------------------------------------------------
if [[ ${REQUIRE_CI:-1} == 1 ]]; then
  api="https://api.github.com/repos/$slug/commits/$sha/check-runs?check_name=ci&filter=latest"
  ci=$(run_app - - "$DTT_HOME" curl -fsS --max-time 20 \
    -H "Accept: application/vnd.github+json" -H "X-GitHub-Api-Version: 2022-11-28" "$api" |
    node -e '
      let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
        // Only the "ci" check that GitHub Actions itself reports (another app could post a check named "ci").
        const runs = (JSON.parse(s).check_runs ?? []).filter((r) => r.name === "ci" && r.app?.slug === "github-actions");
        if (runs.length === 0) return console.log("none");
        if (runs.some((r) => r.status !== "completed")) return console.log("pending");
        console.log(runs.every((r) => r.conclusion === "success") ? "success" : "failure");
      });
    ') || ci=error
  case $ci in
    success) ;;
    failure)
      remember ci-failed
      status "${sha:0:12} not deployed: CI failed"
      alert "Designtotap: CI failed, ${sha:0:12} not deployed" "ci-$sha" \
        "GitHub Actions reported the ci check as failed for commit $sha on $branch, so it was not deployed. The site keeps running the previous release. Details: https://github.com/$slug/commit/$sha"
      exit 0
      ;;
    *)
      if (($(date +%s) - first_seen <= ci_wait * 60)); then
        status "${sha:0:12} waiting for CI ($ci)"
        exit 0
      fi
      if [[ $fallback != server ]]; then
        remember ci-missing
        status "${sha:0:12} not deployed: no CI result after $ci_wait minutes"
        alert "Designtotap: no CI result for ${sha:0:12}" "cimissing-$sha" \
          "No successful ci check appeared for commit $sha within $ci_wait minutes, so it was not deployed. Check https://github.com/$slug/actions"
        exit 0
      fi
      run_checks=1
      log "no CI result for ${sha:0:12} after $ci_wait minutes ($ci): releasing with lint and unit tests on this server"
      ;;
  esac
fi

# --- 4. release ------------------------------------------------------------------------------------
# A manual release or rollback holds the lock: try again next minute.
if ! flock -n /run/designtotap-release.lock true; then
  status "${sha:0:12} waiting: another release is running"
  exit 0
fi
status "${sha:0:12} releasing"
remember releasing
log "auto-deploy ${sha:0:12} from $branch$( ((run_checks)) && echo " (no CI result: checks on the server)")" | tee "$release_log"
if ALLOW_MISSING_LEGAL=${ALLOW_MISSING_LEGAL:-0} RUN_CHECKS=$run_checks "$DTT_LIB/release.sh" "$sha" >>"$release_log" 2>&1 </dev/null; then
  remember deployed
  status "deployed ${sha:0:12}$( ((run_checks)) && echo " (server checks, no CI)")"
  log "auto-deploy ${sha:0:12} is live"
  if ((run_checks)); then
    alert "Designtotap: ${sha:0:12} deployed without GitHub CI" "nocideploy-$sha" \
      "GitHub Actions did not report a result for commit $sha within $ci_wait minutes. It was released after lint, unit tests and the production build passed on the server. Check why CI is not running: https://github.com/$slug/actions"
  fi
else
  remember failed
  status "${sha:0:12} release failed; previous release kept"
  alert "Designtotap: release ${sha:0:12} failed" "release-$sha" \
    "The automatic release of commit $sha failed and the previous release is still running (it rolls back on its own). Last lines of $release_log:

$(tail -n 25 "$release_log")"
  exit 1
fi
