@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Issue-Key.ps1" -Trial %*
if errorlevel 1 pause
