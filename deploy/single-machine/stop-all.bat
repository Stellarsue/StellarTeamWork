@echo off
setlocal EnableExtensions EnableDelayedExpansion

title Multica Single Machine Stop

set "PACKAGE_ROOT=%~dp0"
if "%PACKAGE_ROOT:~-1%"=="\" set "PACKAGE_ROOT=%PACKAGE_ROOT:~0,-1%"
set "LOG_DIR=%PACKAGE_ROOT%\logs"
set "DID_STOP=0"

echo.
echo ========================================
echo   Stopping Multica single-machine services
echo ========================================

if exist "%PACKAGE_ROOT%\bin\multica.exe" (
    pushd "%PACKAGE_ROOT%" >nul
    "%PACKAGE_ROOT%\bin\multica.exe" daemon stop --force >nul 2>&1
    if not errorlevel 1 (
        echo CLI daemon stopped.
        set "DID_STOP=1"
    )
    popd >nul
)

call :stop_pid "%LOG_DIR%\setup.pid" "CLI setup"
call :stop_pid "%LOG_DIR%\frontend.pid" "web frontend"
call :stop_pid "%LOG_DIR%\backend.pid" "backend"
call :stop_untracked_services

rem Stop PostgreSQL only when start-all.bat started it through Docker Compose.
if exist "%LOG_DIR%\postgres.started.by-launcher" (
    set "DB_COMPOSE_FILE="
    set /p DB_COMPOSE_FILE=<"%LOG_DIR%\postgres.started.by-launcher"
    if defined DB_COMPOSE_FILE if exist "!DB_COMPOSE_FILE!" (
        where docker >nul 2>&1
        if not errorlevel 1 (
            for %%I in ("!DB_COMPOSE_FILE!") do set "DB_COMPOSE_DIR=%%~dpI"
            pushd "!DB_COMPOSE_DIR!" >nul
            docker compose -f "!DB_COMPOSE_FILE!" down >nul 2>&1
            set "DOCKER_EXIT=!errorlevel!"
            popd >nul
            if "!DOCKER_EXIT!"=="0" (
                echo PostgreSQL started by the launcher was stopped.
                set "DID_STOP=1"
                >"%LOG_DIR%\postgres.started.by-launcher" echo.
            ) else (
                echo PostgreSQL could not be stopped through Docker Compose.
            )
        ) else (
            echo Docker was not found. PostgreSQL was left running.
        )
    )
)

if "%DID_STOP%"=="0" echo No Multica processes were running.
echo Multica is offline.
exit /b 0

:stop_pid
set "PID_FILE=%~1"
set "PROCESS_LABEL=%~2"
if not exist "%PID_FILE%" exit /b 0
set "TARGET_PID="
set "INVALID_PID="
set /p TARGET_PID=<"%PID_FILE%"
if defined TARGET_PID (
    for /f "delims=0123456789" %%A in ("!TARGET_PID!") do set "INVALID_PID=1"
    if "!INVALID_PID!"=="" (
        taskkill.exe /PID !TARGET_PID! /T /F >nul 2>&1
        if not errorlevel 1 (
            echo !PROCESS_LABEL! stopped.
            set "DID_STOP=1"
        )
    )
)
>"%PID_FILE%" echo.
exit /b 0

:stop_untracked_services
rem This catches processes launched by an older start-all.bat that did not
rem write PID files. Only the Multica backend and Next.js frontend signatures
rem are accepted, so unrelated services on these ports are left alone.
powershell.exe -NoLogo -NoProfile -Command "$ids=Get-NetTCPConnection -LocalPort 8080,3000 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique; foreach($id in $ids){$p=Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $id); if($p -and (($p.Name -eq 'multica-server.exe') -or ($p.CommandLine -match 'next(\.cmd)?\s+(dev|start)'))){& taskkill.exe /PID $id /T /F | Out-Null; Write-Output $id}}" >nul 2>&1
exit /b 0
