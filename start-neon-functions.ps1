param([int]$Port = 8790, [switch]$VerifyOnly, [switch]$VerifyApi, [string]$VerifyUrl)
$ErrorActionPreference = 'Stop'
$previous = @{}
try {
    . (Join-Path $PSScriptRoot 'scripts\load-neon-environment.ps1')
    $privateEnvironment = Get-MiniShareNeonEnvironment
    foreach ($name in $privateEnvironment.Keys) {
        $previous[$name] = [Environment]::GetEnvironmentVariable($name,'Process')
        [Environment]::SetEnvironmentVariable($name,$privateEnvironment[$name],'Process')
    }
    $privateEnvironment.Clear()
    $previous['MINISHARE_PORT'] = $env:MINISHARE_PORT
    $previous['MINISHARE_VERIFY_URL'] = $env:MINISHARE_VERIFY_URL
    $env:MINISHARE_PORT = "$Port"
    if ($VerifyUrl) { $env:MINISHARE_VERIFY_URL = $VerifyUrl }
    Push-Location $PSScriptRoot
    try {
        if ($VerifyApi) { & node backend/verify-api.mjs }
        elseif ($VerifyOnly) { & node backend/verify-existing.mjs }
        else { & node backend/local.mjs }
        if ($LASTEXITCODE -ne 0) { throw 'Node backend stopped.' }
    } finally { Pop-Location }
} catch {
    # Do not echo caught exceptions; they may come from connection libraries.
    Write-Output 'Neon Functions adapter could not start/verify. No data was migrated or reinitialized.'
    exit 1
} finally {
    foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name,$previous[$name],'Process') }
}
