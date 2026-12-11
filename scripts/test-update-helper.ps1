$ErrorActionPreference='Stop'
$folder=Join-Path $env:LOCALAPPDATA ('Temp\opencode\updater-test-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $folder | Out-Null
try {
    $source=Join-Path $folder 'new.exe'
    $target=Join-Path $folder 'MiniShareMega.exe'
    Add-Type -TypeDefinition 'public class UpdateTestApp { public static void Main() { System.IO.File.WriteAllText(System.IO.Path.Combine(System.AppDomain.CurrentDomain.BaseDirectory,"launched.txt"),"new"); } }' -OutputAssembly $source -OutputType ConsoleApplication
    [IO.File]::WriteAllText($target,'old executable placeholder')
    $parent=Start-Process powershell.exe -ArgumentList '-NoProfile -NonInteractive -Command Start-Sleep -Seconds 2' -PassThru -WindowStyle Hidden
    $ready=Join-Path $folder 'helper.ready'
    $hash=(Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
    & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot '..\desktop\src\update-windows.ps1') -ParentPid $parent.Id -Source $source -Target $target -ExpectedHash $hash -Ready $ready
    if($LASTEXITCODE -ne 0){throw 'Helper process failed'}
    Start-Sleep -Milliseconds 1000
    if((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $hash){throw 'Installed file hash mismatch'}
    if((Get-Content -LiteralPath (Join-Path $folder 'previous.exe') -Raw) -ne 'old executable placeholder'){throw 'Backup was not preserved'}
    if((Get-Content -LiteralPath (Join-Path $folder 'launched.txt') -Raw) -ne 'new'){throw 'Updated application did not launch'}
    if(Test-Path -LiteralPath $ready){throw 'Ready marker not cleared'}
    Write-Output 'PASS: helper waited, backed up, replaced, hash-verified and launched a disposable application; production EXE untouched.'
}finally{
    Remove-Item -LiteralPath $folder -Recurse -Force
}
