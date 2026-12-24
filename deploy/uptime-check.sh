#!/usr/bin/env bash
# Uptime check (plan section 5): every minute (designtotap-uptime.timer) open a known QR link through
# Nginx and TLS, exactly like a phone would. After 2 failures in a row, email ALERT_EMAIL once; the
# next alert can only come after the site has answered again.
#
# Runs as the designtotap user with the variables of /etc/designtotap/env (systemd EnvironmentFile).
# Requests carry the user agent DesignToTapUptime, which the app never counts as a scan.
set -euo pipefail

# shellcheck source=deploy/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"

if [[ ! -e $DTT_CURRENT ]]; then
  log "no release yet, nothing to check"
  exit 0
fi

state_dir=${STATE_DIRECTORY:-/var/lib/designtotap-uptime}
state="$state_dir/state"
host=${APP_HOSTNAME:?APP_HOSTNAME is empty}

if [[ -n ${UPTIME_QR_ID:-} ]]; then
  [[ $UPTIME_QR_ID =~ ^[0-9A-Za-z-]{12,20}$ ]] || die "UPTIME_QR_ID is not a card id"
  path="/q/$UPTIME_QR_ID"
else
  path="/api/auth/ok"
fi

fails=0
alerted=0
down_since=""
if [[ -r $state ]]; then
  # The state file is written only by this script: three plain fields.
  read -r fails alerted down_since <"$state" || true
  [[ $fails =~ ^[0-9]+$ ]] || fails=0
  [[ $alerted =~ ^[01]$ ]] || alerted=0
fi

mapfile -t tls < <(self_https_opts "$host")
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -A "DesignToTapUptime/1.0" \
  "${tls[@]}" "https://$host$path" || true)
code=${code:-000}

if [[ $code =~ ^[23][0-9][0-9]$ ]]; then
  if ((fails > 0)); then log "site answers again (HTTP $code) after $fails failed check(s)"; fi
  printf '0 0 -\n' >"$state"
  exit 0
fi

fails=$((fails + 1))
if [[ -z $down_since || $down_since == "-" ]]; then down_since=$(date -u +%Y-%m-%dT%H:%M:%SZ); fi
log "check failed (HTTP $code), $fails in a row"

if ((fails >= 2 && alerted == 0)); then
  subject="Designtotap is down ($host)"
  text="The uptime check on this server failed $fails times in a row (last answer: HTTP $code).
First failure: $down_since UTC. Checked: https://$host$path

What to do: sudo systemctl status designtotap-web designtotap-worker nginx postgresql
Logs: sudo journalctl -u designtotap-web -n 100
The runbook (deploy/RUNBOOK.md, section Incidents) has the next steps.
You get one email per outage; the next one comes only after the site has answered again."
  if IDEMPOTENCY_KEY="uptime-$host-$down_since" send_alert "$subject" "$text"; then alerted=1; fi
fi

printf '%s %s %s\n' "$fails" "$alerted" "$down_since" >"$state"
exit 1
