@echo off
cd /d "%~dp0"
title TN Leads Automation (IST 08:00 / 20:00)
:loop
if exist dist\server.cjs (
  node dist\server.cjs
) else (
  node src\server.js
)
echo.
echo Server stopped. Restarting in 10 seconds...
timeout /t 10 /nobreak >nul
goto loop
