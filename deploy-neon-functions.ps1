param(
    [Parameter(Mandatory=$true)][string]$ProjectId,
    [string]$Branch = 'production',
    [string]$Profile = 'minishare-mega',
    [switch]$PlanOnly
)
$ErrorActionPreference = 'Stop'
$previous = @{}
$exitCode = 1
$stage = 'target'
try {
    # Confirm the target BEFORE loading any vault key.
    $projectOutput = & neon projects get $ProjectId --profile $Profile --output json --no-color
    if ($LASTEXITCODE -ne 0) { throw 'Project access failed.' }
    $projectValue = ($projectOutput -join "`n") | ConvertFrom-Json
    $project = if ($projectValue.project) { $projectValue.project } else { $projectValue }
    if ($project.name -cne 'MiniShareMega') { throw 'Refusing to deploy to another project.' }
    $stage = 'private-environment'
    . (Join-Path $PSScriptRoot 'scripts\load-neon-environment.ps1')
    $privateEnvironment = Get-MiniShareNeonEnvironment
    $redactions = @($privateEnvironment.MINISHARE_MASTER_KEY,$privateEnvironment.MINISHARE_DATABASE_URL)
    $userInfo = ([Uri]$privateEnvironment.MINISHARE_DATABASE_URL).UserInfo
    if ($userInfo.Contains(':')) { $redactions += [Uri]::UnescapeDataString($userInfo.Substring($userInfo.IndexOf(':')+1)) }
    foreach ($name in $privateEnvironment.Keys) {
        $previous[$name] = [Environment]::GetEnvironmentVariable($name,'Process')
        [Environment]::SetEnvironmentVariable($name,$privateEnvironment[$name],'Process')
    }
    $privateEnvironment.Clear()
    Push-Location $PSScriptRoot
    try {
        $command = if ($PlanOnly) { 'plan' } else { 'apply' }
        $arguments = @('config',$command,'--project-id',$ProjectId,'--branch',$Branch,
            '--profile',$Profile,'--config',(Join-Path $PSScriptRoot 'neon.ts'),'--no-color')
        if (-not $PlanOnly) { $arguments += '--no-env-pull' }
        # Capture output before emitting anything. No plaintext secret files.
        $stage = 'neon-command'
        $ErrorActionPreference = 'Continue'
        $output = & neon @arguments 2>&1
        $exitCode = $LASTEXITCODE
        $ErrorActionPreference = 'Stop'
        $text = $output -join "`n"
        foreach ($secret in $redactions) {
            if ($secret) { $text = $text.Replace($secret,'[REDACTED]') }
        }
        # Secret-bearing lines are not needed for deployment progress.
        $safeLines = $text -split "`n" | Where-Object { $_ -notmatch 'MINISHARE_MASTER_KEY|MINISHARE_DATABASE_URL|DATABASE_URL' }
        Write-Output ($safeLines -join "`n")
        Write-Output "Neon Functions $command finished with exit code $exitCode; target MiniShareMega."
    } finally { Pop-Location }
} catch {
    Write-Output 'Neon deployment stopped. No secret values are printed. Check the target project/profile and private local configuration.'
    Write-Output "Safe diagnostic: stage=$stage; type=$($_.Exception.GetType().Name)"
} finally {
    foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name,$previous[$name],'Process') }
    $redactions = $null
}
exit $exitCode
