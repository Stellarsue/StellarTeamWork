@echo off
setlocal EnableExtensions EnableDelayedExpansion

title Multica Single Machine Launcher

set "PACKAGE_ROOT=%~dp0"
if "%PACKAGE_ROOT:~-1%"=="\" set "PACKAGE_ROOT=%PACKAGE_ROOT:~0,-1%"

set "SERVER_URL=%MULTICA_SERVER_URL%"
if not defined SERVER_URL set "SERVER_URL=http://localhost:8080"
set "APP_URL=%MULTICA_APP_URL%"
if not defined APP_URL set "APP_URL=http://localhost:3000"
set "BACKEND_PORT=%MULTICA_BACKEND_PORT%"
if not defined BACKEND_PORT set "BACKEND_PORT=8080"
set "FRONTEND_PORT=%MULTICA_FRONTEND_PORT%"
if not defined FRONTEND_PORT set "FRONTEND_PORT=3000"

set "REPO_DIR=%MULTICA_REPO_DIR%"
if not defined REPO_DIR if exist "%PACKAGE_ROOT%\..\temp\StellarTeamWork\package.json" set "REPO_DIR=%PACKAGE_ROOT%\..\temp\StellarTeamWork"
if not defined REPO_DIR if exist "%USERPROFILE%\Desktop\temp\StellarTeamWork\package.json" set "REPO_DIR=%USERPROFILE%\Desktop\temp\StellarTeamWork"
if defined REPO_DIR for %%I in ("%REPO_DIR%") do set "REPO_DIR=%%~fI"

set "FRONTEND_DIR=%MULTICA_FRONTEND_DIR%"
if not defined FRONTEND_DIR if defined REPO_DIR if exist "%REPO_DIR%\apps\web\package.json" set "FRONTEND_DIR=%REPO_DIR%\apps\web"
if not defined FRONTEND_DIR if exist "%PACKAGE_ROOT%\frontend\package.json" set "FRONTEND_DIR=%PACKAGE_ROOT%\frontend"
if defined FRONTEND_DIR for %%I in ("%FRONTEND_DIR%") do set "FRONTEND_DIR=%%~fI"

set "DATABASE_URL=%DATABASE_URL%"
set "JWT_SECRET=%JWT_SECRET%"
set "POSTGRES_USER=%POSTGRES_USER%"
set "POSTGRES_PASSWORD=%POSTGRES_PASSWORD%"
set "POSTGRES_DB=%POSTGRES_DB%"
set "POSTGRES_PORT=%POSTGRES_PORT%"
set "TAVILY_API_KEY=%TAVILY_API_KEY%"
set "TAVILY_ENDPOINT=%TAVILY_ENDPOINT%"
set "BRAVE_SEARCH_API_KEY=%BRAVE_SEARCH_API_KEY%"
set "BRAVE_NEWS_ENDPOINT=%BRAVE_NEWS_ENDPOINT%"
set "NEWS_API_KEY=%NEWS_API_KEY%"
set "NEWSAPI_ENDPOINT=%NEWSAPI_ENDPOINT%"
set "BOCHA_API_KEY=%BOCHA_API_KEY%"
set "BOCHA_ENDPOINT=%BOCHA_ENDPOINT%"
set "NEWS_SEARCH_TIMEOUT=%NEWS_SEARCH_TIMEOUT%"

rem Reuse the repository's local .env when it is available. This keeps the
rem database password and local development settings aligned with the repo.
if defined REPO_DIR if exist "%REPO_DIR%\.env" (
    for /f "usebackq tokens=1,* delims==" %%A in ("%REPO_DIR%\.env") do (
        if /I "%%A"=="DATABASE_URL" if not defined DATABASE_URL set "DATABASE_URL=%%B"
        if /I "%%A"=="JWT_SECRET" if not defined JWT_SECRET set "JWT_SECRET=%%B"
        if /I "%%A"=="POSTGRES_USER" if not defined POSTGRES_USER set "POSTGRES_USER=%%B"
        if /I "%%A"=="POSTGRES_PASSWORD" if not defined POSTGRES_PASSWORD set "POSTGRES_PASSWORD=%%B"
        if /I "%%A"=="POSTGRES_DB" if not defined POSTGRES_DB set "POSTGRES_DB=%%B"
        if /I "%%A"=="POSTGRES_PORT" if not defined POSTGRES_PORT set "POSTGRES_PORT=%%B"
        if /I "%%A"=="TAVILY_API_KEY" if not defined TAVILY_API_KEY set "TAVILY_API_KEY=%%B"
        if /I "%%A"=="TAVILY_ENDPOINT" if not defined TAVILY_ENDPOINT set "TAVILY_ENDPOINT=%%B"
        if /I "%%A"=="BRAVE_SEARCH_API_KEY" if not defined BRAVE_SEARCH_API_KEY set "BRAVE_SEARCH_API_KEY=%%B"
        if /I "%%A"=="BRAVE_NEWS_ENDPOINT" if not defined BRAVE_NEWS_ENDPOINT set "BRAVE_NEWS_ENDPOINT=%%B"
        if /I "%%A"=="NEWS_API_KEY" if not defined NEWS_API_KEY set "NEWS_API_KEY=%%B"
        if /I "%%A"=="NEWSAPI_ENDPOINT" if not defined NEWSAPI_ENDPOINT set "NEWSAPI_ENDPOINT=%%B"
        if /I "%%A"=="BOCHA_API_KEY" if not defined BOCHA_API_KEY set "BOCHA_API_KEY=%%B"
        if /I "%%A"=="BOCHA_ENDPOINT" if not defined BOCHA_ENDPOINT set "BOCHA_ENDPOINT=%%B"
        if /I "%%A"=="NEWS_SEARCH_TIMEOUT" if not defined NEWS_SEARCH_TIMEOUT set "NEWS_SEARCH_TIMEOUT=%%B"
    )
)

if not defined POSTGRES_USER set "POSTGRES_USER=multica"
if not defined POSTGRES_PASSWORD set "POSTGRES_PASSWORD=multica"
if not defined POSTGRES_DB set "POSTGRES_DB=multica"
if not defined POSTGRES_PORT set "POSTGRES_PORT=5432"
if not defined DATABASE_URL set "DATABASE_URL=postgres://%POSTGRES_USER%:%POSTGRES_PASSWORD%@127.0.0.1:%POSTGRES_PORT%/%POSTGRES_DB%?sslmode=disable"
if not defined JWT_SECRET set "JWT_SECRET=multica-local-development-secret-change-me"

set "APP_ENV=development"
set "PORT=%BACKEND_PORT%"
set "FRONTEND_ORIGIN=%APP_URL%"
set "MULTICA_APP_URL=%APP_URL%"
set "BACKEND_PORT=%BACKEND_PORT%"
set "API_PORT=%BACKEND_PORT%"
if not defined MULTICA_DEV_VERIFICATION_CODE set "MULTICA_DEV_VERIFICATION_CODE=888888"
if not defined ALLOW_SIGNUP set "ALLOW_SIGNUP=true"

set "DRY_RUN=0"
set "SKIP_SETUP=0"
set "SHOW_WINDOWS=0"
for %%A in (%*) do (
    if /I "%%~A"=="/dry-run" set "DRY_RUN=1"
    if /I "%%~A"=="/no-setup" set "SKIP_SETUP=1"
    if /I "%%~A"=="/show-windows" set "SHOW_WINDOWS=1"
)

echo.
echo ========================================
echo   Multica single-machine launcher
echo ========================================
echo Package:  %PACKAGE_ROOT%
echo Backend:  %SERVER_URL%
echo Frontend: %APP_URL%
if defined REPO_DIR echo Repo:     %REPO_DIR%
if defined FRONTEND_DIR echo Web:      %FRONTEND_DIR%
echo.

if not exist "%PACKAGE_ROOT%\bin\multica-server.exe" (
    call :fail "Missing bin\multica-server.exe"
    exit /b 1
)
if not exist "%PACKAGE_ROOT%\bin\multica-migrate.exe" (
    call :fail "Missing bin\multica-migrate.exe"
    exit /b 1
)
if not defined FRONTEND_DIR (
    call :fail "Web frontend was not found. Set MULTICA_REPO_DIR or MULTICA_FRONTEND_DIR, then run this file again."
    exit /b 1
)
if not exist "%FRONTEND_DIR%\package.json" (
    call :fail "Frontend package.json was not found at %FRONTEND_DIR%"
    exit /b 1
)

if "%DRY_RUN%"=="1" (
    echo Dry run completed. No services were started.
    exit /b 0
)

if not exist "%PACKAGE_ROOT%\logs" mkdir "%PACKAGE_ROOT%\logs" >nul 2>&1
call :ensure_database
if errorlevel 1 exit /b 1

echo Running database migrations...
pushd "%PACKAGE_ROOT%" >nul
"%PACKAGE_ROOT%\bin\multica-migrate.exe" up
set "MIGRATE_EXIT=!errorlevel!"
popd >nul
if not "!MIGRATE_EXIT!"=="0" (
    call :fail "Database migration failed. Check PostgreSQL and DATABASE_URL."
    exit /b 1
)

echo Starting Multica backend...
if "%SHOW_WINDOWS%"=="1" (
    start "Multica Backend" /D "%PACKAGE_ROOT%" cmd /k ""%PACKAGE_ROOT%\bin\multica-server.exe""
) else (
    powershell.exe -NoLogo -NoProfile -Command "$p=Start-Process -FilePath '%PACKAGE_ROOT%\bin\multica-server.exe' -WorkingDirectory '%PACKAGE_ROOT%' -WindowStyle Hidden -RedirectStandardOutput '%PACKAGE_ROOT%\logs\backend.out.log' -RedirectStandardError '%PACKAGE_ROOT%\logs\backend.err.log' -PassThru; Set-Content -LiteralPath '%PACKAGE_ROOT%\logs\backend.pid' -Value $p.Id"
    if errorlevel 1 (
        call :fail "Could not start the backend process."
        exit /b 1
    )
)
call :wait_http "%SERVER_URL%/health" 90 "backend"
if errorlevel 1 (
    call :fail "Backend did not become healthy. Keep the backend window open and inspect its log."
    exit /b 1
)

where node >nul 2>&1
if errorlevel 1 (
    call :fail "Node.js was not found in PATH. Install Node.js 22 or newer."
    exit /b 1
)
where corepack >nul 2>&1
if errorlevel 1 (
    where pnpm >nul 2>&1
    if errorlevel 1 (
        call :fail "pnpm or Corepack was not found in PATH."
        exit /b 1
    )
    set "PNPM_COMMAND=pnpm"
) else (
    set "PNPM_COMMAND=corepack pnpm"
)

echo Starting Multica web frontend...
if "%SHOW_WINDOWS%"=="1" (
    start "Multica Frontend" /D "%FRONTEND_DIR%" cmd /k "call %PNPM_COMMAND% exec next dev --port %FRONTEND_PORT%"
) else (
    powershell.exe -NoLogo -NoProfile -Command "$p=Start-Process -FilePath 'cmd.exe' -ArgumentList @('/d','/c','call %PNPM_COMMAND% exec next dev --port %FRONTEND_PORT%') -WorkingDirectory '%FRONTEND_DIR%' -WindowStyle Hidden -RedirectStandardOutput '%PACKAGE_ROOT%\logs\frontend.out.log' -RedirectStandardError '%PACKAGE_ROOT%\logs\frontend.err.log' -PassThru; Set-Content -LiteralPath '%PACKAGE_ROOT%\logs\frontend.pid' -Value $p.Id"
    if errorlevel 1 (
        call :fail "Could not start the frontend process."
        exit /b 1
    )
)
call :wait_http "%APP_URL%/login" 120 "frontend"
if errorlevel 1 (
    call :fail "Frontend did not become reachable. Keep the frontend window open and inspect its log."
    exit /b 1
)

if "%SKIP_SETUP%"=="0" if exist "%PACKAGE_ROOT%\setup.ps1" (
    echo Starting CLI setup and local daemon...
    if "%SHOW_WINDOWS%"=="1" (
        start "Multica CLI Setup" powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%PACKAGE_ROOT%\setup.ps1" -ServerUrl "%SERVER_URL%" -AppUrl "%APP_URL%"
    ) else (
        powershell.exe -NoLogo -NoProfile -Command "$p=Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoLogo','-NoProfile','-ExecutionPolicy','Bypass','-File','%PACKAGE_ROOT%\setup.ps1','-ServerUrl','%SERVER_URL%','-AppUrl','%APP_URL%') -WorkingDirectory '%PACKAGE_ROOT%' -WindowStyle Hidden -RedirectStandardOutput '%PACKAGE_ROOT%\logs\setup.out.log' -RedirectStandardError '%PACKAGE_ROOT%\logs\setup.err.log' -PassThru; Set-Content -LiteralPath '%PACKAGE_ROOT%\logs\setup.pid' -Value $p.Id"
    )
    echo The browser login flow will open and the daemon will start after sign-in.
) else (
    echo Opening the web app...
    start "" "%APP_URL%/login"
)

echo.
echo Multica is running.
echo Web app: %APP_URL%/login
echo Background logs are in %PACKAGE_ROOT%\logs
echo.
exit /b 0

:ensure_database
call :wait_tcp 127.0.0.1 %POSTGRES_PORT% 2>nul
if not errorlevel 1 (
    echo PostgreSQL is already running on port %POSTGRES_PORT%.
    exit /b 0
)

set "DB_COMPOSE_FILE="
if defined REPO_DIR if exist "%REPO_DIR%\docker-compose.yml" set "DB_COMPOSE_FILE=%REPO_DIR%\docker-compose.yml"
if not defined DB_COMPOSE_FILE if exist "%PACKAGE_ROOT%\docker-compose.postgres.yml" set "DB_COMPOSE_FILE=%PACKAGE_ROOT%\docker-compose.postgres.yml"
where docker >nul 2>&1
if errorlevel 1 (
    call :fail "PostgreSQL is not running and Docker was not found. Start PostgreSQL, then run this file again."
    exit /b 1
)
if not defined DB_COMPOSE_FILE (
    call :fail "PostgreSQL is not running and no Docker Compose file was found."
    exit /b 1
)

echo PostgreSQL is not running. Starting it with Docker Compose...
for %%I in ("%DB_COMPOSE_FILE%") do set "DB_COMPOSE_DIR=%%~dpI"
pushd "%DB_COMPOSE_DIR%" >nul
docker compose -f "%DB_COMPOSE_FILE%" up -d postgres
set "DOCKER_EXIT=!errorlevel!"
popd >nul
if not "!DOCKER_EXIT!"=="0" (
    call :fail "Docker Compose could not start PostgreSQL. Make sure Docker Desktop is running."
    exit /b 1
)
>"%PACKAGE_ROOT%\logs\postgres.started.by-launcher" echo !DB_COMPOSE_FILE!
call :wait_tcp 127.0.0.1 %POSTGRES_PORT%
if errorlevel 1 (
    call :fail "PostgreSQL did not become reachable on port %POSTGRES_PORT%."
    exit /b 1
)
echo PostgreSQL is ready.
exit /b 0

:wait_tcp
set "WAIT_HOST=%~1"
set "WAIT_PORT=%~2"
set "WAIT_SECONDS=%~3"
if not defined WAIT_SECONDS set "WAIT_SECONDS=60"
for /L %%N in (1,1,%WAIT_SECONDS%) do (
    powershell.exe -NoLogo -NoProfile -Command "$client = New-Object Net.Sockets.TcpClient; try { $client.Connect('%WAIT_HOST%', %WAIT_PORT%); exit 0 } catch { exit 1 } finally { $client.Dispose() }" >nul 2>&1
    if not errorlevel 1 exit /b 0
    timeout /t 1 /nobreak >nul
)
exit /b 1

:wait_http
set "WAIT_URL=%~1"
set "WAIT_SECONDS=%~2"
set "WAIT_NAME=%~3"
for /L %%N in (1,1,%WAIT_SECONDS%) do (
    powershell.exe -NoLogo -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri '%WAIT_URL%' -TimeoutSec 3; if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500) { exit 0 } } catch {}; exit 1" >nul 2>&1
    if not errorlevel 1 (
        echo %WAIT_NAME% is ready.
        exit /b 0
    )
    timeout /t 1 /nobreak >nul
)
exit /b 1

:fail
echo.
echo ERROR: %~1
echo.
pause
exit /b 1
