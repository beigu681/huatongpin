@echo off
cd /d "%~dp0"
set "NODE_EXE=node"
where node >nul 2>nul
if not errorlevel 1 goto run
set "NODE_EXE=%USERPROFILE%\desktop\nodejs\node.exe"
if exist "%NODE_EXE%" goto run
set "NODE_EXE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if exist "%NODE_EXE%" goto run
echo Node.js 18+ was not found. Install it from https://nodejs.org/ or deploy this folder to Render.
pause
exit /b 1
:run
echo.
echo Huatongpin is starting at http://localhost:8790
echo Press Ctrl+C to stop.
echo.
"%NODE_EXE%" server.js
echo.
echo Server stopped. Press any key to close.
pause >nul
