@echo off
chcp 65001 >nul
title jsh-pos backend

rem ============================================================
rem  Retail POS backend launcher
rem  Double-click to start. Close the window to stop.
rem  Port comes from .env (PORT=54619).
rem ============================================================

cd /d "%~dp0"

set "NODE_EXE="
if exist "C:\Program Files\nodejs\node.exe" set "NODE_EXE=C:\Program Files\nodejs\node.exe"
if not defined NODE_EXE if exist "C:\Program Files (x86)\nodejs\node.exe" set "NODE_EXE=C:\Program Files (x86)\nodejs\node.exe"
if not defined NODE_EXE for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%i"
if not defined NODE_EXE if exist "C:\Users\jucai2013\AppData\Local\Doubao\User Data\sandbox_runtime\bases\443d029cf52a32ab98529bf54f395ce1\node\node.exe" set "NODE_EXE=C:\Users\jucai2013\AppData\Local\Doubao\User Data\sandbox_runtime\bases\443d029cf52a32ab98529bf54f395ce1\node\node.exe"

if not defined NODE_EXE (
  echo [ERROR] node.exe not found. Install Node.js 18+ or edit NODE_EXE in this file.
  pause
  exit /b 1
)

if not exist "dist\main.js" (
  echo [ERROR] dist\main.js not found. Run: node node_modules\typescript\bin\tsc -p tsconfig.json
  pause
  exit /b 1
)

echo [jsh-pos] node = %NODE_EXE%
echo [jsh-pos] starting backend ...
"%NODE_EXE%" dist\main.js

echo.
echo [jsh-pos] backend exited. Press any key to close.
pause >nul
