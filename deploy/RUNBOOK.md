# Desintotap runbook: Hostinger KVM 2 VPS

From a fresh VPS to a live site, then day-to-day operation. Every command is meant to be copied as is; replace
`deploy` (your admin user name) and the repository URL with yours. You do not need to read the source code.

The production domain is `desintotap.in`. It is printed into every QR code, so it never changes.

Contents: [1. What you need](#1-what-you-need) · [2. Create the VPS](#2-create-the-vps) · [3. DNS](#3-dns) ·
[4. Admin user and SSH keys](#4-admin-user-and-ssh-keys) · [5. Run the setup script](#5-run-the-setup-script) ·
[6. Email: Resend](#6-email-resend) · [7. Turnstile](#7-turnstile) · [8. Fill in the environment file](#8-fill-in-the-environment-file) ·
[9. First release](#9-first-release) · [10. Create the owner](#10-create-the-owner) · [11. Test card end to end](#11-test-card-end-to-end) ·
[12. NFC tags](#12-nfc-tags) · [13. Backups](#13-backups) · [14. Monitoring](#14-monitoring) ·
[15. Releases and rollback](#15-releases-and-rollback) · [16. Maintenance](#16-maintenance) ·
[17. Incidents](#17-incidents) · [18. Before go-live checklist](#18-before-go-live-checklist)

---

## 1. What you need

| What | Why |
|---|---|
| Hostinger VPS **KVM 2** with **Ubuntu 24.04** (plain OS, no panel) | runs Nginx, Next.js, the worker and PostgreSQL; the build needs the memory of KVM 2 |
| The domain `desintotap.in` with access to its DNS | QR links, TLS certificate, email sender |
| A [Resend](https://resend.com) account | approval codes, reset links, owner alerts |
| A [Cloudflare](https://dash.cloudflare.com) account (free; the domain does not have to be on Cloudflare) | Turnstile robot checks |
| Git access to this repository (GitHub) | the server builds every release from git |
| An email inbox only you can read, with two-step sign-in turned on (Gmail: Google account → Security) | console sign-in is email + password: password resets and the code for a new superadmin arrive there |
| A password manager | the generated secrets and backup key, kept off the server |
| Cloudflare R2 on the client's Cloudflare account (needs a payment method; this use fits the free tier) | the required off-server copy of the nightly backups (step 13) |
| Optional: a DeepSeek API key | AI pre-fill in the editor (without a key a built-in pre-fill runs) |

On your laptop: an SSH key (`ssh-keygen -t ed25519` if you have none) and, for backups, `age`
(<https://github.com/FiloSottile/age>, `winget install FiloSottile.age` on Windows).

## 2. Create the VPS

1. hPanel → **VPS** → your KVM 2 → **OS & Panel** → **Operating system** → **Ubuntu 24.04** (plain, without a
   control panel).
2. hPanel → VPS → **Settings → SSH keys** → add your laptop's public key (`~/.ssh/id_ed25519.pub`).
3. Note the VPS **IPv4** and **IPv6** addresses (VPS → Overview).
4. Optional, recommended: hPanel → VPS → **Firewall** → allow only TCP 22, 80, 443. The server firewall (UFW) does
   the same; two layers do no harm.

## 3. DNS

At your DNS provider (hPanel → **Domains → DNS / Nameservers** if the domain is at Hostinger):

| Type | Name | Value | TTL |
|---|---|---|---|
| A | `@` | the VPS IPv4 | 3600 |
| AAAA | `@` | the VPS IPv6 (or leave out IPv6 completely; IPv6 visitors are rate-limited per /64, like the app) | 3600 |
| CNAME | `www` | `desintotap.in` (Nginx answers `www` with a 301 to `https://desintotap.in`; see "The www name" below) | 3600 |

Remove any other A/AAAA records for `@` (parking pages).

If the domain's DNS is on Cloudflare, set both records to **DNS only** (grey cloud, not the orange "Proxied" cloud
that Cloudflare picks by default). The shipped Nginx config does not support the Cloudflare proxy: behind it every
visitor would arrive from a Cloudflare address, so all per-IP limits would be shared between strangers and unique
visitor counts would collapse. (What the proxy would need is written as a comment in
`deploy/nginx/designtotap.conf`.)

Wait until both answer with your VPS, from your laptop:

```bash
nslookup desintotap.in 1.1.1.1
```

The setup script asks Let's Encrypt for a certificate, which only works once DNS points at the VPS.

### The www name

`https://www.desintotap.in` answers with one permanent redirect (301) to `https://desintotap.in`, keeping the path,
so people who type `www` arrive and search engines count one address. The Nginx file has the `www` server blocks
(`deploy/nginx/designtotap.conf`); the certificate must also list `www.desintotap.in`. The setup script asks only for
`desintotap.in`, so do this once per server, after the `www` CNAME answers and the release with the www blocks is
running:

```bash
nslookup www.desintotap.in 1.1.1.1          # must answer with the VPS address (through desintotap.in)
sudo bash www-redirect.sh                   # the script from the hand-over, or the steps below
```

The steps the script runs, if you prefer to type them:

```bash
src=/srv/designtotap/current/deploy/nginx/designtotap.conf
sudo cp -a /etc/nginx/sites-available/designtotap.conf /etc/nginx/sites-available/designtotap.conf.bak
sed 's/__DOMAIN__/desintotap.in/g' "$src" | sudo tee /etc/nginx/sites-available/designtotap.conf >/dev/null
sudo nginx -t && sudo systemctl reload nginx
sudo certbot certonly --webroot -w /var/www/letsencrypt --cert-name desintotap.in \
  -d desintotap.in -d www.desintotap.in --expand --non-interactive --deploy-hook "systemctl reload nginx"
sudo systemctl reload nginx
curl -sI https://www.desintotap.in/pricing | head -n 3   # HTTP/2 301, location: https://desintotap.in/pricing
```

The certificate keeps its name (`desintotap.in`), so `/etc/designtotap/tls/` needs no change, and `certbot.timer`
renews both names. HSTS on `desintotap.in` includes subdomains, so a browser that visited the site refuses `www`
without a valid certificate: do not leave the CNAME in place on a server that skipped this step.

## 4. Admin user and SSH keys

Log in as root once, create your own sudo user, and give it your key:

```bash
ssh root@<VPS IPv4>
adduser deploy                      # choose a strong password: sudo asks for it
usermod -aG sudo deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
cp /root/.ssh/authorized_keys /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys
```

**In a second terminal**, check that the new user works before you go on:

```bash
ssh deploy@<VPS IPv4>
sudo whoami                          # must print: root
```

The setup script switches SSH password login and root login off, but only when this user exists, is in the `sudo`
group and has an authorized key. Keep the second terminal open until step 5 has finished.

## 5. Run the setup script

As `deploy`, get the repository (it holds the scripts) and run the setup:

```bash
sudo apt-get update && sudo apt-get install -y git
git clone https://github.com/<you>/<repo>.git ~/designtotap      # private repo: see "Private repository" below
cd ~/designtotap
sudo DOMAIN=desintotap.in LETSENCRYPT_EMAIL=you@example.com ADMIN_USER=deploy bash ./deploy/setup-server.sh
```

*Private repository:* either copy the scripts from your laptop instead of cloning, or clone with a GitHub
fine-grained token that can only read this repository. To copy, run the first two lines on your laptop from the
repository folder (the one that contains `deploy`). The `mkdir` matters: without it `scp` either fails or puts the
files in the wrong folder.

```bash
ssh deploy@<VPS IPv4> mkdir -p designtotap
scp -r deploy deploy@<VPS IPv4>:~/designtotap/
```

Then, on the VPS as `deploy`:

```bash
cd ~/designtotap
sudo DOMAIN=desintotap.in LETSENCRYPT_EMAIL=you@example.com ADMIN_USER=deploy bash ./deploy/setup-server.sh
```

It takes about 5 minutes and is safe to run again (it keeps existing secrets, passwords and certificates). It:

- installs security updates automatically (unattended-upgrades), UFW (SSH rate-limited, 80, 443), fail2ban for SSH,
  and sets SSH to keys only, no root login;
- installs Node.js 26 (NodeSource), PostgreSQL 19 (PGDG, localhost only), Nginx with brotli, certbot, age and rclone,
  and stops if Node.js or Nginx is older than the patched versions in `deploy/lib.sh`;
- creates the `designtotap` user and the folders: code in `/srv/designtotap`, media in `/var/lib/designtotap/media`,
  backups in `/var/lib/designtotap/backups`, settings in `/etc/designtotap`;
- writes `/etc/designtotap/env` and `/etc/designtotap/migrate.env` with **generated** secrets and database
  passwords (only if they do not exist), creates the database roles `dtt_migrator` (schema owner, migrations only)
  and `dtt_app` (the app: data only, no schema changes);
- creates the backup key `/etc/designtotap/backup-key.txt`;
- installs the commands `designtotap-release`, `designtotap-rollback`, `designtotap-backup`,
  `designtotap-restore-test`, `designtotap-owner-create`, the systemd units and the daily backup, monthly restore
  test and every-minute uptime timers;
- gets the Let's Encrypt certificate (renewed automatically by `certbot.timer`).

At the end it lists what is still empty and any warnings. A warning about SSH means password login is still on:
fix the admin user (step 4) and run the script again.

**Save the secrets now.** Open the env file and copy these lines into your password manager:

```bash
sudo cat /etc/designtotap/env /etc/designtotap/migrate.env
```

| Secret | If it is lost or changed |
|---|---|
| `CARD_PEPPER` | every approval code that was emailed and not entered yet stops working (send a new one) |
| `BETTER_AUTH_SECRET` | everyone is signed out (they sign in again with email + password) |
| `APP_SECRET` | queued emails cannot be read; visitor counting restarts |
| `PRINT_FILE_KEY` | nothing today (print files hold no secrets and are not stored since FEAT-0); still required by the config |
| database passwords | needed to restore on a new server |

## 6. Email: Resend

1. Resend → **Domains → Add domain** → `desintotap.in` (region close to India, e.g. Tokyo or Singapore if offered).
2. Add the DNS records Resend shows, exactly as shown (copy them from Resend, not from here). They are usually:
   - **SPF**: a `TXT` record on `send` (`v=spf1 include:amazonses.com ~all`) and an `MX` record on `send`;
   - **DKIM**: a `TXT` record on `resend._domainkey` (a long `p=...` value).
3. Add **DMARC** yourself (Resend does not create it): `TXT` on `_dmarc` with
   `v=DMARC1; p=none; rua=mailto:dmarc@desintotap.in`. After two to four weeks without problems, change `p=none`
   to `p=quarantine`.
4. Wait until Resend shows the domain as **Verified**.
5. Resend → **API keys → Create** → permission **Sending access**, domain `desintotap.in`. Copy the key (`re_...`);
   it is shown once.
6. Resend → **Webhooks → Add webhook**:
   - Endpoint URL: `https://desintotap.in/api/webhooks/resend`
   - Events: `email.bounced`, `email.complained`, `suppression.added`, `suppression.removed` (nothing else is needed)
   - Save, open the webhook and copy the **Signing secret** (`whsec_...`) into `RESEND_WEBHOOK_SECRET` (step 8).

   The app checks the signature on every delivery (and refuses ones older than 5 minutes) and applies each delivery
   once. A hard bounce or a spam complaint puts the address on the app's suppression list: later emails to it are
   skipped, and the owner console shows **Email bounced** (or **Email marked as spam**) on the account. If an
   approved buyer mistyped the address, use **Cancel approval** on that account so the buyer can sign up again from
   the card. Removing the address from Resend's suppression list (Resend → Suppressions) removes it here too.

Limits of the free plan (check Resend's pricing page, they change): **100 emails a day, 3,000 a month, 10 requests a
second for the whole team**. One new shopkeeper uses about 3–4 emails (your "new sign-up" alert, the approval code,
the welcome email, maybe a password reset). Above roughly 25 new shopkeepers a day, take a paid plan.

When the daily or monthly limit is reached, no email is lost: the worker stops calling Resend and keeps every email
(approval codes included) until the limit resets (the daily one at 00:00 UTC, 05:30 India time; the monthly one is
tried again every 6 hours). The console Overview shows "Emails are paused" with the number waiting, and you get one
email about it once sending works again. The worker sends at most 5 emails a second, one at a time, so it stays under
Resend's 10 requests a second even when it catches up.

The sender is `EMAIL_FROM` in the env file (`Desintotap <no-reply@desintotap.in>`); it must use the verified domain.
A server set up before the brand was renamed still has `Designtotap <...>` there; `www-redirect.sh` (step 3, "The www
name") changes it, or edit the line by hand and run `sudo systemctl restart designtotap-web designtotap-worker`.

## 7. Turnstile

1. Cloudflare dashboard → **Turnstile** → **Add widget**.
2. Name `Desintotap`, hostname `desintotap.in`, widget mode **Managed**, pre-clearance **No**.
3. Copy the **site key** and the **secret key**.

Turnstile protects card sign-up, forgot password, owner sign-in, the scan robot check, Gaadi Hatao
alerts from the 2nd one, and user sign-in after 3 wrong passwords. It is checked on the server every time.

## 8. Fill in the environment file

```bash
sudo nano /etc/designtotap/env
```

Fill in the values marked `FILL IN`:

| Variable | Value |
|---|---|
| `TURNSTILE_SECRET` | Turnstile secret key (step 7) |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Turnstile site key (step 7) |
| `RESEND_API_KEY` | Resend API key (step 6) |
| `RESEND_WEBHOOK_SECRET` | Resend webhook signing secret, `whsec_...` (step 6); the app refuses to start without it |
| `ALERT_EMAIL` | your inbox for uptime, backup and restore-test alerts |
| `DEEPSEEK_API_KEY` | optional |
| `UPTIME_QR_ID` | later, in step 11 |
| `BACKUP_AGE_RECIPIENT`, `BACKUP_RCLONE_REMOTE` | step 13 (both required before go-live) |
| `MEDIA_STORAGE`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `BACKUP_MEDIA_RCLONE_REMOTE` | optional: leave `local` and empty until step 20 |

Leave everything else as generated. Check that `APP_URL`, `APP_HOSTNAME`, `NEXT_PUBLIC_APP_URL` and
`BETTER_AUTH_URL` all say `https://desintotap.in` / `desintotap.in`.

When you change the file later:

- `NEXT_PUBLIC_*` values are built into the pages: run a release (step 15) for them to apply.
- Everything else: `sudo systemctl restart designtotap-web designtotap-worker`.

The app refuses to start with Cloudflare's test keys, the example placeholders, an `http://` URL or a test setting,
and says which variable is wrong (never the value).

## 9. First release

The server builds from git. It clones the repository into `/srv/designtotap/repo` as the `designtotap` user.

*Public repository:*

```bash
sudo REPO_URL=https://github.com/<you>/<repo>.git designtotap-release main
```

*Private repository:* give the server a read-only deploy key first:

```bash
sudo -u designtotap ssh-keygen -t ed25519 -N '' -C designtotap-server -f /srv/designtotap/.ssh/id_ed25519
sudo cat /srv/designtotap/.ssh/id_ed25519.pub
# GitHub → repository → Settings → Deploy keys → Add deploy key (paste, leave "Allow write access" off)
sudo -u designtotap sh -c 'ssh-keyscan github.com >> /srv/designtotap/.ssh/known_hosts'
sudo REPO_URL=git@github.com:<you>/<repo>.git designtotap-release main
```

A release takes 3–5 minutes: fetch, `npm ci`, build, environment check, database migration, switch, restart, health
check. It ends with `release <time>-<commit> is live`. If anything fails before the switch, the running site is not
touched; if the new version is not healthy after the switch, the previous one comes back automatically.

Check:

```bash
systemctl status designtotap-web designtotap-worker --no-pager
curl -sI https://desintotap.in/ | head -n 5        # HTTP/2 200
```

## 10. Create the owner

```bash
sudo designtotap-owner-create --email you@example.com --name "Your name"
```

It asks for a password twice (15+ characters; breached passwords are refused), creates a **superadmin** and prints
`Superadmin created: you@example.com (<id>)`. There is no authenticator code and nothing else to save. It refuses an
email that already has an account, and with 2 superadmins it prints `There are already 2 superadmins. Nothing was
changed.`

Then sign in at `https://desintotap.in/ar-hq/login` with the email and password. On **Security** (key icon) you can
change the password and, optionally, **Add a passkey** on your phone or laptop (sign-in with a fingerprint or face).
A forgotten password is reset from **Forgot password?** on the sign-in page (a link to this email, section 17).

**Dropping the authenticator** (client decision, 31 Dec 2026): console sign-in is email + password. A leaked or
phished password now opens the console by itself; before, the attacker also needed the phone. Still in place: 15+
character passwords checked against breached lists, Argon2id, Turnstile, 5 failures per 15 minutes per network and
10 per hour per account then a 1-hour lock and an email, an email for every sign-in from a new device, password
re-entry for sensitive actions, an email code to create, disable, remove or demote a superadmin (with an email to
both superadmins afterwards), and the audit log. Add a passkey on the
Security page, keep the password in a password manager, and consider the Nginx IP allowlist for /ar-hq.

### Console accounts

There are two kinds of console account. A **superadmin** can do everything, including the **Accounts** page and the
audit log. An **admin** can do everything else (sign-ups, cards, batches, shops, pages). At most **2 admins** and **2
superadmins**; the database refuses more, and it never lets the last superadmin go.

- **Add an admin**: Accounts → *Add admin* → name and email → *Send invite* (asks for your password). The admin gets a
  link that works once, for 24 hours, and sets a password with it; then signs in at `/ar-hq/login`. *Resend invite*
  makes a new link (the old one stops working); *Cancel invite* frees the seat.
- **Add a superadmin**: Accounts → *Add superadmin* → name and email → *Email me a code*. A 6-digit code goes to
  **your** email (10 minutes, 5 tries, only on the device that asked). Type it and *Confirm*: the new superadmin gets
  an invite link like an admin. *Make superadmin* on an active admin works the same way.
- **Disable** signs the account out at once and blocks sign-in until *Enable*. **Remove** signs it out, deletes its
  password, passkeys and invites, and frees the seat; the audit log keeps its history. *Make admin* turns a superadmin
  into an admin. For an admin these ask for your password. For the **other superadmin**, *Disable*, *Remove* and
  *Make admin* email you a 6-digit code instead, like *Add superadmin*; afterwards that superadmin and you both get an
  email saying what changed, by whom and when.
- Every change is written to the insert-only audit log, which only superadmins can read.

The console address is not secret protection, but do not publish it. Optional: limit it to the shop's and your IP
addresses in Nginx (commented block in `/etc/nginx/sites-available/designtotap.conf`, then `sudo nginx -t && sudo
systemctl reload nginx`).

## 11. Test card end to end

Do this once before printing real batches, with your own second email address.

1. Console → **Batches → New batch** → name `Test`, 5 cards. Wait until it says ready.
2. **Download print file** → a ZIP downloads with `…-cards.pdf` (the card fronts) and `…-cards.csv` (ID, QR link,
   NFC link). There is nothing secret in it; it can be downloaded again from the batch page.
3. Print one page or open the PDF. Scan the first card's QR with your phone: it shows *This card isn't ready yet*.
4. Console → the batch → **Mark as in stock**.
5. Scan the card again → *Set up your card* → sign-up form (email, password, name, mobile number, business name) →
   *Waiting for approval*. You get a "new sign-up" email.
6. Console → **Users** → check the name, mobile number and email (call the number) → approve (your password).
   The approval code arrives at the second address.
7. `https://desintotap.in/login` → email + password → approval code → pick a page type → editor → **Publish**.
8. Scan the card again with another phone: it opens the page.
9. Put that card's ID (12 characters, without `AR-` and dashes) into `UPTIME_QR_ID` in `/etc/designtotap/env`. The
   uptime check uses it from its next run (no restart needed). Its user agent is never counted as a scan.

## 12. NFC tags

Use NTAG213, NTAG215 or NTAG216 tags (open question: NTAG 424 DNA for anti-cloning). With the free **NFC Tools** app
(Android or iPhone):

1. Take the card's NFC link from the CSV (`https://desintotap.in/t/<ID>`). Each card gets its own link; the QR
   (`/q/`) and the tag (`/t/`) are counted separately.
2. NFC Tools → **Write** → **Add a record** → **URL / URI** → paste the link → **Write** → hold the tag to the phone.
3. **Test it**: tap the tag with another phone; it must open the same screen as the card's QR.
4. Only then: NFC Tools → **Other** → **Lock tag** → confirm. **This is permanent**: a locked tag can never be
   rewritten, also not by someone in the shop who wants to point it at a scam link.

Do not lock a tag you have not tested. A wrongly written, locked tag must be thrown away.

## 13. Backups

Every night at 03:00 India time `designtotap-backup` dumps the database and the media folder into one file, encrypted
with [age](https://age-encryption.org), in `/var/lib/designtotap/backups` (14 kept). On the 2nd of every month the
restore test decrypts the newest backup, restores it into a scratch database, checks it and drops it. Failures email
`ALERT_EMAIL`.

The server's own backup key can only help while the server exists. Add **your own key**, kept off the server:

```bash
# on your laptop
age-keygen -o designtotap-backup-key.txt       # keep this file in your password manager, never on the server
# it prints:  Public key: age1....
```

Put the public key (`age1...`) into `BACKUP_AGE_RECIPIENT` in `/etc/designtotap/env` (comma-separate several keys).

### Off-server copy: Cloudflare R2 (required before go-live)

A backup that lives only on the VPS dies with it (disk failure, a cancelled plan, a take-over). Every night's file is
also copied to a Cloudflare R2 bucket. Uploaded images stay on the VPS disk (`/var/lib/designtotap/media`); they are
inside every backup file, so the R2 copy covers them too. After step 20 (images in R2) new images live in the R2
media bucket instead: the nightly backup then also copies every image it doesn't find under `media/` in this
backups bucket, with a read-only token on the media bucket (step 20.3). Each copy is locked for 30 days, and the
31-day rule of item 4 deletes it the day after, so the next nightly backup copies the image again with a fresh lock.
These copies are plain WebP files (the backup files are encrypted, the image copies are not); the bucket is private.
With `MEDIA_STORAGE=r2` and no `BACKUP_MEDIA_RCLONE_REMOTE`, the backup fails and emails `ALERT_EMAIL` every night
until it is set.

What this protects, with `MEDIA_STORAGE=r2`: root on the VPS holds the read/write keys of both buckets (the media
token in `/etc/designtotap/env`, the `offsite` token in root's rclone file). Someone who takes over the VPS can empty
the media bucket and delete any image copy whose 30-day lock has run out. For each image that is one or two days a
month (day 30 until the lifecycle deletes the copy and the next backup writes it again), so at any time a few
percent of the images, and only those, can be lost for good. In local mode every locked nightly backup file holds
all images, so a take-over loses none.

R2 must be bought once on the client's Cloudflare account, which needs a **payment method** on file (card or PayPal),
even though this use stays inside the free tier: 10 GB of storage and 1 million writes a month; one backup a night is
about 30 writes and a few MB to a few GB per month. Cloudflare's prices are on
<https://developers.cloudflare.com/r2/pricing/>.

1. Cloudflare dashboard → **R2 object storage** → **Purchase R2** / **Get started** (adds the payment method).
2. **Create bucket**: name `designtotap-backups`, location hint **Asia-Pacific**, default storage class **Standard**.
   Leave public access off (no custom domain, no `r2.dev` URL).
3. Bucket → **Settings → Bucket lock rules → Add rule**: name `keep-30-days`, no prefix, retention **30 days**.
   Nobody (not the server, not a stolen key, not a lifecycle rule) can delete or overwrite a copy for 30 days.
4. Bucket → **Settings → Object lifecycle rules → Add rule**: name `delete-after-90-days`, no prefix, **delete objects
   90 days** after upload. This keeps the bill and the bucket small; the lock above wins for the first 30 days.
   Add a second rule: name `media-after-31-days`, prefix `media/`, **delete objects 31 days** after upload. It
   matters only after step 20 (images in R2): the nightly backup then copies each live image again about once a
   month, so its copy is locked for all but a day or two of each month. Images deleted by clean-up or erasure
   leave the backups after 31 days instead of 90.
5. R2 overview → **Manage API tokens → Create Account API token**: name `designtotap-backup-vps`, permission
   **Object Read & Write**, **Apply to specific buckets only** → `designtotap-backups`, no expiry (or one year with a
   calendar reminder). Copy the **Access Key ID**, the **Secret Access Key** (shown once) and your **account ID**
   (in the S3 endpoint `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`). The token works on this one bucket only.
6. On the VPS, write the rclone remote (root runs the backup, so the file is root's):

   ```bash
   sudo install -d -m 700 /root/.config/rclone
   sudo nano /root/.config/rclone/rclone.conf
   ```

   ```ini
   [offsite]
   type = s3
   provider = Cloudflare
   access_key_id = <Access Key ID>
   secret_access_key = <Secret Access Key>
   endpoint = https://<ACCOUNT_ID>.r2.cloudflarestorage.com
   region = auto
   acl = private
   # needed with a token scoped to one bucket (it may not list or create buckets)
   no_check_bucket = true
no_head = true
use_multipart_uploads = false
disable_checksum = true
list_version = 2
   ```

   ```bash
   sudo chmod 600 /root/.config/rclone/rclone.conf
   sudo rclone lsf offsite:designtotap-backups    # no error (the list is empty at first)
   ```

7. Set `BACKUP_RCLONE_REMOTE=offsite:designtotap-backups` in `/etc/designtotap/env` (no restart needed: the backup
   reads it at every run).
8. Check it end to end (also go-live row 15):

   ```bash
   sudo designtotap-backup                                  # ends with: off-server copy done
   sudo rclone lsl offsite:designtotap-backups              # shows designtotap-<time>.tar.age
   sudo rclone deletefile offsite:designtotap-backups/<that file>   # must FAIL (ObjectLockedByBucketPolicy)
   ```

Keep the R2 keys in the password manager with the other secrets. If the VPS is taken over, revoke the token in R2
(step 5) and create a new one for the new server; the locked copies stay safe.

Run both once by hand and check the output:

```bash
sudo designtotap-backup
sudo designtotap-restore-test       # ends with: restore test passed: N migrations, … users, … cards
systemctl list-timers 'designtotap-*' --no-pager
```

**Full restore on a new server** (the old VPS is gone):

1. New VPS, steps 2–4. Before step 5, put the old `/etc/designtotap/env` and `/etc/designtotap/migrate.env` (from
   your password manager) in place (`sudo install -d -m 755 /etc/designtotap`, then create both files with
   `sudo nano`, `sudo chmod 600 /etc/designtotap/*env`). The setup script then keeps the old secrets and passwords.
2. Run step 5, then step 9 (first release), then stop the app: `sudo systemctl stop designtotap-web designtotap-worker`.
3. Copy the newest backup from the off-server bucket (`sudo rclone copy offsite:designtotap-backups/<file> /root/`)
   and your own age key to the server (`/root/key.txt`, delete it afterwards), then:

   ```bash
   sudo mkdir -m 700 /root/restore
   sudo sh -c 'age -d -i /root/key.txt /root/designtotap-<time>.tar.age | tar -x -C /root/restore'
   sudo -u postgres pg_restore --clean --if-exists --no-owner --role=dtt_migrator -d designtotap < /root/restore/db.dump
   sudo rsync -a /root/restore/media/ /var/lib/designtotap/media/ && sudo chown -R designtotap:designtotap /var/lib/designtotap/media
   sudo shred -u /root/key.txt && sudo rm -rf /root/restore
   sudo systemctl start designtotap-web designtotap-worker
   ```

   With `MEDIA_STORAGE=r2` the images are still in the media bucket and need nothing. If the media bucket was
   emptied (a take-over), copy them back from the backups bucket before starting the app (images whose copy was
   between two locks, see "What this protects" above, may be missing and show as broken until the shop uploads
   them again):
   `sudo rclone copy offsite:designtotap-backups/media /var/lib/designtotap/media`, then
   `sudo chown -R designtotap:designtotap /var/lib/designtotap/media` and `sudo designtotap-media-to-r2` (with a new
   media token, step 20.2).

4. Point DNS at the new VPS (step 3) and run `sudo DOMAIN=desintotap.in LETSENCRYPT_EMAIL=you@example.com ADMIN_USER=deploy bash ./deploy/setup-server.sh`
   again if the certificate was self-signed while DNS still pointed elsewhere.

## 14. Monitoring

**On the server** (installed by the setup script):

- `designtotap-uptime.timer` opens `https://desintotap.in/q/<UPTIME_QR_ID>` through Nginx every minute. After two
  failures in a row it sends **one** email to `ALERT_EMAIL`; the next email comes only after the site has answered
  again.
- The same check reads the certificate Nginx serves. With fewer than 14 days left (certbot renews at 30, so renewals
  have been failing for two weeks) it emails `ALERT_EMAIL` once for that certificate. Let's Encrypt itself stopped
  sending expiry emails in June 2025. When it comes: `sudo certbot renew`, then `sudo systemctl reload nginx`.
- It also emails `ALERT_EMAIL` once when the disk is more than 80% full and once more above 90% (section 16, Disk).
- The app emails the owner: new sign-ups, a card locked or put on hold, a global failure circuit tripping (many wrong
  codes or passwords at once), an owner sign-in from a new device. Backup and restore-test failures email
  `ALERT_EMAIL`.

**From outside** (recommended, the server cannot report its own power cut): a free monitor such as UptimeRobot or
Better Stack on `https://desintotap.in/api/auth/ok` every 5 minutes, alerting your phone. Use that address, not a
`/q/` link, so the monitor is never counted as a scan.

**Logs** (JSON lines, no codes, passwords or full emails):

```bash
sudo journalctl -u designtotap-web -n 100 --no-pager        # add -f to follow
sudo journalctl -u designtotap-worker -n 100 --no-pager
sudo journalctl -u designtotap-uptime -u designtotap-backup -u designtotap-restore-test --since today --no-pager
sudo tail -n 50 /var/log/nginx/designtotap.access.log       # no query strings are logged
cat /srv/designtotap/releases.log                           # every release, rollback and auto-rollback
```

## 15. Releases and rollback

```bash
sudo designtotap-release main          # or a tag: sudo designtotap-release v1.2.0
sudo designtotap-rollback              # back to the previous working release
sudo designtotap-rollback 20261222T101500Z-1a2b3c4d5e6f   # a specific one (ls /srv/designtotap/releases)
```

- A release backs up the database first (from the second release on), then migrates. 3 releases are kept: the
  current one, the previous one (the rollback target) and one more (section 16, Disk).
- Rollback only switches the code and restarts; it does not undo database migrations. Migrations are written to work
  with the previous release, so this is safe. If a migration ever is not, restore the backup the release made
  (section 13) instead.
- Releases are built on the server with the production `NEXT_PUBLIC_*` values (they are built into the pages).
- Console accounts (31 Dec 2026): a release before it asks console accounts for an authenticator code. After a
  rollback past it, accounts made by this release (no authenticator) can't sign in to the rolled-back console, and
  admins get 404 there; an owner created earlier with an authenticator still signs in with it. Roll forward again, or
  create an owner with that release's `designtotap-owner-create`.
- Deploy outside shop hours: the web process restarts in about 2 seconds; scans during that moment get a 502.

### Auto-deploy from GitHub

Every push to `main` goes live on its own, about 5 to 8 minutes later:

1. GitHub Actions runs `.github/workflows/ci.yml` (dependency audit, lint, unit tests, production build).
2. `designtotap-autodeploy.timer` checks GitHub every minute (`deploy/autodeploy.sh`). When `main` has a new commit
   and its `ci` check passed, it runs `designtotap-release <that commit>`: backup, migrations, health check and
   automatic rollback, as above. A commit whose CI failed is never deployed.
3. A failed CI run or release emails `ALERT_EMAIL`. A failed commit is not retried; push a fix, or release by hand.
4. If GitHub never runs CI for a commit (jobs stuck in "Queued", an Actions outage), the server waits
   `CI_WAIT_MINUTES` (15), then releases with `RUN_CHECKS=1`: the same lint and unit tests run on the server after the
   build and before anything changes, and an email says the commit went out without GitHub CI. Set `CI_FALLBACK=none`
   to wait for GitHub instead. A commit whose CI failed is never released.

The scripts in `/usr/local/lib/designtotap` and the systemd units are not updated by a release (a push must never
be able to change what runs as root). After a change under `deploy/`, install them by hand from the running release:
`~/update-deploy.sh` on the server, or the `install` lines in `setup-server.sh` step 8.

The server pulls; GitHub holds no key to the server. Whoever can push to `main` can deploy, so keep 2FA on the
GitHub account and protect the branch (Settings → Branches: require the `ci` check, block force pushes).

```bash
cat /var/lib/designtotap-autodeploy/status        # what it did last (readable without sudo)
tail -f /var/log/designtotap-release.log          # the running or last release
sudo sed -i 's/^AUTODEPLOY=1/AUTODEPLOY=0/' /etc/designtotap/autodeploy.conf   # pause it (=1 to resume)
```

Settings live in `/etc/designtotap/autodeploy.conf` (no secrets). Set `ALLOW_MISSING_LEGAL=0` there once the legal
details are filled in (section 18 row 24).

## 16. Maintenance

| When | What |
|---|---|
| automatically | Ubuntu security updates and PostgreSQL minor releases (unattended-upgrades), certificate renewal (`certbot.timer`), backups, restore test |
| every month | `sudo apt update && sudo apt full-upgrade` (this also updates Node.js 26), then `sudo systemctl restart designtotap-web designtotap-worker`; reboot if `/var/run/reboot-required` exists (`sudo reboot`, outside shop hours) |
| on every Node.js security release (subscribe to the `nodejs-sec` list) | within a day: `sudo apt update && sudo apt install --only-upgrade nodejs`, then `sudo systemctl restart designtotap-web designtotap-worker`. Raise `DTT_MIN_NODE` in `deploy/lib.sh`: setup and releases refuse an older Node.js |
| after an nginx update | `sudo nginx -t && sudo systemctl restart nginx` (a reload keeps running the old binary); raise `DTT_MIN_NGINX_DEB` in `deploy/lib.sh` to the fixed package revision |
| every month | `sudo certbot renew --dry-run`; look at `systemctl list-timers 'designtotap-*'`; check the off-server bucket has new files |
| on every Next.js or Better Auth security release | update `next` / `better-auth` in `web/package.json` on a branch, run the tests, merge, `sudo designtotap-release main`. `web/.npmrc` lets `npm install` take only versions at least 7 days old and runs no install scripts; for a fix newer than that, install the exact version: `npm install next@16.x.y --min-release-age=0` |
| every month | `cd web && npm audit --omit=dev` on your laptop |
| **60 days before the domain expires** | make sure auto-renew is on and the card on file is valid (a lapsed domain breaks every printed QR). Put a calendar reminder now. |
| when Resend warns about limits | upgrade the plan (section 6) |

### Disk

The VPS has a 48 GB disk. On 31 Dec 2026 it used 12 GB, about 8 GB of it in 5 full releases, the npm cache and
an unused Docker install. `df -h /` shows the use.

| What grows | Where | Kept small by |
|---|---|---|
| releases (each about 1.3 GB: `node_modules` 1.2 GB, the build 56 MB) | `/srv/designtotap/releases` | `release.sh` keeps 3: the current one, the previous one and one more, never deleting the current or previous one. It removes devDependencies (`npm prune --omit=dev`) and Next's build cache (`.next/cache`) from every new release, and clears `.next/cache` in the older ones |
| npm cache (every package version ever downloaded) | `/srv/designtotap/.npm` | after each release `npm cache verify`; above 1024 MB (`NPM_CACHE_MAX_MB`) it is emptied and the next release downloads its packages again (about a minute) |
| git copy of the repository | `/srv/designtotap/repo` | git packs it on fetch; grows only with the repository |
| uploaded images | `/var/lib/designtotap/media` | erasure and clean-up jobs; with R2 (section 20) new images leave the disk |
| local backups (database + images, every night) | `/var/lib/designtotap/backups` | the newest 14 are kept (`backup.sh`); with many images, 14 copies of them add up, so watch this one |
| database and its WAL | `/var/lib/postgresql` | autovacuum; WAL up to `max_wal_size` (2 GB) |
| logs | `/var/log/journal`, `/var/log/nginx` | journald capped at 1 GB and 90 days (setup-server.sh), logrotate for Nginx |
| packages, old kernels, `.deb` downloads | `/usr`, `/boot`, `/var/cache/apt` | unattended-upgrades removes unused kernels and dependencies; `apt-get clean` after setup, autoclean weekly |

What is never deleted by any script: `/etc/designtotap`, the images, the database, the backups, the swapfile,
the current and the previous release.

**Alert**: the uptime check (every minute) emails `ALERT_EMAIL` once when `/` is more than 80% full and once more
above 90%. The level is forgotten when use drops 5 points below it, so the next rise alerts again.

**When the alert comes** (or `df -h /` looks high):

```bash
sudo du -xh --max-depth=2 / 2>/dev/null | sort -h | tail -n 20     # what takes the space
ls /srv/designtotap/releases                                         # more than 3? a release failed before its clean-up
sudo apt-get autoremove --purge && sudo apt-get clean                # unused packages and old kernels
sudo journalctl --vacuum-size=1G
```

Docker is not used. Some VPS templates and Hostinger's Docker Manager install it; it takes space, runs as root
and can open ports past UFW. `setup-server.sh` warns when it finds it. Removing it (as on 31 Dec 2026, with
`disk-cleanup.sh`, which also deleted the releases beyond 3 and ran the commands above):

```bash
sudo systemctl disable --now docker.socket docker.service containerd.service
sudo apt-get purge docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin docker-ce-rootless-extras
sudo rm -rf /var/lib/docker /var/lib/containerd /etc/docker /docker
sudo rm -f /etc/apt/sources.list.d/docker.list /etc/apt/sources.list.d/docker.sources /etc/apt/keyrings/docker.asc
sudo groupdel docker; sudo apt-get autoremove --purge
sudo ss -tlnp                       # nothing from dockerd or docker-proxy; reboot to drop Docker's firewall chains
```

### PostgreSQL settings

`deploy/postgres/designtotap-tuning.conf` sizes PostgreSQL for this VPS (1 vCPU, 4 GB RAM, 2 GB swap, NVMe);
the reason for each value is in the file. `setup-server.sh` installs it in `/etc/postgresql/19/main/conf.d/`.

| Setting | Value | Stock |
|---|---|---|
| `shared_buffers` | 1GB (a quarter of the RAM) | 128MB |
| `effective_cache_size` | 2560MB | 4GB |
| `work_mem` / `maintenance_work_mem` | 16MB / 256MB | 4MB / 64MB |
| `random_page_cost` / `effective_io_concurrency` | 1.1 / 200 (NVMe) | 4 / 16 |
| `max_connections` | 50 (the app's pools need under 40) | 100 |
| `max_parallel_workers_per_gather` / `jit` | 0 / off (one vCPU, short queries) | 2 / on |
| `wal_compression`, `checkpoint_timeout`, `max_wal_size` | lz4, 15min, 2GB | off, 5min, 1GB |
| `idle_in_transaction_session_timeout` | 60s | off |

On a server set up before this file existed, install it at a quiet hour (PostgreSQL restarts for a few
seconds, so the site answers errors for that time), as your sudo user:

```bash
sudo install -m 644 -o postgres -g postgres /srv/designtotap/current/deploy/postgres/designtotap-tuning.conf /etc/postgresql/19/main/conf.d/
sudo -u postgres /usr/lib/postgresql/19/bin/postgres -C shared_buffers -D /var/lib/postgresql/19/main -c config_file=/etc/postgresql/19/main/postgresql.conf   # prints 1GB, or the error
sudo systemctl restart postgresql && sudo systemctl restart designtotap-worker designtotap-web
sudo -u postgres psql -XAtc 'show shared_buffers'
```

If the second line prints an error, delete the file again before restarting. To go back to the stock values:
`sudo rm /etc/postgresql/19/main/conf.d/designtotap-tuning.conf`, then the restart line. If the server is
moved to a plan with more RAM, raise `shared_buffers` (a quarter of the RAM) and `effective_cache_size`
(about two thirds).

## 17. Incidents

**Suspicious account or card** (plan section 14):

1. Console → **Users** → find the account → **Suspend**. This signs it out everywhere at once and its card stops
   opening the page ("no longer active").
2. A sign-up that is still waiting and looks like fraud: **Hold card** instead of Reject (the card goes On hold, the
   sign-up is refused).
3. Read the audit log: the console has no audit screen yet, so while signed in to the console open
   `https://desintotap.in/api/owner/audit` in the same browser. It shows JSON, newest first: who did what and when
   (`?limit=200` for more entries, `?before=<id>` for older ones).
4. Decide: **Reactivate** (it was fine), **Release** a held card (Codes → Release, counters reset, the buyer can set
   it up again), or **Replace card** (Codes → Replace card: the old card is retired for good, a new in-stock card is
   bound to the same account).

**Site down** (uptime email):

```bash
sudo systemctl status designtotap-web designtotap-worker nginx postgresql --no-pager
sudo journalctl -u designtotap-web -n 100 --no-pager
df -h /                     # a full disk stops PostgreSQL
sudo systemctl restart designtotap-web designtotap-worker
```

If it broke right after a release: `sudo designtotap-rollback`. If PostgreSQL does not start:
`sudo journalctl -u postgresql@19-main -n 100 --no-pager`.

**Many "card locked / on hold" or "circuit" emails**: someone is guessing codes or passwords. Nothing to do at once:
the limits and Turnstile are already holding them off. If one IP keeps going, block it: `sudo ufw deny from <ip>`.

**A secret leaked** (in chat, a screenshot, a public repo): change it in `/etc/designtotap/env`
(`openssl rand -base64 32`), then `sudo systemctl restart designtotap-web designtotap-worker`. Effects:
`BETTER_AUTH_SECRET` signs everyone out (console accounts sign in again with email + password); `CARD_PEPPER`
invalidates every approval code not entered yet (only rotate if the database leaked too); `RESEND_API_KEY`, `TURNSTILE_SECRET`,
`DEEPSEEK_API_KEY`: revoke the old key at the provider first.

**Forgot a console password** (superadmin or admin): on `https://desintotap.in/ar-hq/login` choose **Forgot
password?**, enter the account's email and open the emailed link within 1 hour (it works once). Every device of that
account is signed out. Then sign in with the email and the new password. You also get an email "Your Desintotap
console password was changed" with the time, device and network. If you didn't ask for it, someone can read your
email: secure the mailbox first, then reset the password again. An admin can also ask a superadmin to *Remove* the
account and invite it again.

**Lost access to the superadmin's email**: another superadmin can keep working and, on Accounts, *Remove* the old
account. With no other superadmin, recovery stays on the server and never goes through the website:
`sudo designtotap-owner-create --email <another address>` creates a new superadmin with a new password, **only while
fewer than 2 superadmins exist** (it refuses an email that already has an account). Then sign in with it and
*Remove* or *Disable* the old one on Accounts.

**Server taken over**: assume every secret is known. New VPS, restore from the off-server backup (section 13) with
**new** secrets except `CARD_PEPPER` (printed cards need it), new database passwords, new Resend and Turnstile keys,
new owner.

## 18. Before go-live checklist

Checks that need the real domain, the real keys or real phones (the rest of plan section 15 is covered by the
automated tests and the container check in `deploy/test/RESULTS.md`).

| # | Check | Pass when |
|---|---|---|
| 1 | <https://www.ssllabs.com/ssltest/> for the domain | grade A or A+ |
| 2 | <https://securityheaders.com> for the domain | HSTS, CSP, X-Frame-Options, nosniff present |
| 3 | `curl -sI http://desintotap.in/` | `301` to `https://` |
| 4 | Owner console without a session, and while signed in as a shopkeeper | 404 both times |
| 5 | Test card, step 11, with real Turnstile and Resend | robot check shows, approval code and welcome email arrive, not in spam; Resend shows SPF and DKIM pass |
| 6 | Sign up with a known breached password (e.g. `password123password`) | refused ("appeared in a data breach") |
| 7 | 3 sign-up requests on one test card in stock, rejecting each, then a 4th | after the 3rd rejection the card is On hold and a 4th request is refused |
| 8 | Sign in 3 times with a wrong password | the robot check appears on the 4th try |
| 9 | Forgot password for your account and for an unknown email | same message; only yours gets an email; the link works once and not after 1 hour |
| 10 | Publish a change, then scan the card on another phone within 5 seconds | the change is visible |
| 11 | Paste the page link (`/p/...`) into WhatsApp, then check the dashboard | the WhatsApp preview is not counted as a view |
| 12 | Scan the QR and tap the NFC tag of the test card | counted as 1 QR scan and 1 NFC tap |
| 13 | `sudo systemctl kill -s SIGKILL designtotap-web` | back within ~10 s; if it stayed down for two checks, exactly one uptime email |
| 14 | `sudo designtotap-restore-test` | "restore test passed" |
| 15 | **Required.** Off-server copy in R2 (step 13): `BACKUP_RCLONE_REMOTE` set, `sudo rclone lsl offsite:designtotap-backups`, then `sudo rclone deletefile` on one copy | last night's file is there; the delete fails (bucket lock); the bucket's lifecycle rules list `delete-after-90-days` and `media-after-31-days` (prefix `media/`); `journalctl -u designtotap-backup` shows "off-server copy done", not "exists only on this server". Do not go live without it |
| 16 | OWASP ZAP baseline from your laptop: `docker run --rm ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t https://desintotap.in/` | no FAIL; WARN items as in `deploy/test/RESULTS.md` |
| 17 | `cd web && npm audit --omit=dev` and the Next.js / Better Auth advisories | no high or critical item open |
| 18 | The domain on the printed card front and `APP_URL` | identical; domain auto-renew on |
| 19 | Secrets, backup key, the superadmin password | in the password manager, not on a laptop desktop |
| 20 | `sudo ufw status`, `sudo sshd -T \| grep -E 'permitrootlogin\|passwordauthentication'` | active with 22/80/443; `no` and `no` |
| 21 | DNS records for the domain (step 3), and `nslookup desintotap.in 1.1.1.1` | the A/AAAA answers are the VPS addresses, not Cloudflare ones; on Cloudflare DNS the records show **DNS only** (grey cloud) |
| 22 | Resend webhook (step 6): after row 5, Resend → Webhooks → the webhook's deliveries; and `curl -s -o /dev/null -w '%{http_code}' -X POST https://desintotap.in/api/webhooks/resend -d '{}'` | Resend shows the deliveries answered `200`; the unsigned curl gets `400` |
| 23 | Cancel approval: approve a test sign-up made with a wrong email, then **Cancel approval** on it (Users → Active) | asks for your password; the card shows In stock again and the person can sign up again from the card |
| 24 | **Required.** Legal details: fill `web/src/lib/legal.ts` with the client's facts (business name and type, postal address, grievance officer, customer care, city, and the paid-service facts: prices, billing, GST, payment, refunds, cancellation, delivery; list in `web/docs/legal-paid-service.md` section 4), have a lawyer review `/terms`, `/privacy`, `/pricing`, `/refunds`, `/contact` and `/shipping` (see `web/docs/legal-dpdp.md` and `web/docs/legal-paid-service.md`), then run `npm run check:release` in `web/` | prints "Legal details are filled in." and exits 0; until then it lists the missing fields and exits 1, and `designtotap-release` with `APP_ENV=production` stops after the build (`ALLOW_MISSING_LEGAL=1` lets a release through before go-live, with a warning). Do not go live without it |
| 25 | `curl -sI https://www.desintotap.in/pricing`, `curl -sI http://www.desintotap.in/` (step 3, The www name) | both `301` with `location: https://desintotap.in/...`; no certificate warning for `www` in a browser |

## 19. Search engines

What the site gives search engines (code in `web/src/lib/seo.ts`, `web/src/app/sitemap.ts`, `robots.ts`,
`manifest.ts` and `opengraph-image.tsx`):

- Every public page (`/`, `/templates`, `/pricing`, `/refunds`, `/contact`, `/terms`, `/privacy`, `/shipping` when
  delivery is on) has its own title, description, canonical URL, Open Graph and Twitter card tags and the share image
  `/opengraph-image`. `/home` is the same page as `/` and points its canonical at `/`.
- The home page carries `Organization` and `WebSite` structured data with the name **Desintotap** and the other ways
  people write it (`Desin to tap`, `Designtotap`, `Design to tap`, `desintotap.in`) as `alternateName`. That labels
  the result; it does not make a search for the old name match. So the home page description (also the Open Graph
  description, the `Organization` description and the manifest) names the old spelling once, in plain words:
  "Desintotap (formerly Designtotap, from "design to tap") makes printed QR and NFC cards…". There is no hidden text
  or keyword list; the page text says Desintotap.
- `/sitemap.xml` lists only the public pages above. `/robots.txt` points to it and blocks `/dashboard`, `/setup/`,
  `/reset-password`, `/api/` and `/go/`. `/login` and `/forgot-password` stay crawlable so Google can read their
  `noindex`. The dashboard, the owner console, set-up and the sign-in pages answer with `X-Robots-Tag: noindex`.
- Shop pages `/p/{slug}`: menu, personal and business pages may be indexed (canonical `/p/{slug}`) because they are
  the shop's public page, and a shop that publishes wants to be found by its name. They are not in the sitemap:
  listing them would hand out every page address, which the unknown-address limit protects (plan section 8, threat
  4a). Google finds a shop page through links to it (the shop's social profiles, shared links). Gaadi Hatao (vehicle)
  pages are always `noindex`. There is no per-page switch to keep a menu, personal or business page out of search
  today; the only way is to unpublish it, which takes it offline.

**Verify the site** (once, after go-live):

1. Google Search Console (<https://search.google.com/search-console>) → **Add property**. Best: **Domain**
   `desintotap.in` with the DNS TXT record it shows (covers `www` and `http` too). Alternative: **URL prefix**
   `https://desintotap.in/` → **HTML tag**: copy only the `content="..."` value into `GOOGLE_SITE_VERIFICATION=` in
   `/etc/designtotap/env`, then `sudo systemctl restart designtotap-web` and press **Verify**.
2. In Search Console → **Sitemaps**, submit `https://desintotap.in/sitemap.xml`. Then **URL inspection** on
   `https://desintotap.in/` → **Request indexing**.
3. Bing Webmaster Tools (<https://www.bing.com/webmasters>) → **Import from Google Search Console** (quickest), or
   **Add a site** → **HTML Meta Tag**: copy the `msvalidate.01` `content="..."` value into `BING_SITE_VERIFICATION=`,
   restart `designtotap-web`, verify, and submit the same sitemap.
4. Check the structured data with <https://validator.schema.org/> on `https://desintotap.in/` and a link preview with
   <https://www.opengraph.xyz/> (or by pasting the link into WhatsApp).

The site name in Google results can take a few weeks to switch from the old name to Desintotap.

## 20. Media in Cloudflare R2 (optional)

By default uploaded images (logos, dish photos, menu pages, gallery) are files in `/var/lib/designtotap/media` on the
VPS. With `MEDIA_STORAGE=r2` they live in a **private** Cloudflare R2 bucket instead. Page URLs and image URLs stay
the same (`/media/{id}.webp`): the app reads each image from the bucket and serves it with the same headers, so the
bucket is never public. The VPS disk then no longer fills up with images.

Cost: R2's free tier covers 10 GB stored, 1 million writes and 10 million reads a month
(<https://developers.cloudflare.com/r2/pricing/>). R2 needs the payment method from step 13. The app reads an image from
the bucket only when it has a record of it (made-up image addresses never reach R2) and keeps recently served images
in memory, so a page opened again doesn't read them again. The nightly backup lists the bucket and reads each new
image once.

Servers set up before this release don't have the `designtotap-media-to-r2` command yet: use
`sudo bash /srv/designtotap/current/deploy/media-to-r2.sh` with the same options below, or re-run `setup-server.sh`
(step 5) to install the command.

1. Cloudflare dashboard → **R2 object storage** → **Create bucket**: name `designtotap-media`, location hint
   **Asia-Pacific**, default storage class **Standard**. Leave public access **off**: no custom domain, no `r2.dev`
   URL. Add **no bucket lock** and **no lifecycle rule**: the app's clean-up and account erasure must be able to
   delete images.
2. R2 overview → **Manage API tokens → Create Account API token**: name `designtotap-media-vps`, permission
   **Object Read & Write**, **Apply to specific buckets only** → `designtotap-media`. This is a separate token from
   the backup token of step 13. Copy the **Access Key ID**, the **Secret Access Key** (shown once) and your
   **account ID**. Never paste them into chat or tickets.
3. **Backup token** (read-only). The off-server copy of step 13 must work first (`BACKUP_RCLONE_REMOTE` set). R2
   overview → **Manage API tokens → Create Account API token**: name `designtotap-media-backup`, permission
   **Object Read only**, **Apply to specific buckets only** → `designtotap-media`. The nightly backup uses it to copy
   new images into the backups bucket; it can't delete or change anything in the media bucket. Check that the
   backups bucket has the `media-after-31-days` lifecycle rule (step 13.4; a bucket made before this release
   doesn't: add it now), or each image copy stays unlocked from day 30 to day 90. Add the token to root's
   rclone file below the `[offsite]` section of step 13 (`sudo nano /root/.config/rclone/rclone.conf`):

   ```ini
   [media-ro]
   type = s3
   provider = Cloudflare
   access_key_id = <Access Key ID of designtotap-media-backup>
   secret_access_key = <Secret Access Key of designtotap-media-backup>
   endpoint = https://<ACCOUNT_ID>.r2.cloudflarestorage.com
   region = auto
   no_check_bucket = true
no_head = true
use_multipart_uploads = false
disable_checksum = true
list_version = 2
   ```

   ```bash
   sudo chmod 600 /root/.config/rclone/rclone.conf
   sudo rclone lsf media-ro:designtotap-media            # no error (empty at first)
   ```

   Then set `BACKUP_MEDIA_RCLONE_REMOTE=media-ro:designtotap-media` in `/etc/designtotap/env` (add the line if the
   file is older than this release). The key stays in the root-only rclone file; the env file and the logs only
   ever hold the remote name.
4. `sudo nano /etc/designtotap/env` and fill in `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and
   `R2_BUCKET=designtotap-media`. Keep `MEDIA_STORAGE=local` for now.
5. `sudo systemctl restart designtotap-web designtotap-worker`, then `journalctl -u designtotap-web -n 20`. A wrong
   or partial value stops the start and names the variable (never the value).
6. `sudo designtotap-media-to-r2 --dry-run`: shows how many files would be copied, and proves the key and the
   bucket work. Nothing is written. A dish photo is two files (`{id}.webp` and its 320 px copy `{id}-320.webp`),
   so the count can be higher than the number of photos.
7. `sudo designtotap-media-to-r2`: copies every image and reads each one back to check it. It ends with
   `failed 0`; if not, run it again (it skips images already there, so re-running is safe).
8. Pick a quiet hour for this step and the next. Set `MEDIA_STORAGE=r2` in `/etc/designtotap/env`, then
   `sudo systemctl restart designtotap-web designtotap-worker`.
9. Straight away, run `sudo designtotap-media-to-r2` once more: it copies images uploaded between step 7 and the
   restart. Until it ends, those few images show as broken on their pages (the app now reads only the bucket);
   they show again once it reports `failed 0`, with nothing else to do.
10. Check: open a live page with photos (they show), upload a photo in the editor (it shows),
    `sudo find /var/lib/designtotap/media -newermt '-10 minutes' -name '*.webp'` lists nothing new, and
    `sudo designtotap-backup` ends with `image copy done` (`sudo rclone lsf offsite:designtotap-backups/media | head`
    lists images). About 5 weeks later, check the 31-day rule works:
    `sudo rclone lsl offsite:designtotap-backups/media | sort -k2,3 | head -3` shows no copy older than about 32
    days (the oldest are copies written again by the backup after the rule deleted the first ones).
11. Keep the files in `/var/lib/designtotap/media` for 30 days as a fallback for a rollback. The nightly clean-up and
    account erasure already delete there too when an image is deleted. After 30 days, empty the folder but keep
    the folder itself: `sudo find /var/lib/designtotap/media -type f -name '*.webp' -delete`. Never remove the
    folder: both services list it as a writable path and don't start without it, and the backup and the restore
    test archive it.

**Rollback**: set `MEDIA_STORAGE=local`, `sudo systemctl restart designtotap-web designtotap-worker`, then
`sudo designtotap-media-to-r2 --back` copies the images uploaded while on R2 back to the disk. Keep the four R2_
values set: clean-up and erasure then keep deleting in the bucket too. To stop using the bucket for good, once
`--back` reports `failed 0`, delete every object in `designtotap-media` (dashboard → the bucket → select all →
Delete), then empty the four R2_ values and `BACKUP_MEDIA_RCLONE_REMOTE` and restart both services.

**Key rotation**: create a new token as in step 2, replace `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` in
`/etc/designtotap/env`, restart both services, check a page with photos, then delete the old token in the
dashboard. For the backup token (step 3), replace both keys in the `[media-ro]` section and run
`sudo designtotap-backup`. If the VPS is taken over (step 17), revoke both tokens at once.

### One script for steps 13.6-13.8 and 20.3-20.10: `set-r2.sh`

Do the dashboard parts first (13.1-13.5, 20.1-20.3: the two buckets, the bucket lock and lifecycle rules on
`designtotap-backups`, the three tokens). Put the values in a key file **on your computer**, never in the
repository: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET=designtotap-media` (token
`designtotap-media-vps`), `BACKUP_R2_ACCESS_KEY_ID`, `BACKUP_R2_SECRET_ACCESS_KEY`,
`BACKUP_R2_BUCKET=designtotap-backups` (token `designtotap-backup-vps`), `MEDIA_BACKUP_R2_ACCESS_KEY_ID`,
`MEDIA_BACKUP_R2_SECRET_ACCESS_KEY` (read-only token `designtotap-media-backup`), and optionally
`BACKUP_AGE_RECIPIENT=age1...` (your own public key, step 13; added to the list, never replacing it).

Copy the script to the deploy user's home once (`deploy/set-r2.sh`, LF line ends, mode 700), then run, from PowerShell:

```powershell
scp -i "$HOME\.ssh\designtotap_vps" "$HOME\.ssh\desintotap-r2.env" deploy@<server>:r2.env
ssh -t -i "$HOME\.ssh\designtotap_vps" deploy@<server> "./set-r2.sh"
```

The script reads `~/r2.env` without running it and names any missing or malformed variable (never a value),
asks for the sudo password once, then: checks each token against its bucket with a temporary root-only rclone
file (each lists its bucket, the read-only token can't write or delete, the media token can delete, the backups
bucket refuses to delete a fresh file, so the bucket lock is on; the lifecycle rules are read when the token
allows it, else it reminds you to check them by hand), writes `[offsite]` and `[media-ro]` into
`/root/.config/rclone/rclone.conf` and the R2_ values, `BACKUP_RCLONE_REMOTE` and `BACKUP_MEDIA_RCLONE_REMOTE`
into `/etc/designtotap/env` (both mode 600 root, previous versions in `.bak`), copies the images
(`designtotap-media-to-r2`), sets `MEDIA_STORAGE=r2`, restarts both services, copies again, checks
`/api/auth/ok` and one existing image through `/media/`, and runs one backup to R2. Auto-deploy is paused
while it runs. Before the restart any failure puts both files back; a failed health or image check after the
restart puts them back and restarts again. Local images are never deleted. `~/r2.env` is shredded at the end,
also after a failure, so copy the key file again before a second run (running twice is safe).
