$ErrorActionPreference = 'Stop'
$installer = Join-Path $PSScriptRoot 'install.ps1'
if ([IO.File]::GetAttributes($installer) -band [IO.FileAttributes]::ReparsePoint) {
    throw 'Unexpected installer reparse point.'
}
& $installer -Uninstall
