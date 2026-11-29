# Antigravity Mini — Windows PC Bridge Launcher
param(
  [string]$AuthKey = $env:AUTH_KEY,
  [string]$Workspace = (Get-Location).Path,
  [int]$Port = 8766
)

if (-not $AuthKey) {
  Write-Host "AUTH_KEY を入力してください（iPad側の設定と同じ値）:" -ForegroundColor Yellow
  $AuthKey = Read-Host
}

$env:AUTH_KEY = $AuthKey
$env:WORKSPACE_DIR = $Workspace

Write-Host ""
Write-Host "Antigravity Mini Bridge を起動します..." -ForegroundColor Cyan
Write-Host "  Local URL:  http://127.0.0.1:$Port"
Write-Host "  Workspace:  $Workspace"
Write-Host ""
Write-Host "別のPowerShellで以下を実行すると、iPadから接続できるHTTPS URLが発行されます:" -ForegroundColor Green
Write-Host "  .\cloudflared.exe tunnel --url http://127.0.0.1:$Port"
Write-Host ""

Set-Location $PSScriptRoot
python -m uvicorn bridge:app --host 127.0.0.1 --port $Port
