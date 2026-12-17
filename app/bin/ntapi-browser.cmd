@echo off
rem ntapi-browser - read a page from the tab handed to NTAPI (read-only).
setlocal
set "APP=%~dp0.."
if exist "%APP%\node_modules\electron\dist\electron.exe" (
  set "ELECTRON_RUN_AS_NODE=1"
  "%APP%\node_modules\electron\dist\electron.exe" "%APP%\scripts\browser-cli.js" %*
  exit /b %ERRORLEVEL%
)
node "%APP%\scripts\browser-cli.js" %*
