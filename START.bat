@echo off
echo.
echo  ==========================================
echo    Science PPT Generator - Starting...
echo  ==========================================
echo.

cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo  ERROR: Node.js not found!
  echo  Please install Node.js from https://nodejs.org
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo  Installing dependencies...
  npm install
  echo.
)

echo  Starting server...
echo  Opening browser at http://localhost:3847
echo.
echo  Press Ctrl+C to stop the server.
echo.

start "" "http://localhost:3847"
node server.mjs

pause
