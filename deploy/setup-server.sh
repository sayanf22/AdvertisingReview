#!/usr/bin/env bash
# One-time (and safe to re-run) server setup for Designtotap on Ubuntu 24.04 (Hostinger KVM 2).
#
#   sudo DOMAIN=desintotap.in LETSENCRYPT_EMAIL=you@example.com ADMIN_USER=deploy ./deploy/setup-server.sh
#
# Variables:
#   DOMAIN             the site's domain (printed into every QR code)                    required
#   TLS_MODE           letsencrypt (default) | selfsigned (container check, no public DNS)
#   LETSENCRYPT_EMAIL  account contact for Let's Encrypt (it sends no expiry emails since  required for letsencrypt
#                      June 2025; uptime-check.sh warns 14 days before the certificate expires)
#   ADMIN_USER         your sudo user with an SSH key. SSH password and root login are switched off
#                      only when this user exists, is in the sudo group and has an authorized key.
#   ALLOW_UFW_FAILURE  1 = report a UFW failure instead of stopping (containers have no firewall)
#
# What it does (plan sections 5 and 13, D2, D16, D29): security updates, UFW (22 limited, 80, 443),
# fail2ban for SSH, sshd without passwords or root, Node.js 26 (NodeSource), PostgreSQL 19 (PGDG) on
# localhost with the roles dtt_migrator and dtt_app, Nginx with brotli, TLS, the designtotap user and
# folders, /etc/designtotap/env + migrate.env with generated secrets (only when missing), the backup
# key, the deploy scripts in /usr/local/lib/designtotap, and the systemd units and timers.
# It never prints a secret. Re-running it keeps existing secrets, passwords and certificates.
set -euo pipefail
umask 022

SRC=$(dirname "$(readlink -f "$0")")
# shellcheck source=deploy/lib.sh
. "$SRC/lib.sh"
require_root

DOMAIN=${DOMAIN:-}
TLS_MODE=${TLS_MODE:-letsencrypt}
[[ $DOMAIN =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]] || die "set DOMAIN to the site's domain (lowercase), e.g. DOMAIN=desintotap.in"
[[ $TLS_MODE == letsencrypt || $TLS_MODE == selfsigned ]] || die "TLS_MODE must be letsencrypt or selfsigned"
if [[ $TLS_MODE == letsencrypt ]]; then
  [[ ${LETSENCRYPT_EMAIL:-} =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || die "set LETSENCRYPT_EMAIL for Let's Encrypt"
fi
. /etc/os-release
[[ ${ID:-} == ubuntu && ${VERSION_ID:-} == 24.04 ]] || warn "written for Ubuntu 24.04, this is ${PRETTY_NAME:-unknown}"

WARNINGS=()
note() {
  warn "$*"
  WARNINGS+=("$*")
}
export DEBIAN_FRONTEND=noninteractive
apt_install() { apt-get install -y -q --no-install-recommends "$@" >/dev/null; }

# --- 1. base packages and automatic security updates ------------------------------------------
log "1/12 base packages"
apt-get update -q >/dev/null
apt_install ca-certificates curl gnupg git openssl tar gzip unattended-upgrades apt-listchanges \
  ufw fail2ban openssh-server nginx libnginx-mod-http-brotli-filter certbot age rclone logrotate \
  util-linux procps tzdata

cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
cat >/etc/apt/apt.conf.d/52designtotap-unattended-upgrades <<'EOF'
// Designtotap: also take PostgreSQL minor releases from PGDG (security fixes). Node.js is updated
// by hand (RUNBOOK.md, Maintenance) so a restart can be planned.
Unattended-Upgrade::Origins-Pattern {
        "origin=apt.postgresql.org,archive=noble-pgdg";
};
Unattended-Upgrade::Automatic-Reboot "false";
// Keep the disk small (RUNBOOK section 16, Disk): remove kernels and dependencies that updates leave
// unused. The running kernel is never removed; the newest kernel waits for the next reboot.
Unattended-Upgrade::Remove-Unused-Kernel-Packages "true";
Unattended-Upgrade::Remove-New-Unused-Dependencies "true";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
EOF

# --- 2. Node.js 26 LTS from NodeSource (signed repository, no curl | bash) ----------------------
log "2/12 Node.js 26"
install -d -m 755 /etc/apt/keyrings
if [[ ! -s /etc/apt/keyrings/nodesource.gpg ]]; then
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
fi
cat >/etc/apt/sources.list.d/nodesource.list <<'EOF'
deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_26.x nodistro main
EOF
cat >/etc/apt/preferences.d/nodesource <<'EOF'
Package: nodejs
Pin: origin deb.nodesource.com
Pin-Priority: 600
EOF

# --- 3. PostgreSQL 19 from PGDG ----------------------------------------------------------------
log "3/12 PostgreSQL 19"
install -d -m 755 /usr/share/postgresql-common/pgdg
if [[ ! -s /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc ]]; then
  curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
fi
cat >/etc/apt/sources.list.d/pgdg.list <<'EOF'
deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt noble-pgdg main
EOF
apt-get update -q >/dev/null
apt_install nodejs postgresql-19 postgresql-client-19
# The downloaded .deb files are not needed once installed (unattended-upgrades cleans weekly after this).
apt-get clean
node_major=$(node -p 'process.versions.node.split(".")[0]')
[[ $node_major == 26 ]] || die "Node.js 26 expected, found $(node -v)"
require_patched_runtime
# shellcheck disable=SC2016 # ${Version} is a dpkg-query field, not a shell variable
log "node $(node -v), npm $(npm -v), $(psql --version), nginx $(dpkg-query -W -f='${Version}' nginx)"

pgconf=/etc/postgresql/19/main/conf.d
install -d -m 755 -o postgres -g postgres "$pgconf"
cat >"$pgconf/designtotap.conf" <<'EOF'
# Designtotap: local connections only, SCRAM passwords, no statement text in normal logs.
listen_addresses = 'localhost'
password_encryption = 'scram-sha-256'
log_min_error_statement = panic
log_connections = off
EOF
# Memory, planner and WAL settings for the 1 vCPU / 4 GB server (RUNBOOK "PostgreSQL settings").
install -m 644 -o postgres -g postgres "$SRC/postgres/designtotap-tuning.conf" "$pgconf/designtotap-tuning.conf"
systemctl enable --quiet postgresql
systemctl restart postgresql
for _ in $(seq 1 30); do runuser -u postgres -- pg_isready -q && break; sleep 1; done
runuser -u postgres -- pg_isready -q || die "PostgreSQL did not start"

# --- 4. user and folders (D29) -----------------------------------------------------------------
log "4/12 user and folders"
if ! id "$DTT_USER" >/dev/null 2>&1; then
  useradd --system --user-group --home-dir "$DTT_HOME" --no-create-home --shell /usr/sbin/nologin "$DTT_USER"
fi
install -d -m 750 -o "$DTT_USER" -g "$DTT_USER" "$DTT_HOME" "$DTT_RELEASES"
install -d -m 700 -o "$DTT_USER" -g "$DTT_USER" "$DTT_HOME/.ssh"
install -d -m 755 -o root -g root "$DTT_ETC" "$DTT_TLS_DIR" "$DTT_LIB"
install -d -m 750 -o root -g "$DTT_USER" "$DTT_STATE"
install -d -m 750 -o "$DTT_USER" -g "$DTT_USER" "$DTT_MEDIA"
install -d -m 700 -o root -g root "$DTT_BACKUPS"
install -d -m 755 -o root -g root /var/www/letsencrypt

# --- 5. environment files with generated secrets (only when missing) ---------------------------
log "5/12 environment files"
gen_secret() { openssl rand -base64 32; }
gen_password() { openssl rand -hex 24; }
db_password() { # db_password FILE VAR ROLE: the password inside an existing postgres URL
  local url
  url=$(env_value "$1" "$2")
  [[ $url =~ ^postgres(ql)?://$3:([A-Za-z0-9._~-]+)@ ]] || die "$2 in $1 must be postgres://$3:<password>@... (letters, digits, . _ ~ - only)"
  printf '%s' "${BASH_REMATCH[2]}"
}

if [[ ! -e $DTT_ENV_FILE ]]; then
  app_pw=$(gen_password)
  (
    umask 077
    declare -A fill=(
      [APP_URL]="https://$DOMAIN"
      [APP_HOSTNAME]="$DOMAIN"
      [NEXT_PUBLIC_APP_URL]="https://$DOMAIN"
      [BETTER_AUTH_URL]="https://$DOMAIN"
      [DATABASE_URL]="postgres://dtt_app:$app_pw@127.0.0.1:5432/$DTT_DB"
      [BETTER_AUTH_SECRET]="$(gen_secret)"
      [CARD_PEPPER]="$(gen_secret)"
      [APP_SECRET]="$(gen_secret)"
      [PRINT_FILE_KEY]="$(gen_secret)"
      [EMAIL_FROM]="\"Desintotap <no-reply@$DOMAIN>\""
    )
    while IFS= read -r line || [[ -n $line ]]; do
      if [[ $line =~ ^([A-Z_][A-Z0-9_]*)= && -n ${fill[${BASH_REMATCH[1]}]:-} ]]; then
        printf '%s=%s\n' "${BASH_REMATCH[1]}" "${fill[${BASH_REMATCH[1]}]}"
      else
        printf '%s\n' "$line"
      fi
    done <"$SRC/env.example" >"$DTT_ENV_FILE.new"
    mv "$DTT_ENV_FILE.new" "$DTT_ENV_FILE"
  )
  log "wrote $DTT_ENV_FILE (fill in the values marked FILL IN)"
fi
if [[ ! -e $DTT_MIGRATE_ENV_FILE ]]; then
  (
    umask 077
    printf '# Used only by release.sh for npm run db:migrate. Never give this to the app.\nMIGRATOR_DATABASE_URL=postgres://dtt_migrator:%s@127.0.0.1:5432/%s\n' \
      "$(gen_password)" "$DTT_DB" >"$DTT_MIGRATE_ENV_FILE.new"
    mv "$DTT_MIGRATE_ENV_FILE.new" "$DTT_MIGRATE_ENV_FILE"
  )
  log "wrote $DTT_MIGRATE_ENV_FILE"
fi
chown root:root "$DTT_ENV_FILE" "$DTT_MIGRATE_ENV_FILE"
chmod 600 "$DTT_ENV_FILE" "$DTT_MIGRATE_ENV_FILE"

# --- 6. database roles and database (D16) ------------------------------------------------------
log "6/12 database roles"
app_pw=$(db_password "$DTT_ENV_FILE" DATABASE_URL dtt_app)
mig_pw=$(db_password "$DTT_MIGRATE_ENV_FILE" MIGRATOR_DATABASE_URL dtt_migrator)
# SQL goes in on stdin, so the passwords never appear in a process list. The checks above allow
# only URL-safe characters, so they cannot break out of the quotes.
runuser -u postgres -- psql -XqAt -v ON_ERROR_STOP=1 -d postgres >/dev/null <<SQL
SET log_statement = 'none';
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'dtt_migrator') THEN CREATE ROLE dtt_migrator LOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'dtt_app') THEN CREATE ROLE dtt_app LOGIN; END IF;
END \$\$;
ALTER ROLE dtt_migrator WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '$mig_pw';
ALTER ROLE dtt_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '$app_pw';
SQL
if [[ -z $(runuser -u postgres -- psql -XqAt -d postgres -c "select 1 from pg_database where datname = '$DTT_DB'") ]]; then
  runuser -u postgres -- psql -Xq -v ON_ERROR_STOP=1 -d postgres -c "create database $DTT_DB owner dtt_migrator" >/dev/null
fi
runuser -u postgres -- psql -Xq -v ON_ERROR_STOP=1 -d postgres >/dev/null <<SQL
REVOKE ALL ON DATABASE $DTT_DB FROM PUBLIC;
GRANT CONNECT ON DATABASE $DTT_DB TO dtt_migrator, dtt_app;
SQL
unset app_pw mig_pw

# --- 7. backup key (age) -----------------------------------------------------------------------
log "7/12 backup key"
if [[ ! -s $DTT_BACKUP_KEY ]]; then
  (
    umask 077
    age-keygen -o "$DTT_BACKUP_KEY" 2>/dev/null
  )
fi
chmod 600 "$DTT_BACKUP_KEY"
age-keygen -y "$DTT_BACKUP_KEY" >"$DTT_BACKUP_PUB"
chmod 644 "$DTT_BACKUP_PUB"

# --- 8. deploy scripts and systemd units -------------------------------------------------------
log "8/12 deploy scripts and systemd units"
for f in lib.sh release.sh rollback.sh backup.sh restore-test.sh uptime-check.sh owner-create.sh autodeploy.sh media-to-r2.sh; do
  install -m 755 -o root -g root "$SRC/$f" "$DTT_LIB/$f"
done
install -m 644 -o root -g root "$SRC/env.example" "$DTT_LIB/env.example"
ln -sfn "$DTT_LIB/release.sh" /usr/local/sbin/designtotap-release
ln -sfn "$DTT_LIB/rollback.sh" /usr/local/sbin/designtotap-rollback
ln -sfn "$DTT_LIB/backup.sh" /usr/local/sbin/designtotap-backup
ln -sfn "$DTT_LIB/restore-test.sh" /usr/local/sbin/designtotap-restore-test
ln -sfn "$DTT_LIB/owner-create.sh" /usr/local/sbin/designtotap-owner-create
ln -sfn "$DTT_LIB/media-to-r2.sh" /usr/local/sbin/designtotap-media-to-r2
for u in "$SRC"/systemd/*.service "$SRC"/systemd/*.timer; do
  install -m 644 -o root -g root "$u" /etc/systemd/system/
done
install -d -m 755 /etc/systemd/journald.conf.d
cat >/etc/systemd/journald.conf.d/designtotap.conf <<'EOF'
# Keep logs bounded on the VPS disk (the app logs JSON lines without secrets or full emails).
[Journal]
SystemMaxUse=1G
MaxRetentionSec=90day
EOF
systemctl restart systemd-journald || true
systemctl daemon-reload
systemctl enable --quiet designtotap-web.service designtotap-worker.service
systemctl enable --quiet --now designtotap-backup.timer designtotap-restore-test.timer designtotap-uptime.timer
# Auto-deploy from GitHub (autodeploy.sh). Off until AUTODEPLOY=1 is set in this file (RUNBOOK "Auto-deploy").
if [[ ! -e $DTT_ETC/autodeploy.conf ]]; then
  install -m 644 -o root -g root /dev/null "$DTT_ETC/autodeploy.conf"
  cat >"$DTT_ETC/autodeploy.conf" <<'EOF'
# Auto-deploy (deploy/autodeploy.sh). No secrets here: the repository is read anonymously.
AUTODEPLOY=0
REPO_SLUG=owner/repository
BRANCH=main
# Deploy only commits whose GitHub Actions "ci" check passed.
REQUIRE_CI=1
CI_WAIT_MINUTES=30
# Before go-live only (RUNBOOK section 18 row 24): release even with empty legal details.
ALLOW_MISSING_LEGAL=0
EOF
fi
systemctl enable --quiet --now designtotap-autodeploy.timer

# --- 9. TLS ------------------------------------------------------------------------------------
log "9/12 TLS ($TLS_MODE)"
if [[ ! -e $DTT_TLS_DIR/fullchain.pem ]]; then
  # A short-lived self-signed certificate, so Nginx can start before Let's Encrypt is reached.
  (
    umask 077
    openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=$DOMAIN" -addext "subjectAltName=DNS:$DOMAIN" \
      -keyout "$DTT_TLS_DIR/selfsigned-privkey.pem" -out "$DTT_TLS_DIR/selfsigned-fullchain.pem" 2>/dev/null
  )
  chmod 644 "$DTT_TLS_DIR/selfsigned-fullchain.pem"
  ln -sfn selfsigned-fullchain.pem "$DTT_TLS_DIR/fullchain.pem"
  ln -sfn selfsigned-privkey.pem "$DTT_TLS_DIR/privkey.pem"
  touch "$DTT_TLS_DIR/selfsigned"
fi

# --- 10. Nginx ---------------------------------------------------------------------------------
log "10/12 Nginx"
sed "s/__DOMAIN__/$DOMAIN/g" "$SRC/nginx/designtotap.conf" >/etc/nginx/sites-available/designtotap.conf
ln -sfn /etc/nginx/sites-available/designtotap.conf /etc/nginx/sites-enabled/designtotap.conf
rm -f /etc/nginx/sites-enabled/default
nginx -t -q
systemctl enable --quiet nginx
systemctl reload-or-restart nginx

if [[ $TLS_MODE == letsencrypt && -e $DTT_TLS_DIR/selfsigned ]]; then
  log "requesting a Let's Encrypt certificate for $DOMAIN (DNS must already point here)"
  certbot certonly --webroot -w /var/www/letsencrypt -d "$DOMAIN" --non-interactive --agree-tos \
    -m "$LETSENCRYPT_EMAIL" --no-eff-email --deploy-hook "systemctl reload nginx"
  ln -sfn "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" "$DTT_TLS_DIR/fullchain.pem"
  ln -sfn "/etc/letsencrypt/live/$DOMAIN/privkey.pem" "$DTT_TLS_DIR/privkey.pem"
  rm -f "$DTT_TLS_DIR/selfsigned"
  nginx -t -q
  systemctl reload nginx
  systemctl enable --quiet --now certbot.timer || note "certbot.timer could not be enabled; renewals need a cron job"
fi

# --- 11. SSH, fail2ban, firewall ---------------------------------------------------------------
log "11/12 SSH, fail2ban, firewall"
cat >/etc/fail2ban/jail.d/designtotap.local <<'EOF'
[sshd]
enabled = true
backend = systemd
maxretry = 5
findtime = 10m
bantime = 1h
EOF
systemctl enable --quiet fail2ban
systemctl restart fail2ban || note "fail2ban did not start"

admin_ok=0
if [[ -n ${ADMIN_USER:-} ]] && id "$ADMIN_USER" >/dev/null 2>&1 && [[ " $(id -nG "$ADMIN_USER") " == *" sudo "* ]]; then
  admin_home=$(getent passwd "$ADMIN_USER" | cut -d: -f6)
  if [[ -s $admin_home/.ssh/authorized_keys ]] && grep -qE '^(ssh-|ecdsa-|sk-)' "$admin_home/.ssh/authorized_keys"; then admin_ok=1; fi
fi
if ((admin_ok)); then
  cat >/etc/ssh/sshd_config.d/10-designtotap.conf <<'EOF'
# Designtotap: keys only, no root login (plan section 13).
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
MaxAuthTries 4
LoginGraceTime 30
X11Forwarding no
EOF
  install -d -m 755 /run/sshd
  sshd -t
  systemctl try-reload-or-restart ssh.service || note "sshd reload failed"
else
  note "SSH password and root login NOT switched off: set ADMIN_USER to a sudo user with ~/.ssh/authorized_keys and run again"
fi

ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw limit 22/tcp >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
if ! ufw --force enable >/dev/null 2>&1; then
  if [[ ${ALLOW_UFW_FAILURE:-0} == 1 ]]; then
    note "UFW could not be enabled here (expected inside a container without a kernel firewall)"
  else
    die "UFW could not be enabled"
  fi
fi

# --- 12. summary -------------------------------------------------------------------------------
log "12/12 done"
# Designtotap runs no containers. Docker (some VPS templates and Hostinger's Docker Manager install it)
# takes disk space, runs as root and opens ports past UFW, so it should not be on this server.
if command -v dockerd >/dev/null 2>&1 || command -v containerd >/dev/null 2>&1; then
  note "Docker or containerd is installed but not used by Designtotap: remove it (RUNBOOK section 16, Disk)"
fi
load_env "$DTT_ENV_FILE" TURNSTILE_SECRET NEXT_PUBLIC_TURNSTILE_SITE_KEY RESEND_API_KEY RESEND_WEBHOOK_SECRET ALERT_EMAIL BACKUP_RCLONE_REMOTE
empty=()
for v in TURNSTILE_SECRET NEXT_PUBLIC_TURNSTILE_SITE_KEY RESEND_API_KEY RESEND_WEBHOOK_SECRET ALERT_EMAIL BACKUP_RCLONE_REMOTE; do [[ -n ${!v:-} ]] || empty+=("$v"); done
if ((${#empty[@]})); then log "still empty in $DTT_ENV_FILE: ${empty[*]} (sudo nano $DTT_ENV_FILE)"; fi
for w in "${WARNINGS[@]}"; do log "WARNING: $w"; done
log "next: sudo REPO_URL=<git url> designtotap-release main   (see deploy/RUNBOOK.md)"
