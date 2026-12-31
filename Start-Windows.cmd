@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
set "NODE_OPTIONS="
set "NODE_PATH="
set "NAME=node-v24.24.0-win-x64"
set "NODE=.nail\%NAME%"
if /i "%PROCESSOR_ARCHITECTURE%"=="AMD64" goto supported
if /i "%PROCESSOR_ARCHITEW6432%"=="AMD64" goto supported
echo This launcher requires Windows x64.
goto failed
:supported
if exist "%NODE%\node.exe" if exist "%NODE%\node_modules\npm\bin\npm-cli.js" goto ready
echo Preparing local Node.js. Please stay online...
if not exist ".nail" mkdir ".nail" || goto failed
set "TEMP_ZIP=.nail\%NAME%-%RANDOM%.zip"
curl.exe --proto "=https" --proto-redir "=https" -fL --retry 4 --connect-timeout 30 --max-time 1200 "https://nodejs.org/dist/v24.24.0/%NAME%.zip" -o "%TEMP_ZIP%" || goto failed
powershell.exe -NoProfile -NonInteractive -Command "if ((Get-FileHash -LiteralPath $env:TEMP_ZIP -Algorithm SHA256 -ErrorAction Stop).Hash -ne '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc') { exit 1 }" || goto failed
tar.exe -xf "%TEMP_ZIP%" -C .nail || goto failed
del "%TEMP_ZIP%"
:ready
"%NODE%\node.exe" scripts\oneclick.mjs %*
if errorlevel 1 goto failed
popd
exit /b 0
:failed
echo Launch failed. Check the messages above, then try again.
if "%CI%"=="" pause
popd
exit /b 1
