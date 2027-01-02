@echo off
setlocal
title MiLi Retail - Start

rem ============================================================
rem  One-click start: bring up local MySQL if it is not running,
rem  install dependencies, compile, then run the backend.
rem
rem  This file is kept PURE ASCII on purpose. cmd.exe mis-parses
rem  batch files that contain non-ASCII text when the active code
rem  page does not match the file encoding (936 vs 65001): it
rem  splits lines and runs fragments of comments as commands.
rem  Chinese instructions live in README.md instead.
rem
rem  MySQL location is NOT hard-coded for other machines:
rem    set MILI_MYSQLD=C:\mysql\bin\mysqld.exe
rem    set MILI_MYINI=C:\mysql\my.ini
rem  Defaults below match the author's dev machine.
rem ============================================================

cd /d "%~dp0backend-nestjs"

if not defined MILI_MYSQLD set "MILI_MYSQLD=D:\BtSoft\mysql\MySQL5.7\bin\mysqld.exe"
if not defined MILI_MYINI set "MILI_MYINI=D:\mysql-jsh\my-jsh.ini"

set APP_PORT=54619
if exist ".env" for /f "tokens=2 delims==" %%a in ('findstr /b "PORT=" .env') do set APP_PORT=%%a
set DB_PORT=3306
if exist ".env" for /f "tokens=2 delims==" %%a in ('findstr /b "DB_PORT=" .env') do set DB_PORT=%%a

netstat -ano | findstr ":%DB_PORT%" | findstr "LISTENING" >nul
if errorlevel 1 (
  if exist "%MILI_MYINI%" (
    if exist "%MILI_MYSQLD%" (
      echo [db] starting MySQL on port %DB_PORT% ...
      start "" /b "%MILI_MYSQLD%" --defaults-file="%MILI_MYINI%"
      timeout /t 6 >nul
    ) else (
      echo [db] mysqld.exe not found: %MILI_MYSQLD%
      echo [db] set MILI_MYSQLD if you want it started automatically.
    )
  ) else (
    echo [db] my.ini not found: %MILI_MYINI%
    echo [db] set MILI_MYINI if you want it started automatically.
  )
)

if not exist ".env" (
  echo [error] backend-nestjs\.env is missing.
  echo         copy .env.example .env  then edit DB password and JWT_SECRET.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/2] installing dependencies, first run takes about 1-3 minutes ...
  call npm ci
  if errorlevel 1 (
    echo [error] npm ci failed. Check Node.js installation and network.
    pause
    exit /b 1
  )
)

if not exist "dist\main.js" (
  echo [2/2] compiling ...
  call npx tsc -p tsconfig.json
)

echo.
echo Backend URL  : http://localhost:%APP_PORT%/
echo Default user : admin / 123456   (change it after first login)
echo Stop service : close this window
echo.
node dist\main.js
pause
