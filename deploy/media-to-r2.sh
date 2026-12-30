#!/usr/bin/env bash
# Copy uploaded images between the media folder and the R2 media bucket (RUNBOOK step 19), from the
# current release:
#
#   sudo designtotap-media-to-r2 [--dry-run] [--back]
#
# On a server set up before this script existed:
#
#   sudo bash /srv/designtotap/current/deploy/media-to-r2.sh [--dry-run] [--back]
#
# Default: local disk -> R2. --back: R2 -> local disk (rollback). --dry-run: count only, write nothing.
# Safe to re-run. Prints counts and file names only, never a key.
set -euo pipefail

# shellcheck source=deploy/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"
require_root
[[ -L $DTT_CURRENT ]] || die "run a release first (designtotap-release main)"

# The env file reaches the process on fd 3 only, never on a command line.
run_app "*" "$DTT_ENV_FILE" "$DTT_CURRENT/web" node_modules/.bin/tsx scripts/media-to-r2.ts "$@"
