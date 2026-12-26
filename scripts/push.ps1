param(
  [string]$Message = "chore: actualizar it-is-all",
  [switch]$IncludeUntracked
)

$ErrorActionPreference = "Stop"

Write-Host "1/4 Verificando TypeScript y tests..." -ForegroundColor Cyan
npm test -- --watch=false
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "2/4 Verificando build..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "3/4 Preparando commit..." -ForegroundColor Cyan
if ($IncludeUntracked) {
  git add -A -- . ':(exclude).env*'
} else {
  git add -u
}
git status -s
$pending = git diff --cached --name-only
if ($pending) {
  git commit -m $Message
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} else {
  Write-Host "Sin cambios staged para commitear." -ForegroundColor Yellow
}

Write-Host "4/4 Subiendo a origin/main..." -ForegroundColor Cyan
git push -u origin main
