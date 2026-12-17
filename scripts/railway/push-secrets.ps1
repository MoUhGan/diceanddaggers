# Owner-run helper: copy the optional game-api secrets (AI keys, invite-code key) from the
# local secrets file to the Railway game-api service, then redeploy it.
#
#   powershell -ExecutionPolicy Bypass -File scripts\railway\push-secrets.ps1
#
# Values are read from C:\vtt-data\secrets\railway\game-api-secrets.env and never printed.
# Requires the Railway CLI signed in (railway.cmd login) and linked to the project.
$ErrorActionPreference = 'Stop'
$file = 'C:\vtt-data\secrets\railway\game-api-secrets.env'
$wanted = @('OPENAI_API_KEY', 'ELEVENLABS_API_KEY', 'INVITE_CODE_KEY')

$sets = @()
foreach ($line in Get-Content $file) {
  if ($line -notmatch '^([A-Z_]+)=(.*)$') { continue }
  $name = $Matches[1]
  $value = $Matches[2].Trim().Trim("'")
  if ($wanted -contains $name -and $value) {
    $sets += '--set'
    $sets += "$name=$value"
    Write-Host "Found $name"
  }
}
if ($sets.Count -eq 0) { throw "No keys found in $file" }

& railway.cmd variables --service game-api @sets | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'railway variables failed' }
Write-Host 'Keys saved on Railway; game-api is redeploying.'
