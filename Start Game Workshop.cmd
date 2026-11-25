@echo off
rem Opens Game Workshop from this folder (development build in out\).
cd /d "%~dp0"
if not exist "out\main\index.js" (
  echo First run: building Game Workshop...
  call npm run build || (pause & exit /b 1)
)
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
