@echo off
setlocal
set "base=%~dp0.."
"%base%\runtime\windows-x86_64\node.exe" "%~dp0watch.mjs" disable
pause
