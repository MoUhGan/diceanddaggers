# Owner-run helper: store the Brevo API key for the live site's email (web service) on
# Railway, then redeploy web. You paste the key; it is hidden and never printed.
#
#   powershell -ExecutionPolicy Bypass -File scripts\railway\set-brevo-key.ps1
#
# Railway blocks SMTP (Gmail) below the Pro plan, so hosted email goes through Brevo's
# HTTPS API. Create the key in Brevo: SMTP & API -> API keys -> Generate a new API key.
$ErrorActionPreference = 'Stop'
$secure = Read-Host -Prompt 'Paste the Brevo API key (input hidden)' -AsSecureString
$plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
  [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
$plain = ($plain -replace '\s', '')
if ($plain -notmatch '^xkeysib-') {
  throw 'A Brevo API key starts with "xkeysib-". (The "xsmtpsib-" SMTP key will not work here.) Nothing was saved.'
}
$tail = $plain.Substring($plain.Length - 6)
$answer = Read-Host -Prompt "The pasted key ends in ...$tail. Save it? (y/n)"
if ($answer -notmatch '^[yY]') { throw 'Nothing was saved.' }
& railway.cmd variables --service web --set "BREVO_API_KEY=$plain" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'railway variables failed' }
$plain = $null
Write-Host 'Brevo key saved on Railway; the website is redeploying.'
