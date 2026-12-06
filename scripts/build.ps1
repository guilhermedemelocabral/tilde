# Gera a tela (ui/), embute em motor/internal/web/dist e compila motor/pier.exe.
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$ui = Join-Path $root 'ui'
$dist = Join-Path $root 'motor/internal/web/dist'
$motor = Join-Path $root 'motor'

if (-not (Test-Path (Join-Path $ui 'node_modules'))) {
    Write-Host 'ui/node_modules ausente: npm ci'
    npm --prefix $ui ci
    if ($LASTEXITCODE -ne 0) { throw "npm ci falhou (código $LASTEXITCODE)" }
}

npm --prefix $ui run build
if ($LASTEXITCODE -ne 0) { throw "build da tela falhou (código $LASTEXITCODE)" }

# O build esvazia dist/ e o vite devolve o .gitkeep (vem de ui/public/): o go:embed e o git precisam dele.
if (-not (Test-Path (Join-Path $dist '.gitkeep'))) { throw "dist/.gitkeep ausente depois do build: confira ui/public/.gitkeep" }

Push-Location $motor
try {
    go build -o pier.exe ./cmd/pier
    if ($LASTEXITCODE -ne 0) { throw "go build falhou (código $LASTEXITCODE)" }
} finally {
    Pop-Location
}

Write-Host 'OK: motor/pier.exe'
