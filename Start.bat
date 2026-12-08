@echo off
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0local-server.ps1" Start %*
if errorlevel 1 (
    pause
    exit /b 1
)
