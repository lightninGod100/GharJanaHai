$ErrorActionPreference = 'Stop'
$reviewRepo = Split-Path -Parent $PSScriptRoot
$reviewLogDir = Join-Path $env:USERPROFILE '.gharjanahai'
New-Item -ItemType Directory -Force -Path $reviewLogDir | Out-Null
$reviewLog = Join-Path $reviewLogDir 'magicbricks-review.log'
$env:SUPABASE_URL = [Environment]::GetEnvironmentVariable('SUPABASE_URL', 'User')
$env:SUPABASE_SERVICE_ROLE_KEY = [Environment]::GetEnvironmentVariable('SUPABASE_SERVICE_ROLE_KEY', 'User')
if (-not $env:SUPABASE_URL -or -not $env:SUPABASE_SERVICE_ROLE_KEY) {
  "[$(Get-Date -Format s)] Supabase credentials are unavailable." | Add-Content -LiteralPath $reviewLog
  exit 1
}

Set-Location -LiteralPath $reviewRepo
"[$(Get-Date -Format s)] Starting MagicBricks review scan." | Add-Content -LiteralPath $reviewLog
$ErrorActionPreference = 'Continue'
& node --no-warnings --experimental-strip-types scripts/sync-reddit-photos.ts --report-magicbricks-review --limit=100 2>&1 |
  ForEach-Object { $_.ToString() } | Add-Content -LiteralPath $reviewLog
$reviewExit = $LASTEXITCODE
"[$(Get-Date -Format s)] Scan exited with code $reviewExit." | Add-Content -LiteralPath $reviewLog
exit $reviewExit
