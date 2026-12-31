<#
.SYNOPSIS
  Linux check of the deployment (plan item F2, D30) in a disposable Ubuntu 24.04 container with
  systemd as PID 1. Nothing outside Docker is changed; the container is removed at the end.

.DESCRIPTION
  1. shellcheck of every deploy script (koalaman/shellcheck-alpine), LF line endings
  2. git bundle of the current commit (release-a) and an empty child commit (release-b), made in a
     temporary clone (the worktree is not touched)
  3. container from deploy/test/Dockerfile, setup-server.sh with TLS_MODE=selfsigned (run twice: idempotent)
  4. release.sh release-a (with ALLOW_MISSING_LEGAL=1: the client's legal facts are still empty, and
     the log must show the legal check's warning), owner created with --non-interactive; web, worker,
     migrations and owner:create run from the release with devDependencies pruned
  5. assertions (deploy/test/checks.sh): units, listeners, patched Node.js and Nginx, npm settings,
     HTTPS + HSTS + CSP, image optimizer off, /q 302, Nginx 429,
     SIGKILL -> systemd restart + exactly one uptime alert (local Resend stub), one certificate expiry
     alert, one disk alert at 81% and one more at 91% (a 10 MB tmpfs), encrypted backup, restore test,
     release-b with 3 older releases present (3 kept), then rollback to release-a, no secrets in logs
  6. OWASP ZAP baseline against https://designtotap.test/ inside the container's network namespace
  7. npm audit --omit=dev on web/
  Output: deploy/test/out/ (git-ignored): logs, results.txt, ZAP reports, npm-audit.json.
  Exit code 0 only when every check passed.

.PARAMETER Keep
  Keep the container running at the end (inspect with: docker exec -it dtt-deploy-test bash).
.PARAMETER SkipZap
  Skip the ZAP baseline (faster local iterations; the full run must include it).
#>
param([switch]$Keep, [switch]$SkipZap)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$TestDir = $PSScriptRoot
$DeployDir = Split-Path -Parent $TestDir
$RepoRoot = Split-Path -Parent $DeployDir
$WebDir = Join-Path $RepoRoot 'web'
$Out = Join-Path $TestDir 'out'
$Name = 'dtt-deploy-test'
$Image = 'designtotap-deploy-test:local'
$Results = New-Object System.Collections.Generic.List[string]
$Started = Get-Date

function Say([string]$text) { Write-Host ("[{0:HH:mm:ss}] {1}" -f (Get-Date), $text) }

function Add-Result([string]$line) {
  $Results.Add($line) | Out-Null
  Write-Host "    $line"
}

# Runs a native command, appends its output to a log file, returns the exit code.
# Windows PowerShell 5.1 turns stderr lines into errors under 'Stop', so it is relaxed here.
function Invoke-Logged([string]$Log, [string[]]$Command) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $exe = $Command[0]
    $rest = @()
    if ($Command.Length -gt 1) { $rest = $Command[1..($Command.Length - 1)] }
    & $exe @rest 2>&1 | ForEach-Object { "$_" } | Out-File -FilePath $Log -Append -Encoding utf8
    return $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $old
  }
}

# Runs `checks.sh <step>` in the container; PASS/FAIL/INFO lines become results.
function Invoke-Check([string]$Step, [string[]]$StepArgs = @(), [string[]]$Env = @()) {
  $log = Join-Path $Out "check-$Step.log"
  $cmd = @('docker', 'exec')
  foreach ($e in $Env) { $cmd += @('-e', $e) }
  $cmd += @($Name, 'bash', '/opt/designtotap-deploy/test/checks.sh', $Step) + $StepArgs
  $code = Invoke-Logged $log $cmd
  $lines = @(Get-Content $log | Where-Object { $_ -match '^(PASS|FAIL|INFO): ' })
  foreach ($l in $lines) { Add-Result "[$Step] $l" }
  if ($code -ne 0 -and -not ($lines | Where-Object { $_ -like 'FAIL:*' })) {
    Add-Result "[$Step] FAIL: checks.sh exited $code (see out/check-$Step.log)"
  }
}

function Invoke-Step([string]$Label, [string]$LogName, [string[]]$Command) {
  Say $Label
  $log = Join-Path $Out $LogName
  $t = Get-Date
  $code = Invoke-Logged $log $Command
  $secs = [int]((Get-Date) - $t).TotalSeconds
  if ($code -eq 0) { Add-Result "[$LogName] PASS: $Label (${secs} s)" }
  else { Add-Result "[$LogName] FAIL: $Label exited $code after ${secs} s (see out/$LogName)" }
  return $code
}

function Test-Docker {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  & docker info *> $null
  $ok = ($LASTEXITCODE -eq 0)
  $ErrorActionPreference = $old
  return $ok
}

# --- 0. prerequisites ----------------------------------------------------------------------------
if (Test-Path $Out) { Remove-Item -Recurse -Force $Out }
New-Item -ItemType Directory -Path $Out | Out-Null

if (-not (Test-Docker)) {
  Say 'starting Docker Desktop'
  Start-Process 'C:\Program Files\Docker\Docker\Docker Desktop.exe'
  $deadline = (Get-Date).AddMinutes(4)
  while (-not (Test-Docker)) {
    if ((Get-Date) -gt $deadline) { throw 'Docker did not start within 4 minutes' }
    Start-Sleep -Seconds 5
  }
}

# --- 1. static checks ----------------------------------------------------------------------------
Say 'line endings and shellcheck'
$crlf = @(Get-ChildItem -Path $DeployDir -Recurse -File -Include *.sh, *.conf, *.service, *.timer, *.example, Dockerfile, *.mjs |
    Where-Object { $_.FullName -notlike "$Out*" -and (Get-Content -Raw -Path $_.FullName) -match "`r" })
if ($crlf.Count -eq 0) { Add-Result '[static] PASS: deploy files use LF line endings' }
else { Add-Result "[static] FAIL: CRLF in $($crlf.Name -join ', ')" }

$null = Invoke-Step 'shellcheck (all deploy scripts)' 'shellcheck.log' @(
  'docker', 'run', '--rm', '-v', "${DeployDir}:/mnt/deploy:ro", '-w', '/mnt', 'koalaman/shellcheck-alpine:stable',
  'sh', '-c', 'shellcheck -x deploy/*.sh deploy/test/*.sh && echo shellcheck-clean')

# --- 2. git bundle (temporary clone) -------------------------------------------------------------
Say 'git bundle with release-a and release-b'
$clone = Join-Path $env:TEMP ("dtt-bundle-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
$gitLog = Join-Path $Out 'git.log'
$null = Invoke-Logged $gitLog @('git', 'clone', '--quiet', '--no-local', $RepoRoot, $clone)
$null = Invoke-Logged $gitLog @('git', '-C', $clone, 'branch', 'release-a', 'HEAD')
$null = Invoke-Logged $gitLog @('git', '-C', $clone, '-c', 'user.name=Container check', '-c', 'user.email=check@example.test',
  'commit', '--quiet', '--allow-empty', '-m', 'test: second release for the container check')
$null = Invoke-Logged $gitLog @('git', '-C', $clone, 'branch', 'release-b', 'HEAD')
$bundle = Join-Path $Out 'repo.bundle'
$code = Invoke-Logged $gitLog @('git', '-C', $clone, 'bundle', 'create', $bundle, 'release-a', 'release-b')
$ShaA = (& git -C $clone rev-parse release-a).Trim()
$ShaB = (& git -C $clone rev-parse release-b).Trim()
Remove-Item -Recurse -Force $clone
if ($code -eq 0 -and $ShaA -and $ShaB -and $ShaA -ne $ShaB) { Add-Result "[git] PASS: bundle release-a=$($ShaA.Substring(0,12)) release-b=$($ShaB.Substring(0,12))" }
else { Add-Result '[git] FAIL: could not build the git bundle (see out/git.log)'; throw 'git bundle failed' }

# --- 3. container + setup ------------------------------------------------------------------------
$null = Invoke-Step 'build the test image (ubuntu:24.04 + systemd)' 'docker-build.log' @('docker', 'build', '-q', '-t', $Image, $TestDir)
$null = Invoke-Logged (Join-Path $Out 'docker.log') @('docker', 'rm', '-f', $Name)
$null = Invoke-Step 'start the container (systemd as PID 1)' 'docker-run.log' @(
  'docker', 'run', '-d', '--name', $Name, '--hostname', 'dtt-vps', '--privileged', '--cgroupns=host',
  '-v', '/sys/fs/cgroup:/sys/fs/cgroup:rw', '--add-host', 'designtotap.test:127.0.0.1', '--tmpfs', '/run', '--tmpfs', '/run/lock', $Image)
$null = Invoke-Logged (Join-Path $Out 'docker.log') @('docker', 'exec', $Name, 'systemctl', 'is-system-running', '--wait')
$null = Invoke-Logged (Join-Path $Out 'docker.log') @('docker', 'cp', $DeployDir, "${Name}:/opt/designtotap-deploy")
# The runbook's layout: the repository in ~/designtotap with the scripts in ./deploy (step 5).
$null = Invoke-Logged (Join-Path $Out 'docker.log') @('docker', 'exec', $Name, 'sh', '-c', 'mkdir -p /root/designtotap && ln -sfn /opt/designtotap-deploy /root/designtotap/deploy')

Invoke-Check 'admin-user'
$setupEnv = @('-e', 'DOMAIN=designtotap.test', '-e', 'TLS_MODE=selfsigned', '-e', 'ADMIN_USER=deploy', '-e', 'ALLOW_UFW_FAILURE=1')
$code = Invoke-Step 'setup-server.sh (first run)' 'setup-1.log' (@('docker', 'exec') + $setupEnv + @('-w', '/root/designtotap', $Name, 'bash', './deploy/setup-server.sh'))
if ($code -ne 0) { throw 'setup-server.sh failed; see deploy/test/out/setup-1.log' }
$null = Invoke-Step 'setup-server.sh (second run, idempotent)' 'setup-2.log' (@('docker', 'exec') + $setupEnv + @('-w', '/root/designtotap', $Name, 'bash', './deploy/setup-server.sh'))
foreach ($w in (Get-Content (Join-Path $Out 'setup-2.log') | Where-Object { $_ -match 'WARNING: ' } | Select-Object -Unique)) {
  Add-Result ("[setup] INFO: " + ($w -replace '^.*WARNING: ', 'setup warning: '))
}
Invoke-Check 'sshd'
Invoke-Check 'prepare-env'
Invoke-Check 'stub-start'

# --- 4. first release + owner --------------------------------------------------------------------
$code = Invoke-Step 'release.sh release-a (clone, npm ci, build, env check, migrate, switch)' 'release-a.log' @(
  'docker', 'exec', '-e', 'REPO_URL=/opt/designtotap-deploy/test/out/repo.bundle', '-e', 'ALLOW_MISSING_LEGAL=1', $Name, 'designtotap-release', 'release-a')
if ($code -ne 0) { throw 'first release failed; see deploy/test/out/release-a.log' }
# The legal facts in web/src/lib/legal.ts are still empty (open items for the client): the production
# release must notice and go on only because of ALLOW_MISSING_LEGAL=1.
if (Select-String -Quiet -Path (Join-Path $Out 'release-a.log') -SimpleMatch 'LEGAL DETAILS MISSING') {
  Add-Result '[legal] PASS: release.sh ran the legal check and went on only with ALLOW_MISSING_LEGAL=1'
}
else { Add-Result '[legal] FAIL: release.sh did not report the missing legal details (see out/release-a.log)' }
Invoke-Check 'current' @($ShaA)
Invoke-Check 'units'
Invoke-Check 'pruned'
Invoke-Check 'listen'
Invoke-Check 'patched'

$chars = [char[]]'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
$OwnerPassword = -join (1..24 | ForEach-Object { $chars | Get-Random })
Say 'owner:create --non-interactive'
$old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
$ownerOut = & docker exec -e "OWNER_PASSWORD=$OwnerPassword" $Name designtotap-owner-create --email owner@example.test --name Owner --non-interactive 2>&1 | ForEach-Object { "$_" }
$ownerCode = $LASTEXITCODE
$ErrorActionPreference = $old
# The authenticator secret and backup codes are printed once; they are not written to the log.
$ownerOut | ForEach-Object { $_ -replace '(otpauth://\S+|backup: \S+)', '[printed once, not logged]' } |
  Out-File -FilePath (Join-Path $Out 'owner-create.log') -Encoding utf8
if ($ownerCode -eq 0 -and ($ownerOut -match 'otpauth://totp/')) { Add-Result '[owner] PASS: owner created non-interactively (authenticator link and backup codes printed once)' }
else { Add-Result "[owner] FAIL: owner:create exited $ownerCode (see out/owner-create.log)" }
Invoke-Check 'owner'

# --- 5. behaviour ---------------------------------------------------------------------------------
Invoke-Check 'https'
Invoke-Check 'scan'
Invoke-Check 'nginx-limit'
Invoke-Check 'kill-restart'
Invoke-Check 'cert-expiry'
Invoke-Check 'disk-alert'
Invoke-Check 'backup'
Invoke-Check 'media-tool'
Invoke-Check 'restore'

Invoke-Check 'releases-before'
$null = Invoke-Step 'release.sh release-b (second release, backup first)' 'release-b.log' @('docker', 'exec', '-e', 'ALLOW_MISSING_LEGAL=1', $Name, 'designtotap-release', 'release-b')
Invoke-Check 'current' @($ShaB)
Invoke-Check 'releases-after' @($ShaA, $ShaB)
$null = Invoke-Step 'rollback.sh (back to release-a)' 'rollback.log' @('docker', 'exec', $Name, 'designtotap-rollback')
Invoke-Check 'current' @($ShaA)
Invoke-Check 'units'

# --- 6. OWASP ZAP baseline ------------------------------------------------------------------------
if (-not $SkipZap) {
  $zapCode = Invoke-Step 'OWASP ZAP baseline against https://designtotap.test/' 'zap.log' @(
    'docker', 'run', '--rm', '--network', "container:$Name", '-v', "${Out}:/zap/wrk:rw", 'ghcr.io/zaproxy/zaproxy:stable',
    'zap-baseline.py', '-t', 'https://designtotap.test/', '-r', 'zap-report.html', '-J', 'zap-report.json', '-w', 'zap-report.md', '-I')
  $zapJson = Join-Path $Out 'zap-report.json'
  if (Test-Path $zapJson) {
    $zap = Get-Content -Raw $zapJson | ConvertFrom-Json
    $alerts = @($zap.site | ForEach-Object { $_.alerts } | Where-Object { $_ })
    $high = @($alerts | Where-Object { [int]$_.riskcode -ge 3 })
    foreach ($a in $alerts) { Add-Result ("[zap] INFO: risk {0} ({1}) {2} [{3}], {4} instance(s)" -f $a.riskcode, $a.riskdesc, $a.alert, $a.pluginid, $a.count) }
    if ($high.Count -eq 0) { Add-Result "[zap] PASS: no high-risk ZAP alerts ($($alerts.Count) alert type(s) in total)" }
    else { Add-Result "[zap] FAIL: $($high.Count) high-risk ZAP alert(s)" }
  } else { Add-Result '[zap] FAIL: no ZAP report written' }
}

# --- 7. logs must not contain secrets --------------------------------------------------------------
$null = Invoke-Logged (Join-Path $Out 'docker.log') @('docker', 'exec', $Name, 'mkdir', '-p', '/tmp/host-logs')
foreach ($f in (Get-ChildItem $Out -Filter *.log)) {
  $null = Invoke-Logged (Join-Path $Out 'docker.log') @('docker', 'cp', $f.FullName, "${Name}:/tmp/host-logs/$($f.Name)")
}
Invoke-Check 'secrets' @() @("OWNER_PASSWORD=$OwnerPassword")
Invoke-Check 'security-score'

# --- 8. npm audit -----------------------------------------------------------------------------------
Say 'npm audit --omit=dev'
Push-Location $WebDir
try {
  $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  & npm.cmd audit --omit=dev --json 2>$null | Out-File -FilePath (Join-Path $Out 'npm-audit.json') -Encoding utf8
  & npm.cmd audit --omit=dev --audit-level=high 2>&1 | ForEach-Object { "$_" } | Out-File -FilePath (Join-Path $Out 'npm-audit.log') -Encoding utf8
  $auditCode = $LASTEXITCODE
  $ErrorActionPreference = $old
} finally { Pop-Location }
$audit = Get-Content -Raw (Join-Path $Out 'npm-audit.json') | ConvertFrom-Json
$v = $audit.metadata.vulnerabilities
Add-Result ("[npm-audit] INFO: production dependencies: {0} critical, {1} high, {2} moderate, {3} low" -f $v.critical, $v.high, $v.moderate, $v.low)
if ($auditCode -eq 0) { Add-Result '[npm-audit] PASS: no high or critical advisories in production dependencies' }
else { Add-Result '[npm-audit] FAIL: high or critical advisories (see out/npm-audit.log)' }

# --- summary -----------------------------------------------------------------------------------------
if (-not $Keep) { $null = Invoke-Logged (Join-Path $Out 'docker.log') @('docker', 'rm', '-f', $Name) }
$failed = @($Results | Where-Object { $_ -match '\] FAIL: ' })
$passed = @($Results | Where-Object { $_ -match '\] PASS: ' })
$minutes = [math]::Round(((Get-Date) - $Started).TotalMinutes, 1)
$summary = @("Designtotap container check, $(Get-Date -Format 'yyyy-MM-dd HH:mm') local, $minutes min",
  "release-a $ShaA", "release-b $ShaB", "passed $($passed.Count), failed $($failed.Count)", '') + $Results
$summary | Out-File -FilePath (Join-Path $Out 'results.txt') -Encoding utf8
Say "done: $($passed.Count) passed, $($failed.Count) failed ($minutes min); details in deploy/test/out/results.txt"
if ($failed.Count -gt 0) { exit 1 }
exit 0
