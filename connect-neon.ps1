param(
    [switch]$InitializeNew,
    [switch]$NonInteractive,
    [int]$Port = 8789
)
$ErrorActionPreference = 'Stop'

# This launcher runs the already-built backend. No build or migration.
# ConvertFrom-SecureString uses Windows DPAPI for the current Windows user.
$homeDir = Join-Path $env:LOCALAPPDATA 'MiniShareMega'
$secretFile = Join-Path $homeDir 'neon-connection.dpapi'
$binary = Join-Path $PSScriptRoot 'target\release\minishare-mega.exe'
$variables = @('MINISHARE_DATABASE_URL','MINISHARE_DATA_DIR','MINISHARE_PORT','MINISHARE_BIND')
$previous = @{}
foreach ($name in $variables) { $previous[$name] = [Environment]::GetEnvironmentVariable($name,'Process') }
$secret = $null
$pointer = [IntPtr]::Zero
$url = $null
$stage = 'preflight'

try {
    if (-not (Test-Path $binary)) { throw 'Backend executable missing. No build was started.' }
    if ($Port -lt 1024 -or $Port -gt 65535) { throw 'Invalid local port.' }
    if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
        throw 'Selected port is busy. Existing backend was NOT stopped.'
    }
    Write-Host 'MiniShareMega - NEW Neon database only. Existing local data is NOT migrated.'
    if ($InitializeNew) {
        $confirmation = Read-Host 'Confirm this is the NEW MiniShareMega project by typing MiniShareMega'
        if ($confirmation -cne 'MiniShareMega') { throw 'Cancelled. Database was not contacted.' }
    }
    if (Test-Path $secretFile) {
        $stage = 'read-dpapi'
        $ciphertext = (Get-Content -Raw $secretFile).Trim()
        $secret = ConvertTo-SecureString -String $ciphertext
    } else {
        $stage = 'read-input'
        if ($NonInteractive) { throw 'Saved Neon connection unavailable; use the interactive launcher.' }
        $secret = Read-Host 'Paste ONLY the postgresql:// connection string from Neon Connect (hidden)' -AsSecureString
    }
    $stage = 'decode-dpapi'
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $url = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer).Trim()
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    $pointer = [IntPtr]::Zero
    $uri = $null
    $stage = 'validate-url'
    if (-not [Uri]::TryCreate($url,[UriKind]::Absolute,[ref]$uri)) {
        throw 'Invalid connection string. Paste the URL only, not a psql command.'
    }
    if ($uri.Scheme -notin @('postgres','postgresql') -or
        -not $uri.Host.EndsWith('.neon.tech') -or
        [string]::IsNullOrWhiteSpace($uri.UserInfo) -or
        $uri.AbsolutePath -in @('','/') -or $uri.Fragment) {
        throw 'Expected a Neon PostgreSQL connection URL including database and credentials.'
    }
    # Enforce verified TLS. Do not print or log the resulting URL.
    if ($url -match '(?i)([?&])sslmode=[^&]*') {
        $url = [regex]::Replace($url,'(?i)([?&])sslmode=[^&]*','${1}sslmode=verify-full')
    } else {
        $url += $(if ($url.Contains('?')) { '&' } else { '?' }) + 'sslmode=verify-full'
    }
    $env:MINISHARE_DATABASE_URL = $url
    $stage = 'prepare-environment'
    $env:MINISHARE_DATA_DIR = Join-Path $homeDir 'backend-neon'
    $env:MINISHARE_PORT = "$Port"
    $env:MINISHARE_BIND = '127.0.0.1'
    if (-not (Test-Path $secretFile)) {
        New-Item -ItemType Directory -Force -Path $homeDir | Out-Null
        # Store only DPAPI ciphertext, never a plaintext .env.
        $secret | ConvertFrom-SecureString | Set-Content -Path $secretFile -Encoding ASCII
    }
    $url = $null
    $stage = 'start-backend'
    Write-Host "Starting existing backend at http://localhost:$Port (Neon)."
    Write-Host 'The SQLite backend and its test catalog remain unchanged.'
    $arguments = @()
    if ($InitializeNew) { $arguments += '--init-new-db' }
    & $binary @arguments
    if ($LASTEXITCODE -ne 0) { throw 'Neon backend did not start. Review the fixed diagnostic above; do not share credentials.' }
} catch {
    # Only fixed launcher/backend diagnostics are safe to show. Never dump $_,
    # exception traces, process environments, or the connection string.
    Write-Host 'Neon connection stopped or failed. Existing local data is unchanged.' -ForegroundColor Yellow
    Write-Host 'Check URL format, NEW-project confirmation, network, and whether port 8789 is free.'
    Write-Host "Safe diagnostic: step=$stage; type=$($_.Exception.GetType().Name)"
    if (-not $NonInteractive) { Read-Host 'Press Enter to close' | Out-Null }
} finally {
    if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    if ($secret) { $secret.Dispose() }
    $url = $null
    foreach ($name in $variables) { [Environment]::SetEnvironmentVariable($name,$previous[$name],'Process') }
}
