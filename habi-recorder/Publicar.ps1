# Publicar: sube el codigo (clasp push) y lo implementa en TU implementacion existente (mismo enlace).
# Despues solo recargas la pagina con Ctrl+F5.
Set-Location -Path $PSScriptRoot
$archivoId = Join-Path $PSScriptRoot 'deploy_id.txt'

Write-Host ''
Write-Host '== 1/2 Subiendo codigo ==' -ForegroundColor Cyan
clasp push -f
if ($LASTEXITCODE -ne 0) {
  Write-Host 'No se pudo subir el codigo (clasp push). Revisa el mensaje de arriba.' -ForegroundColor Red
  Read-Host 'Pulsa Enter para cerrar'
  exit 1
}

$id = ''
if (Test-Path $archivoId) { $id = (Get-Content $archivoId -Raw).Trim() }

if (-not $id) {
  Write-Host ''
  Write-Host 'Primera vez: hay que decirle cual es TU implementacion (la del enlace que usas).' -ForegroundColor Yellow
  clasp deployments
  Write-Host ''
  $entrada = Read-Host 'Pega aqui el ENLACE de tu pagina (https://script.google.com/.../exec) o el ID que empieza con AKfy'
  if ($entrada -match 'AKfy[A-Za-z0-9_-]+') { $id = $Matches[0] }
  if (-not $id) {
    Write-Host 'No encontre un ID valido. Vuelve a ejecutar y pega el enlace completo.' -ForegroundColor Red
    Read-Host 'Pulsa Enter para cerrar'
    exit 1
  }
  Set-Content -Path $archivoId -Value $id -Encoding ascii
  Write-Host 'Listo, lo recuerdo para las proximas veces.' -ForegroundColor Green
}

Write-Host ''
Write-Host '== 2/2 Implementando ==' -ForegroundColor Cyan
$desc = 'auto ' + (Get-Date -Format 'yyyy-MM-dd HH:mm')
clasp deploy -i $id -d $desc
if ($LASTEXITCODE -ne 0) {
  Write-Host 'No se pudo implementar. Si el ID es incorrecto, borra el archivo deploy_id.txt y vuelve a ejecutar.' -ForegroundColor Red
  Read-Host 'Pulsa Enter para cerrar'
  exit 1
}

Write-Host ''
Write-Host 'LISTO. Recarga tu pagina con Ctrl+F5.' -ForegroundColor Green
Start-Sleep -Seconds 4
