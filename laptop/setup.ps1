# Brixo on this laptop: one-time setup (run it again to update). In PowerShell, from the folder with the download:
#   powershell -ExecutionPolicy Bypass -File .\brixo-laptop-setup.ps1
# It installs uv, puts the program in %LOCALAPPDATA%\BrixoLaptop, starts it, and starts it again at each sign-in.
# This file holds the laptop's link key.
$ErrorActionPreference = 'Stop'
# start.ps1's temporary copy holds the link key. PowerShell has read the whole script by now, so remove the file.
if ($PSCommandPath -and (Split-Path -Leaf $PSCommandPath) -like 'brixo-setup-*.ps1') { Remove-Item -Force $PSCommandPath -ErrorAction SilentlyContinue }
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$hub = '__HUB__'; $key = '__KEY__'
$files = @{
__FILES__
}
$auth = @{ Authorization = "Bearer $key" }
$task = 'BrixoLaptop'
$dir = Join-Path $env:LOCALAPPDATA 'BrixoLaptop'
$app = Join-Path $dir 'app'
$old = Join-Path $dir 'app.old'
$had = [bool](Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) # a re-run that fails must not remove a working install
$changed = $false
function Finish($text) { Write-Host $text; Read-Host 'Press Enter to close' | Out-Null; exit }
function StopBrixo {
  Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -Filter "Name LIKE 'python%'" | Where-Object { $_.CommandLine -like '*brixo_laptop.main*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
}
function Undo {
  if (-not $script:changed) { return }
  Set-Location $env:TEMP
  StopBrixo
  if ($had) {
    if (Test-Path $old) {
      if (Test-Path $app) { Remove-Item -Recurse -Force $app }
      Rename-Item $old 'app'
    }
    Start-ScheduledTask -TaskName $task
  } else {
    Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
    Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue
  }
}
Start-Transcript -Path (Join-Path $env:TEMP 'brixo-laptop-setup.log') -Force | Out-Null
trap {
  $why = "$($_.Exception.Message) (line $($_.InvocationInfo.ScriptLineNumber))"
  try { Undo } catch { Write-Host "Could not put the old install back: $($_.Exception.Message)" }
  $left = if ($had) { 'Your earlier setup is still in place.' } else { 'Nothing was set up.' }
  Finish "Setup stopped: $why. $left Full log: %TEMP%\brixo-laptop-setup.log. Try the setup again. If it stops again, ask Claude on the Hub's computer: hub doctor."
}
# The checks before Send, Delete and Pay read English words: stop before anything is installed.
if ((Get-UICulture).TwoLetterISOLanguageName -ne 'en') { Finish 'I can only click and type on a computer set to English, for safety.' }
# Ask the Hub first: if it cannot be reached, change nothing.
try { Invoke-WebRequest -UseBasicParsing -Uri "$hub/laptop/status" -Headers $auth | Out-Null }
catch { Finish "The Hub did not let this laptop in, so nothing was changed. Check that Tailscale is on, then run this again. The error was: $($_.Exception.Message)" }

Write-Host 'This takes a few minutes. Leave this window open.'
Write-Host '1 of 4: Getting the installer tool'
$uv = Join-Path $env:USERPROFILE '.local\bin\uv.exe'
if (-not (Test-Path $uv)) {
  $found = Get-Command uv -ErrorAction SilentlyContinue
  if ($found) { $uv = $found.Source }
  else {
    & powershell -NoProfile -ExecutionPolicy Bypass -Command 'irm https://astral.sh/uv/0.14.0/install.ps1 | iex'
    if (-not (Test-Path $uv)) { throw 'uv did not install' }
  }
}

Write-Host "2 of 4: Copying Brixo's program"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$changed = $true
StopBrixo
if (Test-Path $old) { Remove-Item -Recurse -Force $old }
if (Test-Path $app) { Rename-Item $app 'app.old' }
foreach ($name in $files.Keys) {
  $path = Join-Path $app ($name -replace '/', '\')
  New-Item -ItemType Directory -Force -Path (Split-Path $path) | Out-Null
  [IO.File]::WriteAllBytes($path, [Convert]::FromBase64String($files[$name]))
}
Write-Host '3 of 4: Installing the program (a few minutes the first time)'
Set-Location $app
& $uv sync --locked --no-dev
if ($LASTEXITCODE -ne 0) { throw 'uv could not install the program' }
Set-Location $env:TEMP

# Keep the click-and-type choice from before. A first install starts with it off.
$configFile = Join-Path $dir 'config.json'
$actions = $false
if (Test-Path $configFile) { try { $actions = [bool](Get-Content $configFile -Raw | ConvertFrom-Json).actions_on } catch { } }
$config = @{ hub = (($hub -replace '^http', 'ws') + '/laptop/link'); key = $key; actions_on = $actions } | ConvertTo-Json
Set-Content -Path $configFile -Encoding UTF8 -Value $config

$action = New-ScheduledTaskAction -Execute (Join-Path $app '.venv\Scripts\pythonw.exe') -Argument '-m brixo_laptop.main' -WorkingDirectory $app
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
# The first two keep it running on battery; the zero limit stops Windows ending it after 3 days.
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $task
$changed = $false # installed: from here a slow link is not a reason to undo
if (Test-Path $old) { Remove-Item -Recurse -Force $old -ErrorAction SilentlyContinue }

Write-Host '4 of 4: Waiting for the Hub to see your laptop'
$until = (Get-Date).AddSeconds(20)
while ((Get-Date) -lt $until) {
  $online = $false
  try { $online = (Invoke-RestMethod -UseBasicParsing -Uri "$hub/laptop/status" -Headers $auth -TimeoutSec 5).online } catch { }
  if ($online -and $actions) { Finish 'Connected. Brixo can still click and type, as before.' }
  if ($online) { Finish 'Connected. Brixo cannot click or type yet. Right-click the Brixo icon by the clock and turn on Let Brixo click and type. Then say: Brixo, open Notepad on my computer and type hello. To stop a job at any time, press Ctrl+Alt+B. Then close this window.' }
  Start-Sleep -Seconds 2
}
Finish 'Brixo is installed, but the Hub does not see your laptop yet. Check that Tailscale is on, wait a minute, then look at the Brixo icon by the clock. If it still says Not connected: Get a new code with hub laptop on the Hub''s computer, then type the short line again.'
