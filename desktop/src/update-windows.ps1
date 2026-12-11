param([int]$ParentPid,[string]$Source,[string]$Target,[string]$ExpectedHash,[string]$Ready)
$ErrorActionPreference='Stop'
$backup=Join-Path (Split-Path -Parent $Source) 'previous.exe'
$directory=Split-Path -Parent $Target
$replacement=Join-Path $directory ('.minishare-update-'+[guid]::NewGuid().ToString('N')+'.tmp')
$localBackup=Join-Path $directory ('.minishare-backup-'+[guid]::NewGuid().ToString('N')+'.tmp')
$changed=$false
try {
    if((Get-FileHash -LiteralPath $Source -Algorithm SHA256).Hash -ne $ExpectedHash){throw 'Invalid update hash'}
    if(-not(Test-Path -LiteralPath $Target)){throw 'Application no longer exists'}
    # Fail before closing the app if its directory cannot be written.
    Copy-Item -LiteralPath $Source -Destination $replacement
    if((Get-FileHash -LiteralPath $replacement -Algorithm SHA256).Hash -ne $ExpectedHash){throw 'Staged update hash mismatch'}
    [IO.File]::WriteAllText($Ready,'ready')
    $parent=Get-Process -Id $ParentPid -ErrorAction SilentlyContinue
    if($parent -and -not $parent.WaitForExit(120000)){throw 'Application did not exit; update cancelled'}
    Copy-Item -LiteralPath $Target -Destination $backup -Force
    for($i=0;$i -lt 30;$i++){
        try {[IO.File]::Replace($replacement,$Target,$localBackup);$changed=$true;break}
        catch {if($i -eq 29){throw};Start-Sleep -Milliseconds 500}
    }
    if((Get-FileHash -LiteralPath $Target -Algorithm SHA256).Hash -ne $ExpectedHash){throw 'Installed hash mismatch'}
    Start-Process -FilePath $Target
} catch {
    if($changed -and (Test-Path -LiteralPath $localBackup)){
        try {[IO.File]::Replace($localBackup,$Target,$null)}catch{}
    }
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show('MiniShare update failed. The previous version was kept. Check write permissions and try again.','MiniShare Update') | Out-Null
} finally {
    Remove-Item -LiteralPath $Ready -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $replacement -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $localBackup -Force -ErrorAction SilentlyContinue
}
