# The short line `irm <hub>/laptop | iex` runs this in your PowerShell window. It holds no key and no code.
& {
  $ErrorActionPreference = 'Stop'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Write-Host "This installs Brixo's computer control: a small program in BrixoLaptop inside your Windows user folder, and uv, a free tool that sets it up. It starts when you sign in to Windows and adds an icon by the clock. It works with English Windows and English apps only: the checks before Send, Delete and Pay look for English words. Close this window now if you do not want it."
  for ($try = 1; $try -le 3; $try++) {
    $body = @{ code = [string](Read-Host 'Code') } | ConvertTo-Json
    try {
      $script = (Invoke-WebRequest -UseBasicParsing -Method Post -Uri '__HUB__/laptop/setup.ps1' -ContentType 'application/json' -Body $body).Content
    } catch {
      if (-not $_.Exception.Response) { throw } # no answer at all: show the red text
      $status = [int]$_.Exception.Response.StatusCode
      if ($status -ne 403) { Write-Host "Your Hub answered with an error ($status). On the Hub's computer, ask Claude: hub doctor."; return }
      Write-Host "That code is wrong, used or too old. For a new one, run hub laptop on the Hub's computer."
      continue
    }
    $file = Join-Path $env:TEMP ("brixo-setup-" + [guid]::NewGuid().ToString('N') + ".ps1")
    try {
      [IO.File]::WriteAllText($file, $script, (New-Object Text.UTF8Encoding $true))
      & powershell -NoProfile -ExecutionPolicy Bypass -File $file
    } finally { Remove-Item -Force $file -ErrorAction SilentlyContinue } # it holds the link key
    return
  }
  Write-Host 'Stopped. Nothing was installed. Get a new code, then type the short line again.'
}
