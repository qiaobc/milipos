@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

rem silent = called by other scripts (e.g. the pack script): no pause at the end,
rem so the outer flow is not blocked. NOTE: keep this file ASCII-only, Chinese
rem comments here get mis-decoded by cmd.exe under the GBK codepage.
set "SILENT="
if /i "%~1"=="silent" set "SILENT=1"

echo ================================================
echo  MiLiCashier build (Release / win-x64)
echo  Output: .\dist\<exe name>.exe
echo ================================================
echo.

set "DOTNET=C:\Users\Linyi2023\.dotnet\dotnet.exe"
if not exist "%DOTNET%" set "DOTNET=dotnet"

rem IMPORTANT: must clear the publish folder first.
rem Incremental publish sometimes copies ONLY the exe and drops appsettings.json
rem plus the native dlls -> the output exe crashes on start (missing dll).
set "SRC=bin\Release\net8.0-windows\win-x64\publish"
if exist "%SRC%" rd /s /q "%SRC%"

"%DOTNET%" publish -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:EnableCompressionInSingleFile=true
if errorlevel 1 (
  echo.
  echo [BUILD FAILED] See errors above.
  echo If 'dotnet' was not found, install .NET 8 SDK from https://dot.net
  pause
  exit /b 1
)

if exist "dist" rd /s /q "dist"
mkdir "dist"
robocopy "%SRC%" "dist" /E /NFL /NDL /NJH /NJS >nul
del /q "dist\*.pdb" 2>nul
del /q "dist\mili_cashier.db" 2>nul

rem Sanity check: the deploy folder must contain the exe + appsettings.json
rem (single-file publish embeds the native dlls; the old 8-file list no longer applies)
set "MISSING="
for %%F in (appsettings.json) do if not exist "dist\%%F" echo [WARNING] dist is missing %%F & set "MISSING=1"
if not exist "dist\*.exe" echo [WARNING] dist has no exe & set "MISSING=1"
if defined MISSING (
  echo.
  echo [WARNING] Do NOT deploy this build - please re-run this script.
  echo.
) else (
  echo [CHECK] dist is complete: exe + appsettings.json
)

echo.
echo [DONE] Run:  dist\米粒掌柜收银台.exe
echo.
echo [NOTE] 1) Deploy the WHOLE dist folder, not just the exe.
echo        2) This WPF app needs the bundled dlls (e_sqlite3 / wpfgfx / ...).
echo        3) DB lives in %%LOCALAPPDATA%%\MiLiCashier, shared by all versions,
echo           so history is kept when you replace the folder.
echo.
if not defined SILENT pause
