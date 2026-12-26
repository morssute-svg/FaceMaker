@echo off
setlocal EnableExtensions DisableDelayedExpansion
if /i "%~1"=="--test" goto test
set "FM_RENDER_INPUT=%~1"
set "FM_RENDER_EXTRA=%~2"
start "" /min "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -STA -NonInteractive -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File "%~dp0refine\run.ps1"
exit /b %errorlevel%

:test
set "FM_RENDER_INPUT=%~2"
set "FM_RENDER_EXTRA=%~3"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -STA -NonInteractive -ExecutionPolicy RemoteSigned -File "%~dp0refine\run.ps1" -Headless
exit /b %errorlevel%
