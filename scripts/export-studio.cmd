@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0.." || exit /b 1
if not "%~2"=="" goto usage
if "%~1"=="" goto check
if /i "%~1"=="--export" goto generate
:usage
echo Usage: export-studio.cmd [--export]
popd
exit /b 2

:check
node.exe "scripts\check.cjs" --model
set "FM_CHECK_RESULT=%ERRORLEVEL%"
popd
exit /b %FM_CHECK_RESULT%

:generate
if exist "studio\model.js" (
    echo Existing studio\model.js preserved. Check it with node scripts/check.cjs --model.
    goto fail
)
node.exe "scripts\check.cjs" --inputs || goto fail
call "scripts\environment.cmd"
if errorlevel 1 goto fail
set "FM_ARGS=--background --factory-startup --disable-autoexec --offline-mode --python-exit-code 1 --threads 12"
"%FM_EXE%" %FM_ARGS% --python "scripts\test_geometry.py" -- "%FM_LOCAL%" || goto fail
"%FM_EXE%" %FM_ARGS% --python "scripts\export_studio.py" -- "%FM_LOCAL%" || goto fail
"%FM_EXE%" %FM_ARGS% "%FM_LOCAL%\FaceMaker.blend" --python "scripts\verify.py" || goto fail
node.exe "scripts\check.cjs" --install "work\session-%FM_ID%" || goto fail
popd
exit /b 0
:fail
echo Studio export stopped. See README.md.
popd
exit /b 1
