#!/usr/bin/env bash
# Switch back to an earlier release (D29): no build, no migration, just the symlink and a restart.
#
#   sudo designtotap-rollback              # the newest working release older than the current one
#   sudo designtotap-rollback <release>    # a release directory name from `ls /srv/designtotap/releases`
#
# The database is not rolled back: migrations are written to be backward compatible with the
# previous release. If a migration ever is not, restore a backup instead (RUNBOOK.md, Incidents).
set -euo pipefail

# shellcheck source=deploy/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"
require_root

exec 9>/run/designtotap-release.lock
flock -n 9 || die "another release or rollback is running"

[[ -L $DTT_CURRENT ]] || die "there is no current release"
current=$(basename "$(readlink -f "$DTT_CURRENT")")

target=${1:-}
if [[ -n $target ]]; then
  [[ $target =~ ^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{7,40}$ ]] || die "not a release name: $target"
  [[ -d $DTT_RELEASES/$target ]] || die "no such release: $target"
else
  while IFS= read -r r; do
    if [[ $r < $current && ! -e $DTT_RELEASES/$r/.failed && -d $DTT_RELEASES/$r/web/.next ]]; then
      target=$r
      break
    fi
  done < <(find "$DTT_RELEASES" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r)
  [[ -n $target ]] || die "no earlier working release to go back to"
fi
[[ $target != "$current" ]] || die "$target is already the current release"
[[ -d $DTT_RELEASES/$target/web/.next ]] || die "$target was never built"

log "rolling back from $current to $target"
ln -sfn "$DTT_RELEASES/$target" "$DTT_HOME/.current.new"
mv -Tf "$DTT_HOME/.current.new" "$DTT_CURRENT"
systemctl restart "${DTT_UNITS[@]}"
printf '%s %s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "rollback" "$target" "from:$current" >>"$DTT_HOME/releases.log"

wait_healthy 120 || die "$target does not answer after the rollback; check: journalctl -u designtotap-web -n 100"
log "rollback done: $target is live"
