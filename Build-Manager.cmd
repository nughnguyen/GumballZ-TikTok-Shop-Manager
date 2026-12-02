@echo off
setlocal
cd /d "%~dp0"
if not exist node_modules\electron\dist\electron.exe (
  echo Installing pinned Electron and packaging dependencies. Internet required...
  call npm.cmd install --no-audit --no-fund --package-lock=false
  if errorlevel 1 goto failed
)
call npm.cmd run dist
if errorlevel 1 goto failed
echo Installer created under dist.
pause
exit /b 0
:failed
echo.
echo Build failed. See the error above.
pause
exit /b 1
