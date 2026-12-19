@echo off
chcp 65001 >nul
setlocal
set "HERE=%~dp0"
if not exist "%HERE%index.html" (
  echo 找不到 index.html，请确认本文件与 index.html 在同一个文件夹。
  pause
  exit /b 1
)
start "" "%HERE%index.html"
endlocal
