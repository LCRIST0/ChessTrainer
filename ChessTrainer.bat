@echo off
rem Double-click to start ChessTrainer. Keep this window open while you use the app.
title ChessTrainer
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org and try again.
  pause
  exit /b 1
)

if not exist node_modules (
  echo First run: installing dependencies. This takes a minute...
  call npm install
  if errorlevel 1 (
    echo npm install failed. See the messages above.
    pause
    exit /b 1
  )
)

echo Starting ChessTrainer at http://localhost:5173 ...
echo Your browser opens by itself. Close this window to stop the app.
echo.
call npm run app

echo.
echo ChessTrainer stopped. If it says port 5173 is in use, close the other window that runs the app or "npm run dev".
pause
