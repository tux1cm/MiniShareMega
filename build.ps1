param([switch]$Desktop)
$ErrorActionPreference='Stop'
Push-Location $PSScriptRoot
try {
    Push-Location (Join-Path $PSScriptRoot 'web')
    try {
        & npm ci --ignore-scripts --no-audit --no-fund
        if($LASTEXITCODE -ne 0){throw 'npm ci failed'}
        & npm run build
        if($LASTEXITCODE -ne 0){throw 'Web bundle failed'}
        & npm run check
        if($LASTEXITCODE -ne 0){throw 'Web checks failed'}
    } finally {Pop-Location}
    & cargo test --release --locked
    if($LASTEXITCODE -ne 0){throw 'Rust tests failed'}
    & cargo build --release --locked
    if($LASTEXITCODE -ne 0){throw 'Backend build failed'}
    $release=Join-Path $PSScriptRoot 'release'
    New-Item -ItemType Directory -Force $release | Out-Null
    Copy-Item 'target\release\minishare-mega.exe' (Join-Path $release 'MiniShareBackend.exe')
    if($Desktop){
        & cargo build --manifest-path desktop/Cargo.toml --release --locked
        if($LASTEXITCODE -ne 0){throw 'Desktop build failed'}
        Copy-Item 'desktop\target\release\minishare-desktop.exe' (Join-Path $release 'MiniShareMega.exe')
    }
    Write-Host 'Build completed. This does not certify live MEGA/Neon/Android.'
} finally {Pop-Location}
