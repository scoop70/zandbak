<#
  SKYLIGHT CEILING – installatie voor Windows 10/11.

  Uitvoeren in PowerShell (als Administrator voor firewall/poort 80/autostart):
    Set-ExecutionPolicy -Scope Process Bypass
    .\scripts\install-windows.ps1 [-Autostart] [-Kiosk] [-Port 80] [-Lat 52.09 -Lon 5.12] [-Yes]

  Wat het doet:
    1. Controleert/installeert Node.js 22 LTS (via winget)
    2. npm ci + build
    3. Maakt config\skylight.json aan (en vult locatie in)
    4. Firewallregels (TCP-poort + mDNS 5353/UDP) voor iPhone/iPad-bediening
    5. Optioneel: autostart via Taakplanner (bij opstarten, ook zonder inloggen) en kiosk-browser
    6. Toont de stappen voor RTL-SDR-driver (Zadig) en decoder (WSL2/readsb of dump1090)
#>
param(
  [switch]$Autostart,
  [switch]$Kiosk,
  [int]$Port = 0,
  [string]$Lat = "",
  [string]$Lon = "",
  [switch]$Yes
)
$ErrorActionPreference = "Stop"
$AppDir = Split-Path -Parent $PSScriptRoot
Set-Location $AppDir
function Ok($m) { Write-Host "✔ $m" -ForegroundColor Green }
function Info($m) { Write-Host "• $m" -ForegroundColor Cyan }
function Warn($m) { Write-Host "! $m" -ForegroundColor Yellow }
function Ask($q) { if ($Yes) { return $true }; $a = Read-Host "$q [J/n]"; return ($a -eq "" -or $a -match "^[JjYy]") }
$IsAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

Write-Host "=== SKYLIGHT CEILING installatie ($AppDir) ==="
if (-not $IsAdmin) { Warn "Niet als Administrator gestart: firewall, poort 80 en autostart worden overgeslagen." }

# 1. Node.js
$node = Get-Command node -ErrorAction SilentlyContinue
$major = if ($node) { [int]((node -p "process.versions.node").Split(".")[0]) } else { 0 }
if ($major -lt 20) {
  if ((Get-Command winget -ErrorAction SilentlyContinue) -and (Ask "Node.js 22 LTS installeren via winget?")) {
    winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
  } else { throw "Node.js 20+ is vereist: https://nodejs.org" }
}
$NodeExe = (Get-Command node).Source
Ok "Node.js $(node -v) ($NodeExe)"

# 2. bouwen
npm ci --no-audit --no-fund; if ($LASTEXITCODE) { throw "npm ci mislukt" }
npm run build; if ($LASTEXITCODE) { throw "build mislukt" }
Ok "Applicatie gebouwd"

# 3. configuratie
$Cfg = Join-Path $AppDir "config\skylight.json"
if (-not (Test-Path $Cfg)) { Copy-Item (Join-Path $AppDir "config\skylight.example.json") $Cfg; Ok "Configuratie aangemaakt: $Cfg" } else { Ok "Bestaande configuratie behouden" }
$c = Get-Content $Cfg -Raw | ConvertFrom-Json
if ($Lat) { $c.location.lat = [double]$Lat }
if ($Lon) { $c.location.lon = [double]$Lon }
if ($Port -gt 0) { $c.server.port = $Port }
# Windows: dump1090-builds leveren data.json op poort 8080 – staat al in readsbPaths
$c | ConvertTo-Json -Depth 10 | Set-Content $Cfg -Encoding UTF8
$EffPort = $c.server.port
Info "Locatie: $($c.location.lat), $($c.location.lon) – aanpassen via /control → Systeem"

# 4. firewall
if ($IsAdmin) {
  foreach ($p in @($EffPort, $c.server.fallbackPort)) {
    if (-not (Get-NetFirewallRule -DisplayName "Skylight TCP $p" -ErrorAction SilentlyContinue)) {
      New-NetFirewallRule -DisplayName "Skylight TCP $p" -Direction Inbound -Protocol TCP -LocalPort $p -Action Allow -Profile Private | Out-Null
    }
  }
  if (-not (Get-NetFirewallRule -DisplayName "Skylight mDNS" -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName "Skylight mDNS" -Direction Inbound -Protocol UDP -LocalPort 5353 -Action Allow -Profile Private | Out-Null
  }
  Ok "Firewallregels (privénetwerk) aangemaakt"
  Info "Zorg dat je wifi als 'Privénetwerk' staat ingesteld (Instellingen → Netwerk → Eigenschappen)."
}

# 5. autostart via Taakplanner
if ($Autostart -and $IsAdmin) {
  $action = New-ScheduledTaskAction -Execute $NodeExe -Argument "`"$AppDir\dist\server\index.js`"" -WorkingDirectory $AppDir
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
  $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask -TaskName "SkylightCeiling" -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
  Start-ScheduledTask -TaskName "SkylightCeiling"
  Ok "Autostart: taak 'SkylightCeiling' (start bij opstarten, herstart bij fouten)"
} elseif ($Autostart) { Warn "Autostart vereist Administrator" }

# kiosk: projectorbrowser na inloggen
if ($Kiosk) {
  $url = if ($EffPort -eq 80) { "http://localhost/" } else { "http://localhost:$EffPort/" }
  $edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
  $chrome = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
  $browser = if (Test-Path $chrome) { $chrome } elseif (Test-Path $edge) { $edge } else { $null }
  if ($browser) {
    $lnk = Join-Path ([Environment]::GetFolderPath("Startup")) "Skylight projector.lnk"
    $ws = New-Object -ComObject WScript.Shell
    $s = $ws.CreateShortcut($lnk)
    $s.TargetPath = $browser
    $s.Arguments = "--kiosk $url --edge-kiosk-type=fullscreen --no-first-run --noerrdialogs --disable-infobars"
    $s.Save()
    Ok "Kiosk: $([IO.Path]::GetFileName($browser)) opent $url na inloggen (snelkoppeling in Opstarten)"
  } else { Warn "Geen Chrome/Edge gevonden voor kioskmodus" }
}

Write-Host ""
Ok "Klaar! Start/stop: .\scripts\skylight.ps1 start|stop|restart|status|logs|demo"
$sfx = if ($EffPort -eq 80) { "" } else { ":$EffPort" }
Write-Host "   Projector:  http://skylight.local$sfx/"
Write-Host "   Bediening:  http://skylight.local$sfx/control"
Write-Host "   Status:     http://skylight.local$sfx/status"
Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notmatch "^(127|169\.254)" } | ForEach-Object { Write-Host "   of via IP:  http://$($_.IPAddress)$sfx/" }
Write-Host ""
Info "RTL-SDR op Windows (eenmalig):"
Write-Host "   1. Zadig (https://zadig.akeo.ie) → Options → List All Devices → 'Bulk-In, Interface (Interface 0)' → WinUSB → Replace Driver"
Write-Host "   2. Decoder: zie deploy\decoders\README.md (WSL2 + readsb, of dump1090 voor Windows met --net)"
Write-Host "   Zonder decoder draait Skylight automatisch in demomodus."
