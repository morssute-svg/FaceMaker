@echo off
setlocal EnableExtensions DisableDelayedExpansion
if /i "%~1"=="--test" goto test
set "FM_TEXTURE_INPUT=%~1"
set "FM_TEXTURE_EXTRA=%~2"
if not "%~3"=="" set "FM_TEXTURE_EXTRA=1"
start "" /min "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -STA -NonInteractive -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File "%~dp0refine\texture.ps1"
exit /b %errorlevel%

:test
set "FM_TEXTURE_INPUT=%~2"
set "FM_TEXTURE_EXTRA=%~3"
if not "%~4"=="" set "FM_TEXTURE_EXTRA=1"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -STA -NonInteractive -ExecutionPolicy RemoteSigned -File "%~dp0refine\texture.ps1" -Headless
exit /b %errorlevel%
