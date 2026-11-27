@echo off
setlocal DisableDelayedExpansion
set "workspace=%~1"
if not defined workspace set "workspace=%USERPROFILE%"
"%~dp0runtime\windows-x86_64\node.exe" "%~dp0agent.mjs" "%workspace%"
set "status=%ERRORLEVEL%"
if not "%USBAGENT_NO_PAUSE%"=="1" pause
exit /b %status%
