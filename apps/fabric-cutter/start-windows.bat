@echo off
title Fabric cutter
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get the LTS version from https://nodejs.org, then run this again.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Installing, first time only...
  call npm install
)
echo Keep this window open while you use the app.
start "" /min cmd /c "ping -n 4 127.0.0.1 >nul & start http://localhost:5180"
node tools\serve.mjs
pause
