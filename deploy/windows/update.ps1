# Cập nhật server lên bản mới nhất trên GitHub (thay cho "Deploy latest commit" của Render).
# Chạy bằng PowerShell "Run as administrator":
#   cd C:\ssi-hoankiem
#   powershell -ExecutionPolicy Bypass -File deploy\windows\update.ps1
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Resolve-Path (Join-Path $Here '..\..')
$TaskName = 'SSI-HoanKiem-Web'
Push-Location $Root
try {
  Write-Host '=== Tải bản mới từ GitHub ===' -ForegroundColor Cyan
  git pull --ff-only; if ($LASTEXITCODE) { throw 'git pull lỗi (có file bị sửa tay trên máy này?)' }
  Write-Host '=== Cài thư viện & build ===' -ForegroundColor Cyan
  npm ci --prefix server --omit=dev; if ($LASTEXITCODE) { throw 'npm ci (server) lỗi' }
  npm ci --prefix web; if ($LASTEXITCODE) { throw 'npm ci (web) lỗi' }
  npm run build --prefix web; if ($LASTEXITCODE) { throw 'build giao diện lỗi' }
} finally { Pop-Location }

Write-Host '=== Khởi động lại server ===' -ForegroundColor Cyan
# Dừng node đang chạy: start.bat sẽ tự chạy lại bản mới sau 5 giây
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*src\index.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
if ((Get-ScheduledTask -TaskName $TaskName).State -ne 'Running') { Start-ScheduledTask -TaskName $TaskName }
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep 2
  try { if ((Invoke-WebRequest 'http://127.0.0.1:8080/api/health' -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200) { Write-Host 'Đã cập nhật xong, server đang chạy.' -ForegroundColor Green; exit 0 } } catch {}
}
Write-Host "Server chưa chạy lại. Xem nhật ký: $Here\logs\server.log" -ForegroundColor Red
