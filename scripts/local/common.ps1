# Shared settings for the local (no-Docker) service scripts. ADR-023 / ADR-026.
# Windows PowerShell 5.1 compatible. ASCII only.
#
# Everything here is LOCAL ONLY. Nothing in these scripts contacts Railway or any
# remote host; every endpoint is 127.0.0.1.

Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'

$script:RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path

# Data lives OUTSIDE the repository so it can never be committed (CLAUDE.md s4).
$script:DataRoot = if ($env:VTT_DATA_ROOT) { $env:VTT_DATA_ROOT } else { 'C:\vtt-data' }
$script:SecretsDir = Join-Path $DataRoot 'secrets'
$script:SecretsFile = Join-Path $SecretsDir 'local-services.json'
$script:SuperuserFile = Join-Path $SecretsDir 'postgres-superuser.txt'
$script:S3IdentityFile = Join-Path $SecretsDir 'seaweedfs-s3.json'
$script:RunDir = Join-Path $DataRoot 'run'
$script:LogDir = Join-Path $DataRoot 'logs'
$script:SeaweedDataDir = Join-Path $DataRoot 'seaweedfs'
$script:WeedExe = Join-Path $DataRoot 'bin\seaweedfs\weed.exe'
$script:WeedPidFile = Join-Path $RunDir 'seaweedfs.pid'
$script:BackupDir = Join-Path $DataRoot 'backups'

# Mailpit: local-only test inbox for verification / password-reset emails (NEW-A, T1.03).
$script:MailpitDataDir = Join-Path $DataRoot 'mailpit'
$script:MailpitPidFile = Join-Path $RunDir 'mailpit.pid'
$script:MailpitUi = 'http://127.0.0.1:8025'
$script:MailpitPorts = @(8025, 1025)

function Get-MailpitExe {
  if ($env:VTT_MAILPIT_EXE -and (Test-Path $env:VTT_MAILPIT_EXE)) { return $env:VTT_MAILPIT_EXE }
  $cmd = Get-Command mailpit -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $found = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages') -Recurse -Filter mailpit.exe -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($found) { return $found.FullName }
  throw 'Mailpit not found. Install it with: winget install axllent.mailpit'
}

# Restrict a data folder to the current user, Administrators and SYSTEM (C:\vtt-data
# itself inherits read access for every local account).
function Protect-Folder([string]$Path) {
  if (-not (Test-Path $Path)) { New-Item -ItemType Directory -Force -Path $Path | Out-Null }
  $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
  $out = & icacls $Path /inheritance:r /grant:r "${me}:(OI)(CI)F" '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' 2>&1
  if ($LASTEXITCODE -ne 0) { throw "icacls failed for ${Path}: $out" }
}

$script:PgBin = 'C:\Program Files\PostgreSQL\17\bin'
$script:PgHost = '127.0.0.1'
$script:PgPort = 5432
$script:PgServiceName = 'postgresql-x64-17'

$script:S3Endpoint = 'http://127.0.0.1:8333'
$script:S3Region = 'us-east-1'

# The two isolated local environments (T0.13). Only 'test' may ever be reset.
$script:Envs = @{
  dev  = @{ Database = 'vtt_dev';  Role = 'vtt_dev_app';  Bucket = 'vtt-local-dev';  Resettable = $false }
  test = @{ Database = 'vtt_test'; Role = 'vtt_test_app'; Bucket = 'vtt-local-test'; Resettable = $true }
  # Disposable restore target for the backup/restore drill (P0-07). Restores never target dev.
  restore = @{ Database = 'vtt_restore'; Role = 'vtt_restore_app'; Bucket = 'vtt-local-restore'; Resettable = $true }
}

# Ports SeaweedFS is expected to listen on (all must be loopback-only).
$script:WeedPorts = @(9333, 19333, 8080, 18080, 8888, 18888, 8333, 18333)

$script:Utf8NoBom = New-Object System.Text.UTF8Encoding $false
# Text piped to native tools (psql, weed shell) must not start with a UTF-8 BOM.
$OutputEncoding = $script:Utf8NoBom

function Write-TextNoBom([string]$Path, [string]$Text) {
  $dir = Split-Path -Parent $Path
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  [System.IO.File]::WriteAllText($Path, $Text, $script:Utf8NoBom)
}

function New-RandomHex([int]$Bytes = 24) {
  $buf = New-Object byte[] $Bytes
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($buf) } finally { $rng.Dispose() }
  return -join ($buf | ForEach-Object { $_.ToString('x2') })
}

function New-AccessKeyId {
  # S3-style uppercase alphanumeric access key id (not secret, but random).
  $chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.ToCharArray()
  $buf = New-Object byte[] 16
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($buf) } finally { $rng.Dispose() }
  return 'VTTLOCAL' + (-join ($buf | ForEach-Object { $chars[$_ % $chars.Length] }))
}

function Test-Prop($Obj, [string]$Name) {
  return $null -ne ($Obj.PSObject.Properties | Where-Object { $_.Name -eq $Name })
}

# Load the local secrets file, generating any missing secret. Secrets are created
# once and then reused, so re-running bootstrap is idempotent.
function Get-LocalSecrets {
  if (-not (Test-Path $script:SecretsDir)) {
    throw "Secrets directory $($script:SecretsDir) is missing. See README 'Prerequisites'."
  }
  $s = $null
  if (Test-Path $script:SecretsFile) {
    $s = Get-Content -Raw -Path $script:SecretsFile | ConvertFrom-Json
  }
  $changed = $false
  if ($null -eq $s) { $s = [pscustomobject]@{}; $changed = $true }

  foreach ($name in @('postgres', 's3', 'seaweedfs', 'web')) {
    if (-not (Test-Prop $s $name)) {
      $s | Add-Member -NotePropertyName $name -NotePropertyValue ([pscustomobject]@{}); $changed = $true
    }
  }
  foreach ($envName in @('dev', 'test', 'restore')) {
    if (-not (Test-Prop $s.postgres $envName)) {
      $s.postgres | Add-Member -NotePropertyName $envName -NotePropertyValue (New-RandomHex 24); $changed = $true
    }
    if (-not (Test-Prop $s.s3 $envName)) {
      $s.s3 | Add-Member -NotePropertyName $envName -NotePropertyValue ([pscustomobject]@{
          accessKeyId = (New-AccessKeyId); secretAccessKey = (New-RandomHex 32) })
      $changed = $true
    }
  }
  foreach ($k in @('jwtSigningKey', 'jwtSigningReadKey', 'jwtFilerSigningKey', 'jwtFilerSigningReadKey')) {
    if (-not (Test-Prop $s.seaweedfs $k)) {
      $s.seaweedfs | Add-Member -NotePropertyName $k -NotePropertyValue (New-RandomHex 32); $changed = $true
    }
  }
  if (-not (Test-Prop $s.web 'betterAuthSecret')) {
    $s.web | Add-Member -NotePropertyName 'betterAuthSecret' -NotePropertyValue (New-RandomHex 32); $changed = $true
  }
  if ($changed) {
    Write-TextNoBom $script:SecretsFile ($s | ConvertTo-Json -Depth 5)
    Write-Host "  generated missing local secrets in $($script:SecretsFile)"
  }
  return $s
}

function Get-SuperuserPassword {
  if (-not (Test-Path $script:SuperuserFile)) { throw "Missing $($script:SuperuserFile)" }
  return (Get-Content -Raw -Path $script:SuperuserFile).Trim()
}

# Run SQL through psql via STDIN (so passwords never appear in a process command line).
# Returns stdout lines. Throws on non-zero exit.
function Invoke-Psql {
  param(
    [Parameter(Mandatory)] [string]$Sql,
    [Parameter(Mandatory)] [string]$User,
    [Parameter(Mandatory)] [string]$Password,
    [string]$Database = 'postgres'
  )
  $psql = Join-Path $script:PgBin 'psql.exe'
  $prev = $env:PGPASSWORD
  $env:PGPASSWORD = $Password
  # Native stderr must not become a terminating error; the exit code decides.
  $ErrorActionPreference = 'Continue'
  try {
    $out = $Sql | & $psql -X -q -At -v ON_ERROR_STOP=1 -h $script:PgHost -p $script:PgPort -U $User -d $Database 2>&1
    $code = $LASTEXITCODE
  } finally {
    if ($null -eq $prev) { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue } else { $env:PGPASSWORD = $prev }
  }
  if ($code -ne 0) { throw "psql failed (exit $code) as ${User}@${Database}: $($out -join ' ')" }
  return $out
}

function Invoke-WeedShell([string]$Commands) {
  # weed shell talks to the master/filer over loopback gRPC (no S3 credentials needed).
  # It only reads commands from stdin. PowerShell 5.1 / .NET Framework both prepend a
  # UTF-8 BOM when piping, which weed rejects, so feed a BOM-free file via cmd redirection.
  if (-not (Test-Path $script:RunDir)) { New-Item -ItemType Directory -Force -Path $script:RunDir | Out-Null }
  $tmp = Join-Path $script:RunDir ("weed-shell-{0}.txt" -f [guid]::NewGuid().ToString('N'))
  $lines = @($Commands -split "`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ }) + 'exit'
  Write-TextNoBom $tmp (($lines -join "`n") + "`n")
  $ErrorActionPreference = 'Continue'
  try {
    $out = & cmd.exe /d /c "`"$($script:WeedExe)`" shell -master=127.0.0.1:9333 < `"$tmp`" 2>&1"
  } finally { Remove-Item $tmp -ErrorAction SilentlyContinue }
  return @($out | ForEach-Object { "$_" } | Where-Object { $_ -match '\S' })
}

function Test-TcpPort([string]$HostName, [int]$Port, [int]$TimeoutMs = 1000) {
  $c = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $c.BeginConnect($HostName, $Port, $null, $null)
    if (-not $iar.AsyncWaitHandle.WaitOne($TimeoutMs)) { return $false }
    $c.EndConnect($iar); return $true
  } catch { return $false } finally { $c.Close() }
}

# HTTP GET returning the status code (0 if unreachable). No credentials sent.
function Get-HttpStatus([string]$Url) {
  try {
    $req = [System.Net.HttpWebRequest]::Create($Url)
    $req.Method = 'GET'; $req.Timeout = 3000; $req.AllowAutoRedirect = $false
    $resp = $req.GetResponse(); $code = [int]$resp.StatusCode; $resp.Close(); return $code
  } catch [System.Net.WebException] {
    if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode }
    return 0
  }
}
