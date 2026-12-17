# Owner-run helper: replace the live site's login secret (BETTER_AUTH_SECRET on the web
# service) with a fresh random one, then redeploy web. The new secret is generated here and
# never printed. Everyone signed in on the live site is signed out and signs in again;
# accounts, passwords and campaigns are not affected.
#
#   powershell -ExecutionPolicy Bypass -File scripts\railway\rotate-auth-secret.ps1
#
# The local copy in C:\vtt-data\secrets\railway\web-secrets.env is updated to match.
$ErrorActionPreference = 'Stop'
$answer = Read-Host -Prompt 'Replace the live login secret? Everyone on the live site is signed out. (y/n)'
if ($answer -notmatch '^[yY]') { throw 'Nothing was changed.' }

$bytes = New-Object byte[] 48
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$secret = [Convert]::ToBase64String($bytes) -replace '[+/=]', ''
$bytes = $null

& railway.cmd variables --service web --set "BETTER_AUTH_SECRET=$secret" | Out-Null
if ($LASTEXITCODE -ne 0) { $secret = $null; throw 'railway variables failed; nothing was changed.' }

$file = 'C:\vtt-data\secrets\railway\web-secrets.env'
if (Test-Path $file) {
  $lines = Get-Content $file | ForEach-Object {
    if ($_ -like 'BETTER_AUTH_SECRET=*') { "BETTER_AUTH_SECRET='$secret'" } else { $_ }
  }
  Set-Content -Path $file -Value $lines -Encoding utf8
}
$secret = $null
Write-Host 'New login secret saved on Railway; the website is redeploying. Sign in again once it is up.'
