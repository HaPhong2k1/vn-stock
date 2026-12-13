@echo off
rem Chạy server SSI Hoàn Kiếm và tự khởi động lại nếu bị dừng. Được Task Scheduler gọi khi máy khởi động.
chcp 65001 >nul
set "HERE=%~dp0"
cd /d "%HERE%..\..\server"
if not exist "%HERE%logs" mkdir "%HERE%logs"

:loop
rem Nhật ký quá 20 MB thì đổi tên thành server.old.log (giữ 1 bản cũ)
for %%F in ("%HERE%logs\server.log") do if %%~zF GTR 20000000 move /y "%HERE%logs\server.log" "%HERE%logs\server.old.log" >nul
echo [%date% %time%] Khoi dong server >> "%HERE%logs\server.log"
node --max-old-space-size=1024 --env-file="%HERE%.env" src\index.js >> "%HERE%logs\server.log" 2>&1
echo [%date% %time%] Server dung (ma %errorlevel%), khoi dong lai sau 5 giay >> "%HERE%logs\server.log"
rem "timeout" không chạy được khi không có cửa sổ (chạy nền) => dùng ping để chờ 5 giây
ping -n 6 127.0.0.1 >nul
goto loop
