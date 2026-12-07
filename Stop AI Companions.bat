@echo off
rem Stops AI Virtual Companions when it runs in the background.
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:":4310 .*LISTENING" /c:":5173 .*LISTENING"') do taskkill /PID %%p /T /F >nul 2>&1
echo AI Virtual Companions stopped.
timeout /t 2 >nul
