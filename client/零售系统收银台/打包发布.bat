@echo off
setlocal
cd /d "%~dp0"

rem Pack launcher (keep this file ASCII-only: Chinese text in .bat files gets
rem mis-decoded by cmd.exe under the GBK codepage and turns into bogus commands).
rem All real logic and Chinese output live in _pack.py (Python prints Chinese fine).

set "PY=C:\Users\Linyi2023\.workbuddy\binaries\python\versions\3.13.12\python.exe"
if not exist "%PY%" set "PY=python"

"%PY%" "%~dp0_pack.py" %*

echo.
pause
