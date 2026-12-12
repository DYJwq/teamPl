@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul
cd /d "%~dp0"

title TeamPl

echo ==============================================
echo   TeamPl 团队协作与文件共享平台 一键启动
echo ==============================================

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js，请先安装 Node.js v22.5 及以上版本。
  pause
  exit /b 1
)

if not exist node_modules (
  echo [信息] 首次运行，正在安装依赖...
  call npm install
  if errorlevel 1 (
    echo [错误] 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)

rem 读取端口（默认 3000）
set "PORT=3000"
for /f "usebackq tokens=2 delims==" %%A in (`findstr /b /c:"port=" config.ini`) do set "PORT=%%A"
if not defined PORT set "PORT=3000"

rem 可选 ngrok 外网穿透
set "NGROK_ON=0"
findstr /b /c:"enabled=true" config.ini >nul 2>&1 && set "NGROK_ON=1"
if "!NGROK_ON!"=="1" (
  where ngrok >nul 2>nul
  if not errorlevel 1 (
    echo [信息] 检测到 ngrok，启动外网穿透到端口 !PORT! ...
    start "TeamPl-ngrok" ngrok http !PORT!
  ) else (
    echo [信息] config.ini 已启用 ngrok，但未找到 ngrok 命令，已跳过（可 npm i @ngrok/ngrok）。
  )
)

echo [信息] 正在启动服务（端口 !PORT!）...
node --disable-warning=ExperimentalWarning server.js

pause
