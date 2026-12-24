param(
    [switch]$Zip
)

$ErrorActionPreference = "Stop"

$packageRoot = $PSScriptRoot
$repoRoot = (Resolve-Path (Join-Path $packageRoot "../..")).Path
$serverRoot = Join-Path $repoRoot "server"
$binRoot = Join-Path $packageRoot "bin"
$migrationsRoot = Join-Path $serverRoot "migrations"
$packageMigrationsRoot = Join-Path $packageRoot "migrations"

function Resolve-Go {
    $portableRoots = @(
        $repoRoot,
        (Split-Path $repoRoot -Parent)
    ) | Select-Object -Unique
    foreach ($portableRoot in $portableRoots) {
        $portable = Join-Path $portableRoot "go-local/go/bin/go.exe"
        if (Test-Path -LiteralPath $portable) {
            return $portable
        }
    }

    $command = Get-Command go.exe -ErrorAction SilentlyContinue
    if ($command) {
        return $command.Source
    }

    throw "Go was not found. Install Go or place a portable toolchain at go-local/go/bin/go.exe."
}

New-Item -ItemType Directory -Path $binRoot -Force | Out-Null
$go = Resolve-Go
$commit = try { (git -C $repoRoot rev-parse --short HEAD 2>$null | Select-Object -First 1) } catch { "unknown" }
if ([string]::IsNullOrWhiteSpace($commit)) { $commit = "unknown" }
$version = if ($env:MULTICA_PACKAGE_VERSION) { $env:MULTICA_PACKAGE_VERSION } else { "single-machine-dev" }
$ldflags = "-s -w -X main.version=$version -X main.commit=$commit"

Push-Location $serverRoot
try {
Write-Host "Building Multica CLI into $binRoot"
& $go build -trimpath -ldflags $ldflags -o (Join-Path $binRoot "multica.exe") ./cmd/multica
if ($LASTEXITCODE -ne 0) { throw "Multica CLI build failed." }

Write-Host "Building Multica server into $binRoot"
& $go build -trimpath -ldflags $ldflags -o (Join-Path $binRoot "multica-server.exe") ./cmd/server
if ($LASTEXITCODE -ne 0) { throw "Multica server build failed." }

Write-Host "Building the migration command into $binRoot"
& $go build -trimpath -ldflags $ldflags -o (Join-Path $binRoot "multica-migrate.exe") ./cmd/migrate
if ($LASTEXITCODE -ne 0) { throw "Multica migration build failed." }
} finally {
    Pop-Location
}

Write-Host "Copying database migrations into the package"
New-Item -ItemType Directory -Path $packageMigrationsRoot -Force | Out-Null
Copy-Item -Path (Join-Path $migrationsRoot "*") -Destination $packageMigrationsRoot -Force

if ($Zip) {
    $zipPath = Join-Path $packageRoot "multica-single-machine-cli.zip"
    if (Test-Path -LiteralPath $zipPath) {
        [System.IO.File]::Delete($zipPath)
    }

    $tar = Get-Command tar.exe -ErrorAction SilentlyContinue
    if ($tar) {
        & $tar.Source -a -c -f $zipPath -C $packageRoot bin migrations setup.ps1 status.ps1 start-all.bat stop-all.bat docker-compose.postgres.yml README.zh.md
        if ($LASTEXITCODE -ne 0) { throw "Could not create the single-machine ZIP package." }
    } else {
        Compress-Archive -Path (Join-Path $binRoot "*"), (Join-Path $packageMigrationsRoot "*"), (Join-Path $packageRoot "setup.ps1"), (Join-Path $packageRoot "status.ps1"), (Join-Path $packageRoot "start-all.bat"), (Join-Path $packageRoot "stop-all.bat"), (Join-Path $packageRoot "docker-compose.postgres.yml"), (Join-Path $packageRoot "README.zh.md") -DestinationPath $zipPath -CompressionLevel Optimal
    }
    Write-Host "Package written to $zipPath"
}

Get-ChildItem -LiteralPath $binRoot | Select-Object Name, Length
