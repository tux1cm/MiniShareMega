param([Parameter(Mandatory=$true)][string]$BackendUrl)
$ErrorActionPreference='Stop'
& node (Join-Path $PSScriptRoot 'build-pages.mjs') $BackendUrl
if($LASTEXITCODE -ne 0){throw 'Web packaging failed'}
