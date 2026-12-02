@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Issue-Key.ps1" -Test %*
if errorlevel 1 pause
