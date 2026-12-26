@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0.." || exit /b 1
if not "%~2"=="" goto usage
if "%~1"=="" goto check
if /i "%~1"=="--build" goto generate
if /i "%~1"=="--previews" goto generate
:usage
echo Usage: rebuild.cmd [--build or --previews]
popd
exit /b 2

:check
node.exe "scripts\check.cjs" --inputs
set "FM_CHECK_RESULT=%ERRORLEVEL%"
if not "%FM_CHECK_RESULT%"=="0" echo See README.md for the build requirements.
popd
exit /b %FM_CHECK_RESULT%

:generate
node.exe "scripts\check.cjs" --inputs || goto fail
call "scripts\environment.cmd"
if errorlevel 1 goto fail
set "FM_DEST=%FM_ROOT%\work\build-%FM_ID%"
mkdir "%FM_DEST%" || goto fail
set "FM_ARGS=--background --factory-startup --disable-autoexec --offline-mode --python-exit-code 1 --threads 12"
echo Building "%FM_DEST%"
"%FM_EXE%" %FM_ARGS% --python "scripts\test_geometry.py" -- "%FM_DEST%" || goto fail
"%FM_EXE%" %FM_ARGS% --python "scripts\build.py" -- "%FM_DEST%" || goto fail
"%FM_EXE%" %FM_ARGS% "%FM_DEST%\FaceMaker.blend" --python "scripts\verify.py" || goto fail
if /i not "%~1"=="--previews" goto finish
"%FM_EXE%" %FM_ARGS% "%FM_DEST%\FaceMaker.blend" --python "scripts\render.py" || goto fail
call "scripts\contact.cmd" "%FM_DEST%\previews"
if errorlevel 1 goto fail
:finish
echo PASS "%FM_DEST%"
popd
exit /b 0
:fail
echo Build failed. No existing portraits were changed.
popd
exit /b 1
