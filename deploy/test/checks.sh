#!/usr/bin/env bash
# Assertions of the container check (plan item F2). Runs inside the test container as root, one step
# per call: `checks.sh <step> [args]`. Prints PASS/FAIL/INFO lines; exits non-zero on any FAIL.
# Never prints a secret: secret values are only compared, never shown.
# `cond && pass ... || fail ...` is used on purpose: pass and fail always return 0.
# shellcheck disable=SC2015
set -euo pipefail

# shellcheck source=deploy/lib.sh
. "$(dirname "$(readlink -f "$0")")/../lib.sh"

# A dotted name: Java TLS clients (ZAP) send no SNI for "localhost", and Nginx refuses TLS without a known name.
HOST=designtotap.test
STUB_OUT=/var/lib/resend-stub/emails.jsonl
UNKNOWN_ID=ABCDEFGHJKMN
failures=0

pass() { printf 'PASS: %s\n' "$*"; }
fail() {
  printf 'FAIL: %s\n' "$*"
  failures=$((failures + 1))
}
info() { printf 'INFO: %s\n' "$*"; }
done_step() { exit $((failures > 0)); }
# mails SUBJECT_PREFIX: how many emails the Resend stub took with that subject (other alerts, such as the
# disk alert when the host's disk is nearly full, are not counted).
mails() { grep -cF "\"subject\":\"$1" "$STUB_OUT" || true; }
# run_uptime: one run of the uptime check. reset-failed clears systemd's start rate limit (5 starts in
# 10 s), which kill-restart uses up.
run_uptime() {
  systemctl reset-failed designtotap-uptime.service 2>/dev/null || true
  systemctl start designtotap-uptime.service || fail "uptime check run failed ($(systemctl show -p Result --value designtotap-uptime.service))"
}

https() { # https PATH [curl args...]: GET through Nginx with the self-signed certificate trusted
  local path=$1
  shift
  curl -s --max-time 15 --resolve "$HOST:443:127.0.0.1" --cacert "$DTT_TLS_DIR/fullchain.pem" "$@" "https://$HOST$path"
}

# set_env KEY VALUE: replace (or add) one line of /etc/designtotap/env.
set_env() {
  local file=$DTT_ENV_FILE tmp
  tmp=$(mktemp "$DTT_ETC/.env.XXXXXX")
  awk -v k="$1" -v v="$2" 'BEGIN { done = 0 } index($0, k "=") == 1 { print k "=" v; done = 1; next } { print } END { if (!done) print k "=" v }' "$file" >"$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$file"
}

step=${1:-}
shift || true
case $step in

admin-user)
  # A sudo user with an SSH key, as the runbook asks for before setup (the key is a dummy public key).
  id deploy >/dev/null 2>&1 || useradd -m -s /bin/bash -G sudo deploy
  install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
  printf '%s\n' 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDesignToTapContainerCheckDummyKeyOnly00000 container-check' >/home/deploy/.ssh/authorized_keys
  chown deploy:deploy /home/deploy/.ssh/authorized_keys
  chmod 600 /home/deploy/.ssh/authorized_keys
  chmod 644 /opt/designtotap-deploy/test/out/repo.bundle
  pass "admin user deploy with an authorized key"
  done_step
  ;;

sshd)
  conf=$(sshd -T 2>/dev/null || true)
  grep -qx 'permitrootlogin no' <<<"$conf" && pass "sshd: root login off" || fail "sshd: root login not off"
  grep -qx 'passwordauthentication no' <<<"$conf" && pass "sshd: password login off" || fail "sshd: password login not off"
  systemctl is-active --quiet fail2ban && pass "fail2ban active" || fail "fail2ban not active"
  fail2ban-client status sshd >/dev/null 2>&1 && pass "fail2ban sshd jail loaded" || fail "fail2ban sshd jail missing"
  [[ -s /etc/apt/apt.conf.d/20auto-upgrades ]] && pass "unattended upgrades configured" || fail "unattended upgrades missing"
  status=$(ufw status 2>&1 | head -n 1 || true)
  info "ufw: $status"
  done_step
  ;;

prepare-env)
  # Values a real server gets from Resend, Cloudflare and the owner. These are NOT Cloudflare's test
  # keys (production config refuses those); Turnstile is never solved in this check.
  set_env TURNSTILE_SECRET 0x4AAAAAAAContainerCheckOnlySecret
  set_env NEXT_PUBLIC_TURNSTILE_SITE_KEY 0x4AAAAAAAContainerCheckOnlySite
  set_env RESEND_API_KEY re_container_check_only
  set_env RESEND_WEBHOOK_SECRET whsec_Y29udGFpbmVyLWNoZWNrLW9ubHktd2ViaG9vay1rZXk=
  set_env ALERT_EMAIL owner@example.test
  set_env UPTIME_QR_ID "$UNKNOWN_ID"
  set_env RESEND_API_URL http://127.0.0.1:3299/emails
  pass "test values written to $DTT_ENV_FILE (mode $(stat -c %a "$DTT_ENV_FILE"))"
  done_step
  ;;

stub-start)
  install -d -m 755 /var/lib/resend-stub
  : >"$STUB_OUT"
  systemctl stop dtt-resend-stub.service 2>/dev/null || true
  systemctl reset-failed dtt-resend-stub.service 2>/dev/null || true
  systemd-run --quiet --unit dtt-resend-stub --property=Restart=always \
    --setenv=OUT_FILE="$STUB_OUT" /usr/bin/node /opt/designtotap-deploy/test/resend-stub.mjs
  for _ in $(seq 1 20); do
    if curl -s -o /dev/null http://127.0.0.1:3299/; then break; fi
    sleep 0.5
  done
  curl -s -o /dev/null http://127.0.0.1:3299/ && pass "Resend stub listening on 127.0.0.1:3299" || fail "Resend stub did not start"
  done_step
  ;;

units)
  for u in designtotap-web designtotap-worker nginx postgresql designtotap-backup.timer designtotap-restore-test.timer designtotap-uptime.timer; do
    if systemctl is-active --quiet "$u"; then pass "$u active"; else fail "$u not active ($(systemctl is-active "$u" || true))"; fi
  done
  for u in designtotap-web designtotap-worker; do
    user=$(systemctl show -p User --value "$u")
    [[ $user == designtotap ]] && pass "$u runs as $user" || fail "$u runs as '$user'"
    pid=$(systemctl show -p MainPID --value "$u")
    [[ $(ps -o user= -p "$pid" | tr -d ' ') == designtotap ]] && pass "$u process (pid $pid) is not root" || fail "$u process user"
  done
  done_step
  ;;

listen)
  sockets=$(ss -Hltnp)
  next=$(grep -E ':3000 ' <<<"$sockets" || true)
  pg=$(grep -E ':5432 ' <<<"$sockets" || true)
  [[ -n $next ]] && ! grep -vqE '127\.0\.0\.1:3000 ' <<<"$next" && pass "Next.js listens on 127.0.0.1:3000 only" || fail "Next.js listener: $next"
  [[ -n $pg ]] && ! grep -vqE '(127\.0\.0\.1|\[::1\]):5432 ' <<<"$pg" && pass "PostgreSQL listens on localhost only" || fail "PostgreSQL listener: $pg"
  grep -qE '0\.0\.0\.0:443 ' <<<"$sockets" && pass "Nginx listens on 443" || fail "Nginx is not on 443"
  # deploy/postgres/designtotap-tuning.conf is in effect.
  for kv in shared_buffers=1GB jit=off max_connections=50 random_page_cost=1.1 max_parallel_workers_per_gather=0; do
    v=$(runuser -u postgres -- psql -XAtq -c "show ${kv%%=*}" 2>/dev/null || true)
    [[ $v == "${kv#*=}" ]] && pass "PostgreSQL ${kv%%=*} = $v" || fail "PostgreSQL ${kv%%=*} is '$v', expected ${kv#*=}"
  done
  for f in "$DTT_ENV_FILE" "$DTT_MIGRATE_ENV_FILE" "$DTT_BACKUP_KEY"; do
    mode=$(stat -c '%a %U' "$f")
    [[ $mode == "600 root" ]] && pass "$f is $mode" || fail "$f is $mode"
  done
  done_step
  ;;

https)
  headers=$(https / -o /dev/null -D - -A "Mozilla/5.0 (container check)" | tr -d '\r')
  status=$(head -n1 <<<"$headers" | awk '{print $2}')
  [[ $status == 200 ]] && pass "https://$HOST/ answers 200" || fail "https://$HOST/ answers $status"
  grep -qi '^strict-transport-security: max-age=63072000' <<<"$headers" && pass "HSTS header present" || fail "HSTS header missing"
  csp=$(grep -i '^content-security-policy:' <<<"$headers" || true)
  [[ $csp == *"'nonce-"* && $csp == *"frame-ancestors 'none'"* && $csp == *"upgrade-insecure-requests"* ]] && pass "CSP with nonce, frame-ancestors 'none', upgrade-insecure-requests" || fail "CSP missing or incomplete"
  [[ $csp != *"unsafe-eval"* ]] && pass "CSP has no 'unsafe-eval'" || fail "CSP allows unsafe-eval"
  [[ $csp == *"base-uri 'none'"* ]] && pass "CSP has base-uri 'none'" || fail "CSP without base-uri 'none'"
  api_csp=$(https /api/auth/ok -o /dev/null -D - | tr -d '\r' | grep -i '^content-security-policy:' || true)
  [[ $api_csp == *"default-src 'none'"* && $api_csp == *"frame-ancestors 'none'"* ]] && pass "API answers carry CSP default-src 'none'" || fail "API CSP: $api_csp"
  code=$(https '/_next/image?url=%2Ffavicon.ico&w=64&q=75' -o /dev/null -w '%{http_code}')
  [[ $code == 404 ]] && pass "image optimizer off (/_next/image answers 404)" || fail "/_next/image answered $code"
  grep -qi '^server: nginx$' <<<"$headers" && pass "Server header without version" || fail "Server header shows a version"
  grep -qi '^x-powered-by' <<<"$headers" && fail "X-Powered-By present" || pass "no X-Powered-By"
  code=$(curl -s -o /dev/null -w '%{http_code}' --resolve "$HOST:80:127.0.0.1" "http://$HOST/login")
  loc=$(curl -s -o /dev/null -w '%{redirect_url}' --resolve "$HOST:80:127.0.0.1" "http://$HOST/login")
  [[ $code == 301 && $loc == "https://$HOST/login" ]] && pass "http:// redirects 301 to https://" || fail "http redirect: $code $loc"
  # www: one 301 to the main name, path and query kept (the container's self-signed certificate has no www, so -k).
  out=$(curl -s -k -o /dev/null -w '%{http_code} %{redirect_url}' --resolve "www.$HOST:443:127.0.0.1" "https://www.$HOST/pricing?a=1")
  [[ $out == "301 https://$HOST/pricing?a=1" ]] && pass "https://www. redirects 301 to https://$HOST" || fail "www https redirect: $out"
  www_hsts=$(curl -s -k -o /dev/null -D - --resolve "www.$HOST:443:127.0.0.1" "https://www.$HOST/" | tr -d '\r' | grep -i '^strict-transport-security:' || true)
  [[ -n $www_hsts ]] && pass "www redirect carries HSTS" || fail "www redirect without HSTS"
  out=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' --resolve "www.$HOST:80:127.0.0.1" "http://www.$HOST/pricing?a=1")
  [[ $out == "301 https://$HOST/pricing?a=1" ]] && pass "http://www. redirects 301 straight to https://$HOST" || fail "www http redirect: $out"
  # The client side allows old protocols (SECLEVEL=0), so a refusal can only come from the server.
  if openssl s_client -connect 127.0.0.1:443 -servername "$HOST" -tls1_1 -cipher 'DEFAULT@SECLEVEL=0' </dev/null >/dev/null 2>&1; then
    fail "TLS 1.1 accepted"
  else
    pass "TLS 1.1 refused by the server"
  fi
  if openssl s_client -connect 127.0.0.1:443 -servername "$HOST" -tls1_2 </dev/null >/dev/null 2>&1; then pass "TLS 1.2 accepted"; else fail "TLS 1.2 refused"; fi
  if openssl s_client -connect 127.0.0.1:443 -servername "$HOST" -tls1_3 </dev/null >/dev/null 2>&1; then pass "TLS 1.3 accepted"; else fail "TLS 1.3 refused"; fi
  h2=$(https / -o /dev/null -w '%{http_version}' --http2)
  [[ $h2 == 2 ]] && pass "HTTP/2 negotiated" || fail "HTTP/2 not negotiated ($h2)"
  other=$(curl -s -o /dev/null -w '%{http_code}' --resolve "other.example:443:127.0.0.1" -k "https://other.example/" || true)
  [[ $other == 000 ]] && pass "TLS handshake refused for an unknown host name" || fail "unknown host name got $other"
  # A browser offers gzip and brotli; Next.js does not compress (compress: false), so Nginx answers brotli.
  br=$(https / -o /dev/null -D - -H 'Accept-Encoding: gzip, deflate, br' -A "Mozilla/5.0" | tr -d '\r' | grep -i '^content-encoding:' || true)
  [[ $br == *br* ]] && pass "brotli for / ($br)" || fail "brotli not used for / ($br)"
  js=$(https / -A "Mozilla/5.0" | grep -oE '/_next/static/[^"]+\.js' | head -n 1 || true)
  if [[ -n $js ]]; then
    br=$(https "$js" -o /dev/null -D - -H 'Accept-Encoding: gzip, deflate, br' -A "Mozilla/5.0" | tr -d '\r' | grep -i '^content-encoding:' || true)
    [[ $br == *br* ]] && pass "brotli for $js ($br)" || fail "brotli not used for $js ($br)"
    # Sizes for the evidence: the largest script the home page loads.
    big=0 big_js=
    while read -r s; do
      n=$(https "$s" -o /dev/null -w '%{size_download}' -H 'Accept-Encoding: identity' -A "Mozilla/5.0")
      if ((n > big)); then big=$n big_js=$s; fi
    done < <(https / -A "Mozilla/5.0" | grep -oE '/_next/static/[^"]+\.js' | sort -u)
    sent=$(https "$big_js" -o /dev/null -w '%{size_download}' -H 'Accept-Encoding: br' -A "Mozilla/5.0")
    info "largest script $big_js: $big bytes, $sent bytes as brotli"
  else
    fail "no /_next/static/ script in the home page"
  fi
  raw=$(https / -o /dev/null -w '%{size_download}' -H 'Accept-Encoding: identity' -A "Mozilla/5.0")
  sent=$(https / -o /dev/null -w '%{size_download}' -H 'Accept-Encoding: br' -A "Mozilla/5.0")
  info "home page: $raw bytes, $sent bytes as brotli"
  done_step
  ;;

scan)
  out=$(https "/q/$UNKNOWN_ID" -o /dev/null -w '%{http_code} %{redirect_url}' -A "Mozilla/5.0 (container check)")
  [[ $out == "302 https://$HOST/setup/$UNKNOWN_ID" ]] && pass "/q/<unknown> answers 302 to /setup/<id>" || fail "/q/<unknown> answered: $out"
  headers=$(https "/q/$UNKNOWN_ID" -o /dev/null -D - -H 'X-Forwarded-Host: evil.example' -H 'X-Forwarded-For: 6.6.6.6' | tr -d '\r')
  grep -qi "^location: https://$HOST/setup/" <<<"$headers" && pass "redirect target ignores X-Forwarded-Host" || fail "redirect target changed by a header"
  grep -qi '^cache-control: no-store' <<<"$headers" && pass "/q answers no-store" || fail "/q is cacheable"
  done_step
  ;;

nginx-limit)
  # From 127.0.0.2 so the uptime check (127.0.0.1) keeps its own counters. 200 scans in a burst:
  # Nginx allows 120 a minute per IP (burst 30) and answers its own 429 body for the rest.
  ok=0
  limited=0
  for _ in $(seq 1 200); do
    code=$(https "/q/$UNKNOWN_ID" -o /dev/null -w '%{http_code}' --interface 127.0.0.2 -A "Mozilla/5.0")
    case $code in 302) ok=$((ok + 1)) ;; 429) limited=$((limited + 1)) ;; esac
  done
  body=$(https "/q/$UNKNOWN_ID" --interface 127.0.0.2 -A "Mozilla/5.0" -D /tmp/limit-headers)
  info "200 rapid scans from one IP: $ok answered 302, $limited answered 429"
  ((limited > 100 && ok >= 30 && ok < 100)) && pass "Nginx scan limit returns 429 once exceeded" || fail "Nginx scan limit: $ok ok, $limited limited"
  [[ $body == "Too many requests. Please wait a minute and try again." ]] && pass "429 body comes from Nginx" || fail "429 body: $body"
  grep -qi '^retry-after: 60' /tmp/limit-headers && pass "429 carries Retry-After" || fail "429 without Retry-After"
  code=$(https "/q/$UNKNOWN_ID" -o /dev/null -w '%{http_code}' --interface 127.0.0.3 -A "Mozilla/5.0")
  [[ $code == 302 ]] && pass "another IP is not affected" || fail "another IP got $code"
  done_step
  ;;

kill-restart)
  # The uptime timer is paused so only the runs below count. After SIGKILL systemd restarts the web
  # unit after RestartSec=5; the two checks in between both fail, which sends exactly one alert.
  systemctl stop designtotap-uptime.timer
  rm -f /var/lib/designtotap-uptime/state
  before=$(mails "Desintotap is down")
  restarts_before=$(systemctl show -p NRestarts --value designtotap-web)
  systemctl kill --signal=SIGKILL designtotap-web
  sleep 1
  systemctl start designtotap-uptime.service 2>/dev/null || true
  systemctl start designtotap-uptime.service 2>/dev/null || true
  systemctl start designtotap-uptime.service 2>/dev/null || true
  if wait_healthy 120; then pass "designtotap-web restarted by systemd after SIGKILL"; else fail "designtotap-web did not come back"; fi
  restarts_after=$(systemctl show -p NRestarts --value designtotap-web)
  ((restarts_after > restarts_before)) && pass "NRestarts went from $restarts_before to $restarts_after" || fail "NRestarts unchanged ($restarts_after)"
  systemctl start designtotap-uptime.service && pass "uptime check passes again" || fail "uptime check still failing"
  systemctl start designtotap-uptime.service 2>/dev/null || true
  after=$(mails "Desintotap is down")
  sent=$((after - before))
  [[ $sent == 1 ]] && pass "exactly one uptime alert sent (3 failed checks, then recovery)" || fail "$sent uptime alerts sent"
  last=$(grep -F '"subject":"Desintotap is down' "$STUB_OUT" | tail -n 1)
  [[ $last == *'"subject":"Desintotap is down (designtotap.test)"'* && $last == *'"auth":"present"'* && $last == *'owner@example.test'* ]] && pass "alert went to ALERT_EMAIL with the API key" || fail "alert content: $last"
  [[ $(cat /var/lib/designtotap-uptime/state) == "0 0 -" ]] && pass "uptime state reset after recovery" || fail "uptime state not reset"
  systemctl start designtotap-uptime.timer
  done_step
  ;;

patched)
  # Runtime versions with the December 2026 fixes, TLS 0-RTT off, and npm's supply-chain settings
  # (web/.npmrc) as the server's npm reads them in the current release.
  node_v=$(node -p 'process.versions.node')
  dpkg --compare-versions "$node_v" ge "$DTT_MIN_NODE" && pass "Node.js $node_v (at least $DTT_MIN_NODE)" || fail "Node.js $node_v is older than $DTT_MIN_NODE"
  # shellcheck disable=SC2016 # ${Version} is a dpkg-query field, not a shell variable
  nginx_v=$(dpkg-query -W -f='${Version}' nginx)
  dpkg --compare-versions "$nginx_v" ge "$DTT_MIN_NGINX_DEB" && pass "nginx package $nginx_v (at least $DTT_MIN_NGINX_DEB)" || fail "nginx package $nginx_v is older than $DTT_MIN_NGINX_DEB"
  conf=$(nginx -T 2>/dev/null || true)
  grep -qE '^[[:space:]]*ssl_early_data[[:space:]]+on' <<<"$conf" && fail "ssl_early_data on in the active Nginx config" || pass "ssl_early_data not on in the active Nginx config"
  grep -qE '^[[:space:]]*ssl_early_data[[:space:]]+off;' <<<"$conf" && pass "ssl_early_data off written in the site config" || fail "ssl_early_data off missing"
  pid=$(cat /run/nginx.pid)
  [[ $(readlink "/proc/$pid/exe") != *"(deleted)"* ]] && pass "running Nginx uses the installed binary" || fail "Nginx runs a replaced binary (restart it)"
  scripts=$(run_app - - "$DTT_CURRENT/web" npm config get ignore-scripts)
  age=$(run_app - - "$DTT_CURRENT/web" npm config get min-release-age)
  info "npm $(npm -v): ignore-scripts=$scripts, min-release-age=$age"
  [[ $scripts == true ]] && pass "npm in the release runs no dependency install scripts" || fail "ignore-scripts is $scripts"
  [[ $age == 7 ]] && pass "npm in the release only picks versions at least 7 days old" || fail "min-release-age is $age"
  done_step
  ;;

cert-expiry)
  # The container's certificate is self-signed for 30 days. With CERT_WARN_DAYS=40 it counts as about to
  # expire: one email over two checks. With the default (14 days) nothing is sent and the marker goes.
  systemctl stop designtotap-uptime.timer
  marker=/var/lib/designtotap-uptime/cert
  rm -f "$marker"
  before=$(mails "TLS certificate for")
  systemctl set-environment CERT_WARN_DAYS=40
  run_uptime
  run_uptime
  systemctl unset-environment CERT_WARN_DAYS
  after=$(mails "TLS certificate for")
  sent=$((after - before))
  [[ $sent == 1 ]] && pass "one certificate expiry email over 2 checks (under 40 days left)" || fail "$sent certificate expiry emails"
  last=$(grep -F '"subject":"TLS certificate for' "$STUB_OUT" | tail -n 1)
  [[ $last == *'"subject":"TLS certificate for designtotap.test expires in '* && $last == *'owner@example.test'* ]] && pass "expiry email went to ALERT_EMAIL" || fail "expiry email: $last"
  [[ -s $marker ]] && pass "the alert is remembered for this certificate" || fail "no certificate marker"
  run_uptime
  [[ ! -e $marker ]] && pass "marker cleared with the default 14 days" || fail "marker kept with the default 14 days"
  [[ $(mails "TLS certificate for") == "$after" ]] && pass "no expiry email with the default 14 days" || fail "expiry email sent with the default 14 days"
  systemctl start designtotap-uptime.timer
  done_step
  ;;

disk-alert)
  # A 10 MB tmpfs stands in for / (DISK_ALERT_PATH): filled to 81% the uptime check emails once over two
  # runs, at 91% once more, and the level is forgotten once the disk is empty again.
  disk=/mnt/dtt-disk
  disk_state=/var/lib/designtotap-uptime/disk
  systemctl stop designtotap-uptime.timer
  install -d -m 755 "$disk"
  mountpoint -q "$disk" || mount -t tmpfs -o size=10000k,mode=0755 tmpfs "$disk"
  fill() { rm -f "$disk/fill" && dd if=/dev/zero of="$disk/fill" bs=1k count="$1" status=none; }
  fill 8100
  info "test disk: $(df -P "$disk" | awk 'NR == 2 { print $5 }') used"
  rm -f "$disk_state"
  systemctl set-environment DISK_ALERT_PATH="$disk"
  before=$(mails "Desintotap disk ")
  run_uptime
  run_uptime
  sent=$(($(mails "Desintotap disk ") - before))
  [[ $sent == 1 ]] && pass "one disk alert over 2 checks at 81%" || fail "$sent disk alerts at 81%"
  last=$(grep -F '"subject":"Desintotap disk ' "$STUB_OUT" | tail -n 1 || true)
  [[ $last == *'"subject":"Desintotap disk 81% full (designtotap.test)"'* && $last == *'owner@example.test'* && $last == *'"auth":"present"'* ]] &&
    pass "disk alert went to ALERT_EMAIL with the API key" || fail "disk alert content: $last"
  [[ $(cat "$disk_state" 2>/dev/null) == 80 ]] && pass "disk level 80 remembered" || fail "disk state: $(cat "$disk_state" 2>/dev/null)"
  fill 9100
  run_uptime
  run_uptime
  sent=$(($(mails "Desintotap disk ") - before))
  [[ $sent == 2 ]] && pass "one more disk alert at 91% (2 in total)" || fail "$sent disk alerts after 91%"
  [[ $(cat "$disk_state" 2>/dev/null) == 90 ]] && pass "disk level 90 remembered" || fail "disk state: $(cat "$disk_state" 2>/dev/null)"
  rm -f "$disk/fill"
  run_uptime
  [[ $(cat "$disk_state" 2>/dev/null) == 0 && $(($(mails "Desintotap disk ") - before)) == 2 ]] &&
    pass "disk level forgotten when the disk is empty again, no email" || fail "after emptying: state $(cat "$disk_state" 2>/dev/null)"
  systemctl unset-environment DISK_ALERT_PATH
  umount "$disk"
  rm -f "$disk_state"
  info "container /: $(df -P / | awk 'NR == 2 { print $5 }') used"
  systemctl start designtotap-uptime.timer
  done_step
  ;;

pruned)
  # The current release runs without devDependencies and without Next's build cache; web and worker
  # started from it, migrations ran from it and run again (idempotent).
  web=$DTT_CURRENT/web
  # Every devDependency the lockfile marks dev-only must be gone. npm keeps a devDependency that is also
  # a (optional) peer of a dependency (e.g. @playwright/test for next); those are listed, not failed.
  # shellcheck disable=SC2016 # node code, not shell
  dev=$(cd "$web" && node -e '
    const fs = require("fs");
    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
    const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8")).packages;
    for (const d of Object.keys(pkg.devDependencies ?? {})) {
      const e = lock["node_modules/" + d];
      const kind = !e || e.dev ? "dev" : "peer";
      console.log(kind, d, fs.existsSync("node_modules/" + d) ? "present" : "absent");
    }')
  removed=0 kept=()
  while read -r kind p state; do
    if [[ $kind == dev ]]; then
      if [[ $state == absent ]]; then removed=$((removed + 1)); else fail "devDependency $p still installed"; fi
    elif [[ $state == present ]]; then
      kept+=("$p")
    fi
  done <<<"$dev"
  ((removed > 0)) && pass "$removed dev-only devDependencies removed (npm prune --omit=dev)" || fail "no devDependency removed"
  info "kept because a dependency lists them as a peer: ${kept[*]:-none}"
  for p in next tsx pg-boss drizzle-orm sharp better-auth; do
    [[ -e $web/node_modules/$p/package.json ]] && pass "dependency $p installed" || fail "dependency $p missing"
  done
  [[ -d $web/.next/cache && -z $(find "$web/.next/cache" -mindepth 1 -print -quit) ]] && pass ".next/cache exists and is empty after the release" || fail ".next/cache: $(find "$web/.next/cache" -mindepth 1 -maxdepth 1 2>&1 | head -n 3 | tr '\n' ' ')"
  [[ -d $web/.next/server && -s $web/.next/BUILD_ID ]] && pass ".next build output kept" || fail ".next build output missing"
  info "release size: $(du -sh "$(readlink -f "$DTT_CURRENT")" | cut -f1), node_modules $(du -sh "$web/node_modules" | cut -f1), .next $(du -sh "$web/.next" | cut -f1)"
  for u in designtotap-web designtotap-worker; do
    n=$(systemctl show -p NRestarts --value "$u")
    systemctl is-active --quiet "$u" && [[ $n == 0 ]] && pass "$u runs from the pruned release (no restarts)" || fail "$u: $(systemctl is-active "$u" || true), $n restarts"
  done
  sleep 5
  grep -qiE 'cannot find (module|package)|ERR_MODULE_NOT_FOUND' < <(journalctl -u designtotap-worker --no-pager -o cat) &&
    fail "worker journal shows a missing module" || pass "worker journal shows no missing module"
  sql=$(find "$web/drizzle" -maxdepth 1 -name '*.sql' | wc -l)
  applied=$(runuser -u postgres -- psql -XAtq -d "$DTT_DB" -c 'select count(*) from drizzle.__drizzle_migrations')
  [[ $applied == "$sql" ]] && pass "all $sql migrations applied" || fail "$applied of $sql migrations applied"
  run_app MIGRATOR_DATABASE_URL "$DTT_MIGRATE_ENV_FILE" "$web" npm run --silent db:migrate >/tmp/migrate-again.log 2>&1 &&
    pass "npm run db:migrate runs again from the pruned release" || fail "db:migrate from the pruned release failed: $(tail -n 3 /tmp/migrate-again.log)"
  cache=$(du -sm "$DTT_HOME/.npm/_cacache" 2>/dev/null | cut -f1 || echo 0)
  info "npm cache: ${cache} MB"
  done_step
  ;;

releases-before)
  # Three older releases, as a long-running server has them; release-b must leave 3 in total.
  for n in 1 2 3; do
    install -d -m 750 -o "$DTT_USER" -g "$DTT_USER" "$DTT_RELEASES/2020010${n}T000000Z-00000000000$n/web"
  done
  pass "$(find "$DTT_RELEASES" -mindepth 1 -maxdepth 1 -type d | wc -l) releases before release-b"
  done_step
  ;;

releases-after)
  # releases-after <sha-a> <sha-b>: 3 releases left: release-b (current), release-a (previous) and the
  # newest older one; Next's cache of release-a is cleared.
  sha_a=$1 sha_b=$2
  mapfile -t rel < <(find "$DTT_RELEASES" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r)
  ((${#rel[@]} == DTT_KEEP_RELEASES)) && pass "${#rel[@]} releases kept: ${rel[*]}" || fail "${#rel[@]} releases kept: ${rel[*]}"
  [[ ${rel[0]:-} == *"-${sha_b:0:12}" ]] && pass "current release-b kept" || fail "release-b missing"
  [[ ${rel[1]:-} == *"-${sha_a:0:12}" ]] && pass "previous release-a kept" || fail "release-a missing"
  [[ ${rel[2]:-} == 20200103T000000Z-000000000003 ]] && pass "newest older release kept, the two oldest removed" || fail "third release: ${rel[2]:-none}"
  a=$DTT_RELEASES/${rel[1]:-x}/web
  [[ -d $a/.next/cache && -z $(find "$a/.next/cache" -mindepth 1 -print -quit) ]] && pass "Next's cache of the previous release cleared" || fail "previous release cache not cleared"
  [[ -d $a/.next/server && -e $a/node_modules/next/package.json ]] && pass "previous release still complete (rollback target)" || fail "previous release incomplete"
  done_step
  ;;

backup)
  rm -f "$DTT_BACKUPS"/designtotap-*.tar.age
  systemctl start designtotap-backup.service && pass "designtotap-backup.service succeeded" || fail "backup service failed"
  file=$(find "$DTT_BACKUPS" -maxdepth 1 -name 'designtotap-*.tar.age' | sort | tail -n 1)
  [[ -n $file ]] && pass "backup file $(basename "$file") ($(du -h "$file" | cut -f1))" || fail "no backup file"
  [[ $(head -c 21 "$file") == "age-encryption.org/v1" ]] && pass "backup is age-encrypted" || fail "backup is not an age file"
  [[ $(stat -c '%a %U' "$file") == "600 root" ]] && pass "backup file is 600 root" || fail "backup file mode $(stat -c '%a %U' "$file")"
  if tar -tf "$file" >/dev/null 2>&1; then fail "backup readable as a plain tar"; else pass "backup is not readable without the key"; fi
  # MEDIA_STORAGE=r2 (RUNBOOK step 20): without the read-only media remote the backup fails loudly; with
  # it, new images are copied to <off-server>/media. Local folders stand in for both rclone remotes (the
  # app is not restarted, so it keeps running with MEDIA_STORAGE=local).
  check=/var/lib/dtt-check
  rm -rf "$check"
  install -d -m 700 "$check/media-bucket" "$check/offsite"
  image="$(cat /proc/sys/kernel/random/uuid).webp"
  printf 'webp' >"$check/media-bucket/$image"
  set_env MEDIA_STORAGE r2
  set_env BACKUP_RCLONE_REMOTE "$check/offsite"
  set_env BACKUP_MEDIA_RCLONE_REMOTE ""
  since=$(date +%s)
  if systemctl start designtotap-backup.service 2>/dev/null; then fail "backup passed with MEDIA_STORAGE=r2 and no BACKUP_MEDIA_RCLONE_REMOTE"; else pass "backup fails with MEDIA_STORAGE=r2 and no BACKUP_MEDIA_RCLONE_REMOTE"; fi
  journalctl --sync 2>/dev/null || true
  journal=$(journalctl -u designtotap-backup --since "@$since" --no-pager -o cat)
  grep -q 'BACKUP_MEDIA_RCLONE_REMOTE is empty' <<<"$journal" &&
    pass "the failure names BACKUP_MEDIA_RCLONE_REMOTE" || fail "no BACKUP_MEDIA_RCLONE_REMOTE message in the journal"
  systemctl reset-failed designtotap-backup.service 2>/dev/null || true
  set_env BACKUP_MEDIA_RCLONE_REMOTE "$check/media-bucket"
  since=$(date +%s)
  systemctl start designtotap-backup.service && pass "backup with MEDIA_STORAGE=r2 succeeded" || fail "backup with MEDIA_STORAGE=r2 failed"
  [[ -s $check/offsite/media/$image ]] && pass "image copied to the off-server media folder" || fail "image not copied to the off-server media folder"
  journalctl --sync 2>/dev/null || true
  journal=$(journalctl -u designtotap-backup --since "@$since" --no-pager -o cat)
  grep -q 'image copy done' <<<"$journal" && pass "journal: image copy done" || fail "no 'image copy done' in the journal"
  set_env MEDIA_STORAGE local
  set_env BACKUP_RCLONE_REMOTE ""
  set_env BACKUP_MEDIA_RCLONE_REMOTE ""
  rm -rf "$check"
  done_step
  ;;
media-tool)
  # designtotap-media-to-r2 runs the copy tool of the current release as designtotap (run_app, env file
  # on fd 3). Without R2 values it stops with exit 2 and names the variables, never a value.
  out=$(/usr/local/sbin/designtotap-media-to-r2 --dry-run 2>&1) && rc=0 || rc=$?
  [[ $rc == 2 ]] && pass "designtotap-media-to-r2 --dry-run without R2 values exits 2" || fail "designtotap-media-to-r2 --dry-run exited $rc"
  grep -q 'Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET first' <<<"$out" &&
    pass "designtotap-media-to-r2 names the missing R2 variables" || fail "designtotap-media-to-r2 printed no R2 hint"
  out=$(/usr/local/sbin/designtotap-media-to-r2 --unknown-option 2>&1) && rc=0 || rc=$?
  [[ $rc == 2 ]] && grep -q '^usage: media-to-r2' <<<"$out" && pass "designtotap-media-to-r2 refuses an unknown option" || fail "unknown option: exit $rc"
  done_step
  ;;

restore)
  systemctl start designtotap-restore-test.service && pass "designtotap-restore-test.service succeeded" || fail "restore test failed"
  line=$(journalctl -u designtotap-restore-test --no-pager -o cat | grep 'restore test passed' | tail -n 1 || true)
  [[ -n $line ]] && pass "restore: ${line#* }" || fail "no 'restore test passed' in the journal"
  left=$(runuser -u postgres -- psql -XAtq -c "select count(*) from pg_database where datname like 'dtt_restore_test_%'")
  [[ $left == 0 ]] && pass "scratch database dropped" || fail "$left scratch database(s) left"
  done_step
  ;;

current)
  # current <sha-prefix>: the current release is built from that commit and healthy.
  want=$1
  cur=$(basename "$(readlink -f "$DTT_CURRENT")")
  [[ $cur == *"-${want:0:12}" ]] && pass "current release is $cur" || fail "current release is $cur, expected *-${want:0:12}"
  [[ $(cat "$DTT_CURRENT/REVISION") == "$want" ]] && pass "REVISION matches" || fail "REVISION mismatch"
  wait_healthy 60 && pass "healthy" || fail "not healthy"
  done_step
  ;;

owner)
  n=$(runuser -u postgres -- psql -XAtq -d "$DTT_DB" -c "select count(*) from users where role = 'owner' and status = 'approved' and email_verified and not two_factor_enabled and email = 'owner@example.test'")
  [[ $n == 1 ]] && pass "superadmin exists, approved, email + password only (no two-factor)" || fail "superadmin rows: $n"
  done_step
  ;;

secrets)
  # No generated secret, database password or owner password appears in the journal or the logs the
  # host captured (copied to /tmp/host-logs by run.ps1).
  load_env "$DTT_ENV_FILE" BETTER_AUTH_SECRET CARD_PEPPER APP_SECRET PRINT_FILE_KEY DATABASE_URL
  load_env "$DTT_MIGRATE_ENV_FILE" MIGRATOR_DATABASE_URL
  app_pw=${DATABASE_URL#*://dtt_app:}
  app_pw=${app_pw%%@*}
  mig_pw=${MIGRATOR_DATABASE_URL#*://dtt_migrator:}
  mig_pw=${mig_pw%%@*}
  journalctl --no-pager -o cat >/tmp/journal.txt
  found=0
  for name in BETTER_AUTH_SECRET CARD_PEPPER APP_SECRET PRINT_FILE_KEY app_pw mig_pw OWNER_PASSWORD; do
    value=${!name:-}
    [[ -n $value ]] || continue
    if grep -rqF -- "$value" /tmp/journal.txt /tmp/host-logs /var/log/nginx 2>/dev/null; then
      fail "$name appears in a log"
      found=1
    fi
  done
  ((found == 0)) && pass "no secret, database password or owner password in the journal, Nginx or setup/release logs"
  grep -qE 'reset-password\?token=' /var/log/nginx/designtotap.access.log && fail "query strings in the access log" || pass "access log has no query strings"
  done_step
  ;;

security-score)
  for u in designtotap-web designtotap-worker; do
    score=$(systemd-analyze security "$u" 2>/dev/null | tail -n 1 || true)
    info "systemd-analyze security $u: ${score:-n/a}"
  done
  done_step
  ;;

*)
  echo "unknown step: $step" >&2
  exit 2
  ;;
esac
