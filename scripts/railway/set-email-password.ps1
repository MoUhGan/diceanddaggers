# Owner-run helper: store the Gmail APP PASSWORD for the live site's email (web service)
# on Railway, then redeploy web. You type the password; it is hidden and never printed.
#
#   powershell -ExecutionPolicy Bypass -File scripts\railway\set-email-password.ps1
#
# Use a Google "app password" (Google Account -> Security -> 2-Step Verification ->
# App passwords), NOT your normal Gmail password: Gmail rejects normal passwords here.
$ErrorActionPreference = 'Stop'
$secure = Read-Host -Prompt 'Paste the 16-letter Gmail app password (input hidden)' -AsSecureString
$plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
  [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
$plain = ($plain -replace '\s', '')
if ($plain.Length -ne 16) {
  throw "That is $($plain.Length) characters; a Gmail app password is 16 letters. Nothing was saved."
}
& railway.cmd variables --service web --set "SMTP_PASSWORD=$plain" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'railway variables failed' }
$plain = $null
Write-Host 'Email password saved on Railway; the website is redeploying.'
