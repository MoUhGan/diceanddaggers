# Start / stop / status for local infrastructure (no Docker - ADR-023/ADR-026).
#
#   PostgreSQL 17 runs as the Windows service 'postgresql-x64-17' (auto-start).
#   This script only REPORTS its health; starting/stopping a Windows service
#   needs an elevated shell.
#
#   SeaweedFS (S3-compatible object store) runs as a background process that
#   this script starts and stops. Data is kept in C:\vtt-data\seaweedfs and is
#   NEVER deleted by this script.
#
# Usage:  powershell -File scripts/local/services.ps1 start|stop|status
param([Parameter(Position = 0)] [ValidateSet('start', 'stop', 'status')] [string]$Command = 'status')

. (Join-Path $PSScriptRoot 'common.ps1')

function Get-WeedProcess {
  if (-not (Test-Path $WeedPidFile)) { return $null }
  $procId = (Get-Content -Raw $WeedPidFile).Trim()
  if (-not $procId) { return $null }
  $p = Get-Process -Id ([int]$procId) -ErrorAction SilentlyContinue
  if ($p -and $p.ProcessName -eq 'weed') { return $p }
  return $null
}

function Wait-Until([scriptblock]$Condition, [int]$TimeoutSec, [string]$What) {
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    if (& $Condition) { return }
    Start-Sleep -Milliseconds 500
  }
  throw "Timed out after ${TimeoutSec}s waiting for $What. See logs in $LogDir."
}

function Start-Weed {
  $existing = Get-WeedProcess
  if ($existing) { Write-Host "SeaweedFS already running (pid $($existing.Id))."; return }

  $stray = Get-Process -Name weed -ErrorAction SilentlyContinue
  if ($stray) { throw "A weed.exe process not started by this script is running (pid $($stray.Id -join ',')). Stop it first." }

  if (-not (Test-Path $WeedExe)) { throw "SeaweedFS not found at $WeedExe (see README prerequisites)." }
  if (-not (Test-Path $S3IdentityFile)) { throw "Missing $S3IdentityFile. Run 'pnpm services:bootstrap' first." }

  $secrets = Get-LocalSecrets
  foreach ($d in @($RunDir, $LogDir, $SeaweedDataDir)) {
    if (-not (Test-Path $d)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
  }

  # JWT keys close the "read/write files over the filer or volume HTTP port without
  # S3 credentials" bypass (AS-20). Passed via environment, never via the command line.
  $jwtEnv = @{
    WEED_JWT_SIGNING_KEY             = $secrets.seaweedfs.jwtSigningKey
    WEED_JWT_SIGNING_READ_KEY        = $secrets.seaweedfs.jwtSigningReadKey
    WEED_JWT_FILER_SIGNING_KEY       = $secrets.seaweedfs.jwtFilerSigningKey
    WEED_JWT_FILER_SIGNING_READ_KEY  = $secrets.seaweedfs.jwtFilerSigningReadKey
    WEED_ACCESS_UI                   = 'false'
    WEED_FILER_EXPOSE_DIRECTORY_METADATA_ENABLED = 'false'
    WEED_CORS_ALLOWED_ORIGINS_VALUES = 'http://localhost:3000,http://127.0.0.1:3000'
  }

  $weedArgs = @(
    "-logdir=$LogDir",
    'server',
    '-ip=127.0.0.1', '-ip.bind=127.0.0.1',
    "-dir=$SeaweedDataDir",
    '-master.volumeSizeLimitMB=1024',
    # The default cap is 8 volumes in total and every bucket needs its own, so size the
    # cap from free disk instead (volumes are 1 GB max and grow lazily, no preallocation).
    '-volume.max=0',
    '-filer',
    '-s3', '-s3.port=8333', "-s3.config=$S3IdentityFile",
    '-s3.port.iceberg=0', '-s3.port.lance=0',
    '-s3.allowedOrigins=http://localhost:3000,http://127.0.0.1:3000'
  )

  # No -Redirect* here on purpose: redirection makes Start-Process inherit this shell's
  # stdout/stderr handles into weed.exe, so anything piping our output (CI, pnpm | ...)
  # would wait forever for the pipe to close. weed writes its own logs via -logdir.
  $saved = @{}
  foreach ($k in $jwtEnv.Keys) { $saved[$k] = [Environment]::GetEnvironmentVariable($k, 'Process'); [Environment]::SetEnvironmentVariable($k, $jwtEnv[$k], 'Process') }
  try {
    $p = Start-Process -FilePath $WeedExe -ArgumentList $weedArgs -WorkingDirectory $SeaweedDataDir `
      -WindowStyle Hidden -PassThru
  } finally {
    foreach ($k in $jwtEnv.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k], 'Process') }
  }
  Write-TextNoBom $WeedPidFile "$($p.Id)"
  Write-Host "SeaweedFS starting (pid $($p.Id)); logs: $LogDir\weed.*"

  Wait-Until { (Get-HttpStatus "$S3Endpoint/") -gt 0 } 60 'the S3 endpoint'
  Write-Host 'SeaweedFS S3 endpoint is up.'
}

function Stop-Weed {
  $p = Get-WeedProcess
  if (-not $p) { Write-Host 'SeaweedFS is not running (no tracked process).'; Remove-Item $WeedPidFile -ErrorAction SilentlyContinue; return }
  # Windows has no SIGTERM for a detached console process; this is a hard stop.
  # Data files are kept; restart persistence is verified in T0.16 / T0.42.
  Stop-Process -Id $p.Id
  $p.WaitForExit(15000) | Out-Null
  Remove-Item $WeedPidFile -ErrorAction SilentlyContinue
  Write-Host "SeaweedFS stopped (pid $($p.Id)). Data kept in $SeaweedDataDir."
}

function Get-MailpitProcess {
  if (-not (Test-Path $MailpitPidFile)) { return $null }
  $procId = (Get-Content -Raw $MailpitPidFile).Trim()
  if (-not $procId) { return $null }
  $p = Get-Process -Id ([int]$procId) -ErrorAction SilentlyContinue
  if ($p -and $p.ProcessName -eq 'mailpit') { return $p }
  return $null
}

function Start-Mailpit {
  $existing = Get-MailpitProcess
  if ($existing) { Write-Host "Mailpit already running (pid $($existing.Id))."; return }
  $stray = Get-Process -Name mailpit -ErrorAction SilentlyContinue
  if ($stray) { throw "A mailpit process not started by this script is running (pid $($stray.Id -join ',')). Stop it first." }
  $exe = Get-MailpitExe
  foreach ($d in @($RunDir, $LogDir, $MailpitDataDir)) {
    if (-not (Test-Path $d)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
  }
  # Loopback-only (its defaults listen on every interface), Host-header allowlist against
  # DNS rebinding, no remote assets in the UI, messages expire after 7 days.
  $mailArgs = @(
    '--listen=127.0.0.1:8025',
    '--smtp=127.0.0.1:1025',
    '--smtp-auth-accept-any',
    '--smtp-auth-allow-insecure',
    '--smtp-disable-rdns',
    "--database=$(Join-Path $MailpitDataDir 'mailpit.db')",
    '--allowed-hosts=127.0.0.1:8025,localhost:8025',
    '--max-age=7d',
    '--block-remote-css-and-fonts',
    '--disable-version-check',
    "--log-file=$(Join-Path $LogDir 'mailpit.log')"
  )
  # No -Redirect*: see Start-Weed (avoids inheriting the caller's pipes).
  $p = Start-Process -FilePath $exe -ArgumentList $mailArgs -WorkingDirectory $MailpitDataDir -WindowStyle Hidden -PassThru
  Write-TextNoBom $MailpitPidFile "$($p.Id)"
  Wait-Until { (Get-HttpStatus "$MailpitUi/livez") -eq 200 } 30 'Mailpit'
  Write-Host "Mailpit is up (pid $($p.Id)); inbox at $MailpitUi"
}

function Stop-Mailpit {
  $p = Get-MailpitProcess
  if (-not $p) { Write-Host 'Mailpit is not running (no tracked process).'; Remove-Item $MailpitPidFile -ErrorAction SilentlyContinue; return }
  Stop-Process -Id $p.Id
  $p.WaitForExit(15000) | Out-Null
  Remove-Item $MailpitPidFile -ErrorAction SilentlyContinue
  Write-Host "Mailpit stopped (pid $($p.Id)). Messages kept in $MailpitDataDir."
}

function Show-Status {
  $ok = $true

  # --- PostgreSQL ---
  $svc = Get-Service -Name $PgServiceName -ErrorAction SilentlyContinue
  $svcState = if ($svc) { "$($svc.Status)" } else { 'NOT INSTALLED' }
  $isready = & (Join-Path $PgBin 'pg_isready.exe') -h $PgHost -p $PgPort 2>&1
  $pgUp = ($LASTEXITCODE -eq 0)
  Write-Host ("PostgreSQL   service={0,-8} ready={1}" -f $svcState, $pgUp)
  if (-not $pgUp) { $ok = $false }

  # --- SeaweedFS ---
  $p = Get-WeedProcess
  $s3 = Get-HttpStatus "$S3Endpoint/"
  $filer = Get-HttpStatus 'http://127.0.0.1:8888/'
  $pidText = if ($p) { "$($p.Id)" } else { '-' }
  Write-Host ("SeaweedFS    pid={0,-8} s3_anonymous_http={1} filer_anonymous_http={2}" -f $pidText, $s3, $filer)
  if (-not $p) { $ok = $false }
  # Anonymous requests must be refused (403 from S3, 401 from the JWT-protected filer).
  if ($p -and ($s3 -ne 403)) { Write-Host '  WARNING: anonymous S3 request was not refused with 403'; $ok = $false }
  if ($p -and ($filer -ne 401)) { Write-Host '  WARNING: anonymous filer request was not refused with 401'; $ok = $false }

  # --- Mailpit ---
  $m = Get-MailpitProcess
  $live = Get-HttpStatus "$MailpitUi/livez"
  $mPid = if ($m) { "$($m.Id)" } else { '-' }
  Write-Host ("Mailpit      pid={0,-8} livez={1} smtp_1025={2}" -f $mPid, $live, (Test-TcpPort '127.0.0.1' 1025))
  if (-not $m -or $live -ne 200) { $ok = $false }

  # --- Loopback-only binding check ---
  $ports = @(5432) + $WeedPorts + $MailpitPorts
  $listeners = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $ports -contains $_.LocalPort }
  $exposed = $listeners | Where-Object { $_.LocalAddress -notin @('127.0.0.1', '::1') }
  if ($exposed) {
    $ok = $false
    $exposed | ForEach-Object { Write-Host ("  WARNING: port {0} listening on non-loopback {1}" -f $_.LocalPort, $_.LocalAddress) }
  } else {
    Write-Host ("Bind check   {0} listeners, all loopback-only" -f @($listeners).Count)
  }

  if ($ok) { Write-Host 'Overall: HEALTHY' } else { Write-Host 'Overall: NOT HEALTHY'; exit 1 }
}

switch ($Command) {
  'start' { Start-Weed; Start-Mailpit; Show-Status }
  'stop' { Stop-Weed; Stop-Mailpit }
  'status' { Show-Status }
}
