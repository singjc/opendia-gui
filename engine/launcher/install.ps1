# Put this OpenDIA on your PATH (Windows, current user only).
# Adds this folder (with OpenDIA.cmd) to the user PATH and removes folders of older
# OpenDIA installs from it. Run it again after moving this folder.
$ErrorActionPreference = 'Stop'
$here = (Resolve-Path -LiteralPath $PSScriptRoot).Path.TrimEnd('\')

# Files downloaded with a browser carry a "from the internet" mark that makes Windows warn.
Get-ChildItem -LiteralPath $here -Recurse -File | Unblock-File

$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
$current = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
$keep = @()
foreach ($entry in $current.Split(';')) {
  if (-not $entry) { continue }
  $expanded = [Environment]::ExpandEnvironmentVariables($entry).TrimEnd('\')
  if ($expanded -ieq $here) { continue }
  if (Test-Path -LiteralPath (Join-Path $expanded 'OpenDIA.cmd')) { continue }
  $keep += $entry
}
$keep += $here
$key.SetValue('Path', ($keep -join ';'), [Microsoft.Win32.RegistryValueKind]::ExpandString)
$key.Close()
# Setting a variable through .NET tells Windows to refresh the environment of new programs.
[Environment]::SetEnvironmentVariable('OPENDIA_HOME', $here, 'User')
Write-Output "OpenDIA is on your PATH. Open a new terminal, then run: OpenDIA --help"
