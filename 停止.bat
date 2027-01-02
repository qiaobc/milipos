@echo off
chcp 65001 >nul
title 零售系统 V1.0.0 - 停止
cd /d "%~dp0backend-nestjs"

set APP_PORT=54619
for /f "tokens=2 delims==" %%a in ('findstr /b "PORT=" .env') do set APP_PORT=%%a

echo 正在查找占用 %APP_PORT% 端口、且由本目录 node 进程提供的服务 ...
for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":%APP_PORT%" ^| findstr "LISTENING"') do (
  echo 结束进程 PID=%%p
  taskkill /f /pid %%p >nul 2>&1
)
echo 已停止。
timeout /t 2 >nul
