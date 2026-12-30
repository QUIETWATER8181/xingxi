@echo off
chcp 65001 >nul
setlocal
set "HERE=%~dp0"
if not exist "%HERE%dist\index.html" (
  echo 找不到 dist\index.html，请先运行 tools\build.ps1 构建。
  pause
  exit /b 1
)
start "" "%HERE%dist\index.html"
endlocal
