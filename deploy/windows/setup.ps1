# Cài đặt server SSI Hoàn Kiếm trên máy Windows ở chi nhánh (chạy 1 lần; chạy lại được nếu cần).
# Cách chạy: chuột phải PowerShell > "Run as administrator", rồi:
#   cd C:\ssi-hoankiem
#   powershell -ExecutionPolicy Bypass -File deploy\windows\setup.ps1
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Resolve-Path (Join-Path $Here '..\..')
$EnvFile = Join-Path $Here '.env'
$TaskName = 'SSI-HoanKiem-Web'
function Step($t) { Write-Host "`n=== $t ===" -ForegroundColor Cyan }
function Fail($t) { Write-Host "LỖI: $t" -ForegroundColor Red; exit 1 }

# 0. Quyền quản trị
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Fail 'Hãy mở PowerShell bằng "Run as administrator" rồi chạy lại.' }

# 1. Node.js
Step '1. Kiểm tra Node.js'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Fail 'Chưa cài Node.js. Tải bản LTS (22.x) tại https://nodejs.org, cài xong mở lại PowerShell.' }
$ver = (node -v).TrimStart('v'); $major = [int]$ver.Split('.')[0]; $minor = [int]$ver.Split('.')[1]
if ($major -lt 20 -or ($major -eq 20 -and $minor -lt 6)) { Fail "Node.js $ver quá cũ, cần bản 22 LTS." }
Write-Host "Node.js $ver - OK"

# 2. File cấu hình .env
Step '2. File cấu hình .env'
if (-not (Test-Path $EnvFile)) {
  Copy-Item (Join-Path $Here 'env.example') $EnvFile
  Write-Host 'Đã tạo deploy\windows\.env — Notepad sẽ mở ra: điền DATABASE_URL và ADMIN_PASSWORD (chép từ Render), lưu lại rồi chạy lại script này.' -ForegroundColor Yellow
  Start-Process notepad $EnvFile
  exit 0
}
$envText = Get-Content $EnvFile -Raw
$db = [regex]::Match($envText, '(?m)^DATABASE_URL=(.+)$').Groups[1].Value.Trim()
if (-not $db) { Fail 'Chưa điền DATABASE_URL trong deploy\windows\.env' }
if (-not [regex]::IsMatch($envText, '(?m)^ADMIN_PASSWORD=.+$')) { Fail 'Chưa điền ADMIN_PASSWORD trong deploy\windows\.env' }
# Chỉ tài khoản quản trị & SYSTEM đọc được file .env (chứa mật khẩu)
icacls $EnvFile /inheritance:r /grant:r "Administrators:F" "SYSTEM:F" | Out-Null
Write-Host '.env - OK (đã khoá quyền đọc)'

# 3. Kiểm tra mạng ra ngoài (mạng công ty có thể chặn)
Step '3. Kiểm tra kết nối mạng'
$dbHost = ([regex]::Match($db, '@([^/:?]+)')).Groups[1].Value
$checks = @(
  @{ n = 'Database Neon'; h = $dbHost; p = 5432 },
  @{ n = 'Dữ liệu bảng giá VPS'; h = 'bgdatafeed.vps.com.vn'; p = 443 },
  @{ n = 'Dữ liệu nến DNSE'; h = 'services.entrade.com.vn'; p = 443 },
  @{ n = 'Cloudflare'; h = 'region1.v2.argotunnel.com'; p = 7844 }
)
$bad = 0
foreach ($c in $checks) {
  $ok = (Test-NetConnection $c.h -Port $c.p -WarningAction SilentlyContinue).TcpTestSucceeded
  if ($ok) { Write-Host "$($c.n) ($($c.h):$($c.p)) - OK" } else { Write-Host "$($c.n) ($($c.h):$($c.p)) - BỊ CHẶN" -ForegroundColor Red; $bad++ }
}
if ($bad) { Write-Host 'Có kết nối bị chặn: nhờ IT mở chiều ra (outbound) cho các địa chỉ trên. Cloudflare cổng 7844 bị chặn thì tunnel vẫn tự chuyển sang cổng 443.' -ForegroundColor Yellow }

# 4. Cài thư viện & build giao diện
Step '4. Cài thư viện và build giao diện (vài phút)'
Push-Location $Root
try {
  npm ci --prefix server --omit=dev; if ($LASTEXITCODE) { Fail 'npm ci (server) lỗi' }
  npm ci --prefix web; if ($LASTEXITCODE) { Fail 'npm ci (web) lỗi' }
  npm run build --prefix web; if ($LASTEXITCODE) { Fail 'build giao diện lỗi' }
} finally { Pop-Location }

# 5. Không cho máy ngủ / ngủ đông khi cắm điện
Step '5. Tắt chế độ ngủ'
powercfg /change standby-timeout-ac 0; powercfg /change hibernate-timeout-ac 0; powercfg /hibernate off
Write-Host 'Đã tắt Sleep/Hibernate khi cắm điện'

# 6. Tạo tác vụ tự chạy khi máy khởi động (không cần đăng nhập Windows)
Step '6. Tự khởi động cùng Windows'
$bat = Join-Path $Here 'start.bat'
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$bat`"" -WorkingDirectory $Here
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*src\index.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
Start-ScheduledTask -TaskName $TaskName
Write-Host "Đã tạo tác vụ '$TaskName' và khởi động server"

# 7. Kiểm tra server
Step '7. Kiểm tra server'
$up = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep 2
  try { $r = Invoke-WebRequest 'http://127.0.0.1:8080/api/health' -UseBasicParsing -TimeoutSec 3; if ($r.StatusCode -eq 200) { $up = $true; break } } catch {}
}
if ($up) {
  Write-Host 'Server đang chạy: mở http://127.0.0.1:8080 trên máy này để thử.' -ForegroundColor Green
  Write-Host 'Tiếp theo: cài Cloudflare Tunnel theo deploy\windows\HUONG-DAN.md (Bước 4).'
} else {
  Write-Host "Server chưa chạy. Xem nhật ký: $Here\logs\server.log" -ForegroundColor Red
}
