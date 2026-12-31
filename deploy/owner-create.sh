#!/usr/bin/env bash
# Create a superadmin for the owner console (plan section 6, D22), from the current release:
#
#   sudo designtotap-owner-create --email owner@example.com --name "Owner name"
#
# Asks for the password twice (hidden), then prints "Superadmin created: <email> (<id>)" and where to
# sign in. Sign-in is email + password (no authenticator); nothing secret is printed.
# `--non-interactive` reads OWNER_PASSWORD from the environment (container check only).
set -euo pipefail

# shellcheck source=deploy/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"
require_root
[[ -L $DTT_CURRENT ]] || die "run a release first (designtotap-release main)"

# The env file and, for --non-interactive, OWNER_PASSWORD reach the process on fd 3 only.
run_app "*" <(cat "$DTT_ENV_FILE"; if [[ -n ${OWNER_PASSWORD:-} ]]; then printf 'OWNER_PASSWORD=%s\n' "$OWNER_PASSWORD"; fi) \
  "$DTT_CURRENT/web" node_modules/.bin/tsx scripts/owner-create.ts "$@"
