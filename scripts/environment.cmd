@echo off
rem Called from the project root with local environment scope.
set "FM_ROOT=%CD%"
set "FM_EXE=%FM_ROOT%\.runtime\blender-4.5.18-windows-x64\blender.exe"
if defined FM_BLENDER set "FM_EXE=%FM_BLENDER%"
set "FM_PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
"%FM_PS%" -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; if((Get-FileHash -LiteralPath $env:FM_EXE -Algorithm SHA256).Hash -ne '8959B9801E03F57181DF777B851119C82259820BC765E43754BFFB0468B4254F'){throw 'Unexpected Blender executable. Launch cancelled.'}"
if errorlevel 1 exit /b 1
set "FM_ID=%RANDOM%-%RANDOM%-%RANDOM%"
set "FM_LOCAL=%FM_ROOT%\work\session-%FM_ID%"
mkdir "%FM_LOCAL%" || exit /b 1
for %%D in (config scripts extensions cache datafiles tmp) do mkdir "%FM_LOCAL%\%%D" || exit /b 1
set "BLENDER_USER_RESOURCES=%FM_LOCAL%"
set "BLENDER_USER_CONFIG=%FM_LOCAL%\config"
set "BLENDER_USER_SCRIPTS=%FM_LOCAL%\scripts"
set "BLENDER_USER_EXTENSIONS=%FM_LOCAL%\extensions"
set "BLENDER_USER_CACHE=%FM_LOCAL%\cache"
set "BLENDER_USER_DATAFILES=%FM_LOCAL%\datafiles"
set "TEMP=%FM_LOCAL%\tmp"
set "TMP=%TEMP%"
set "PYTHONDONTWRITEBYTECODE=1"
set "PYTHONUTF8=1"
exit /b 0
