param(
  [string]$Message = "chore: actualizar it-is-all"
)

$ErrorActionPreference = "Stop"

Write-Host "1/3 Verificando build..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "2/3 Preparando commit..." -ForegroundColor Cyan
git add .
$pending = git status --porcelain
if ($pending) {
  git commit -m $Message
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} else {
  Write-Host "Sin cambios nuevos para commitear." -ForegroundColor Yellow
}

Write-Host "3/3 Subiendo a origin/main..." -ForegroundColor Cyan
git push -u origin main
