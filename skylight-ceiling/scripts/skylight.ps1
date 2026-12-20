<#
  Start/stop SKYLIGHT CEILING op Windows.
    .\scripts\skylight.ps1 start|stop|restart|status|logs|demo|backup|restore|enable|disable
  Werkt met de Taakplanner-taak 'SkylightCeiling' (indien geïnstalleerd) of een los achtergrondproces.
#>
param([Parameter(Position = 0)][string]$Action = "", [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest)
$AppDir = Split-Path -Parent $PSScriptRoot
$PidFile = Join-Path $AppDir "var\skylight.pid"
$Log = Join-Path $AppDir "logs\skylight.log"
New-Item -ItemType Directory -Force -Path (Join-Path $AppDir "var"), (Join-Path $AppDir "logs") | Out-Null
$Task = Get-ScheduledTask -TaskName "SkylightCeiling" -ErrorAction SilentlyContinue

function Get-RunningPid {
  if (Test-Path $PidFile) { $p = [int](Get-Content $PidFile); if (Get-Process -Id $p -ErrorAction SilentlyContinue) { return $p } }
  return $null
}
function Start-Bg([string[]]$extra) {
  if (-not (Test-Path (Join-Path $AppDir "dist\server\index.js"))) { Push-Location $AppDir; npm run build; Pop-Location }
  if (Get-RunningPid) { Write-Host "Skylight draait al (pid $(Get-RunningPid))"; return }
  $argList = @("`"$AppDir\dist\server\index.js`"") + $extra
  $p = Start-Process -FilePath (Get-Command node).Source -ArgumentList $argList -WorkingDirectory $AppDir -WindowStyle Hidden -PassThru `
       -RedirectStandardOutput (Join-Path $AppDir "logs\console.log") -RedirectStandardError (Join-Path $AppDir "logs\console-err.log")
  $p.Id | Set-Content $PidFile
  Start-Sleep -Seconds 2
  if (Get-RunningPid) { Write-Host "Skylight gestart (pid $($p.Id)) – logboek: $Log" } else { Write-Host "Starten mislukt:"; Get-Content (Join-Path $AppDir "logs\console-err.log") -Tail 20 }
}
function Stop-Bg {
  $p = Get-RunningPid
  if ($p) { Stop-Process -Id $p; Remove-Item $PidFile -ErrorAction SilentlyContinue; Write-Host "Skylight gestopt" } else { Write-Host "Skylight draait niet (als achtergrondproces)" }
}

switch ($Action) {
  "start"   { if ($Task) { Start-ScheduledTask -TaskName "SkylightCeiling"; Write-Host "Gestart (Taakplanner)" } else { Start-Bg @() } }
  "stop"    { if ($Task -and $Task.State -eq "Running") { Stop-ScheduledTask -TaskName "SkylightCeiling"; Write-Host "Gestopt (Taakplanner)" } else { Stop-Bg } }
  "restart" { & $PSCommandPath stop; Start-Sleep 1; & $PSCommandPath start }
  "status"  {
    if ($Task) { Write-Host "Taak SkylightCeiling: $($Task.State)" }
    if (Get-RunningPid) { Write-Host "Achtergrondproces actief (pid $(Get-RunningPid))" }
    foreach ($u in @("http://127.0.0.1/health", "http://127.0.0.1:8088/health")) { try { (Invoke-WebRequest $u -UseBasicParsing -TimeoutSec 2).Content; break } catch {} }
  }
  "logs"    { Get-Content $Log -Wait -Tail 50 }
  "demo"    { Start-Bg (@("--demo") + $Rest) }
  "backup"  { Push-Location $AppDir; node dist/server/cli/backup.js @Rest; Pop-Location }
  "restore" { Push-Location $AppDir; node dist/server/cli/restore.js @Rest; Pop-Location }
  "enable"  { if ($Task) { Enable-ScheduledTask -TaskName "SkylightCeiling" | Out-Null; Write-Host "Autostart aan" } else { Write-Host "Voer eerst install-windows.ps1 -Autostart uit (als Administrator)" } }
  "disable" { if ($Task) { Disable-ScheduledTask -TaskName "SkylightCeiling" | Out-Null; Write-Host "Autostart uit" } }
  default   { Write-Host "Gebruik: .\scripts\skylight.ps1 start|stop|restart|status|logs|demo|backup [--list]|restore <naam>|enable|disable" }
}
