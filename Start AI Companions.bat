@echo off
title AI Virtual Companions
cd /d "%~dp0"
echo Starting AI Virtual Companions... keep this window open while you use the app.
start "" cmd /c "timeout /t 8 >nul & start http://127.0.0.1:5173"
call npm run dev
pause
