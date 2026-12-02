@echo off
setlocal
cd /d "%~dp0"
if not exist node_modules\electron\dist\electron.exe (
  echo Installing pinned Electron and packaging dependencies. Internet required...
  call npm.cmd install --no-audit --no-fund --package-lock=false
  if errorlevel 1 goto failed
)
call npm.cmd start
if errorlevel 1 goto failed
exit /b 0
:failed
echo.
echo Could not start GumballZ TikTok Shop Manager. See the error above.
pause
exit /b 1
