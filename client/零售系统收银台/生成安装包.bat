@echo off
setlocal
cd /d "%~dp0"

rem Build the EXE installer only (Inno Setup, with license page).
rem ASCII-only launcher; logic and Chinese output live in _pack.py.

set "PY=C:\Users\Linyi2023\.workbuddy\binaries\python\versions\3.13.12\python.exe"
if not exist "%PY%" set "PY=python"

"%PY%" "%~dp0_pack.py" --exe

echo.
pause
