@echo off
setlocal
title MiLi Retail - Database

rem ============================================================
rem  Start the project MySQL in this window (keep it open).
rem  Run this BEFORE the backend.
rem
rem  PURE ASCII on purpose: cmd.exe mis-parses non-ASCII batch
rem  files when the active code page does not match the file
rem  encoding (936 vs 65001), splitting lines and executing
rem  fragments of comments as commands.
rem
rem  Override the location with env vars:
rem    set MILI_MYSQLD=C:\mysql\bin\mysqld.exe
rem    set MILI_MYINI=C:\mysql\my.ini
rem ============================================================

if not defined MILI_MYSQLD set "MILI_MYSQLD=D:\BtSoft\mysql\MySQL5.7\bin\mysqld.exe"
if not defined MILI_MYINI set "MILI_MYINI=D:\mysql-jsh\my-jsh.ini"

if not exist "%MILI_MYSQLD%" (
  echo [error] mysqld.exe not found: %MILI_MYSQLD%
  echo         set MILI_MYSQLD to your mysqld.exe path, for example:
  echo         setx MILI_MYSQLD "C:\mysql\bin\mysqld.exe"
  pause
  exit /b 1
)
if not exist "%MILI_MYINI%" (
  echo [error] my.ini not found: %MILI_MYINI%
  echo         set MILI_MYINI to your my.ini path, for example:
  echo         setx MILI_MYINI "C:\mysql\my.ini"
  pause
  exit /b 1
)

rem switch to the my.ini folder so relative paths (datadir, logs) resolve
for %%I in ("%MILI_MYINI%") do cd /d "%%~dpI"

echo [db] starting MySQL ...
"%MILI_MYSQLD%" --defaults-file="%MILI_MYINI%" --console

echo.
echo [db] MySQL exited. Press any key to close.
pause >nul
