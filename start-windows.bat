@echo off
setlocal
cd /d "%~dp0"
title VAZ-2105 Workshop

where node >nul 2>nul
if errorlevel 1 goto missing_node
where npm >nul 2>nul
if errorlevel 1 goto missing_npm

node -e "if (Number(process.versions.node.split('.')[0]) < 18) process.exit(1)"
if errorlevel 1 goto old_node

if not exist "node_modules\three\package.json" (
  echo First run: installing project dependencies. Internet is required once.
  call npm install
  if errorlevel 1 goto install_failed
)

start "" /b powershell.exe -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://localhost:3000'"
echo Starting the local app. Keep this window open while using it.
call npm start
echo.
echo The server has stopped.
pause
exit /b 0

:missing_node
echo Node.js was not found. Install Node.js 18 or newer, then try again.
goto failed

:missing_npm
echo npm was not found. Reinstall Node.js and make sure npm is included.
goto failed

:old_node
echo This project requires Node.js 18 or newer.
goto failed

:install_failed
echo Dependency installation failed. Check your internet connection and try again.
goto failed

:failed
echo.
pause
exit /b 1
