@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
node.exe "scripts\check.cjs" --model || goto fail
set "FM_HOME=%CD%\studio\index.html"
set "FM_EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%FM_EDGE%" set "FM_EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not exist "%FM_EDGE%" set "FM_EDGE=%LOCALAPPDATA%\Microsoft\Edge\Application\msedge.exe"
set "FM_PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
"%FM_PS%" -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $app='--app='+([uri]$env:FM_HOME).AbsoluteUri; if(!(Test-Path -LiteralPath $env:FM_EDGE -PathType Leaf)){exit 1}; Start-Process -FilePath $env:FM_EDGE -ArgumentList $app"
if not errorlevel 1 goto ok
start "" "%FM_HOME%"
if errorlevel 1 goto fail
:ok
popd
exit /b 0
:fail
echo FaceMaker could not start. See README.md.
pause
popd
exit /b 1
