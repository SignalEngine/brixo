# Install the Hub on this computer (Windows). Run: ./setup/install.ps1 [-DryRun]
# -DryRun prints every step and changes nothing.
param([switch]$DryRun)
$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$MinNode = 24 # the same number as MIN_NODE in src/doctor.ts

function Say($text) { Write-Host "`n== $text" }
function Run([string]$Dir, [string]$Exe, [string[]]$Rest) {
  if ($DryRun) { Write-Host "would run: $Exe $($Rest -join ' ') (in $Dir)"; return }
  Push-Location $Dir
  try {
    & $Exe @Rest
    if ($LASTEXITCODE -ne 0) { throw "$Exe $($Rest -join ' ') failed" }
  } finally { Pop-Location }
}
function Test-Node {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return $false }
  return [int]((node -p 'process.versions.node.split(".")[0]')) -ge $MinNode
}

Say "Node $MinNode or newer"
if (Test-Node) {
  Write-Host "found $(node --version)"
} else {
  $cmd = 'winget install --id OpenJS.NodeJS.LTS -e'
  Write-Host "installing: $cmd"
  if (-not $DryRun) {
    try { winget install --id OpenJS.NodeJS.LTS -e } catch { Write-Host $_ }
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    if (-not (Test-Node)) {
      Write-Host "Node could not be installed from here. Run this yourself, open a new PowerShell, then run the installer again:`n  $cmd"
      exit 1
    }
  }
}

Say 'Packages and the screen page'
Run $Root npm @('ci')
Run "$Root/web" npm @('ci')
Run "$Root/web" npm @('run', 'build')

Say 'Settings file'
$EnvFile = Join-Path $Root '.env'
if (Test-Path $EnvFile) {
  Write-Host "found $EnvFile (kept as it is)"
} elseif ($DryRun) {
  Write-Host "would write: $EnvFile (HUB_FEATURES=none only, every optional feature off)"
} else {
  Set-Content -Path $EnvFile -Value 'HUB_FEATURES=none' -Encoding ASCII
}

Say 'Claude Code'
if (Get-Command claude -ErrorAction SilentlyContinue) {
  Write-Host 'found claude'
} else {
  Write-Host 'Install Claude Code: irm https://claude.ai/install.ps1 | iex'
}

Say 'The hub command'
$Hub = 'hub'
if ($DryRun) {
  Write-Host "would run: npm link (in $Root)"
} else {
  try { Run $Root npm @('link') } catch { Write-Host $_ }
  if (-not (Get-Command hub -ErrorAction SilentlyContinue)) {
    $Hub = "cd $Root; npx hub"
    Write-Host "The `"hub`" command could not be added to your PATH. Use this instead:`n  $Hub <command>"
  }
}

Say 'Tailscale (lets your phone reach this computer privately)'
if ($DryRun) {
  Write-Host "would run: hub serve (sets up 'tailscale serve' on a free HTTPS port, or prints the fix)"
} else {
  $env:HUB_INSTALLING = '1'
  try { Run $Root (Join-Path $Root 'node_modules\.bin\tsx.cmd') @('src/cli.ts', 'serve') } catch { Write-Host "Tailscale check did not run. Run: $Hub doctor" }
  Remove-Item Env:HUB_INSTALLING -ErrorAction SilentlyContinue
}

Say 'Start the Hub at login'
$ServiceDir = Join-Path $HOME 'AppData\Local\Brixo'
$Service = Join-Path $ServiceDir 'brixo-service.ps1'
$q = { param($s) "'" + $s.Replace("'", "''") + "'" }
$Tsx = Join-Path $Root 'node_modules\.bin\tsx.cmd'
$Body = @"
Set-Location -LiteralPath $(& $q $Root)
& $(& $q $Tsx) --env-file=.env src/server.ts
"@
if ($DryRun) {
  Write-Host "would write: $Service`n$Body"
  Write-Host "would register: scheduled task 'Brixo' (runs at login) and start it"
} else {
  New-Item -ItemType Directory -Force -Path $ServiceDir | Out-Null
  Set-Content -Path $Service -Value $Body -Encoding UTF8
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Service`""
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
  Stop-ScheduledTask -TaskName 'Brixo' -ErrorAction SilentlyContinue
  Register-ScheduledTask -TaskName 'Brixo' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  Start-ScheduledTask -TaskName 'Brixo'
}

Say 'Done'
Write-Host 'next: open this folder in your AI and say *set up my Brixo*'
Write-Host 'run: hub pair'
Write-Host 'The Hub needs this computer awake and logged in. The service starts at login.'
