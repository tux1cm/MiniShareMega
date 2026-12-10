# Dot-source only. Secrets are returned to the calling process, never printed or
# written as plaintext. Reads ONLY the new MiniShareMega credential namespace.
function Get-MiniShareNeonEnvironment {
    $ErrorActionPreference = 'Stop'
    $homeDir = Join-Path $env:LOCALAPPDATA 'MiniShareMega'
    $secretFile = Join-Path $homeDir 'neon-connection.dpapi'
    $dataDir = Join-Path $homeDir 'backend-neon'
    if (-not (Test-Path $secretFile) -or -not (Test-Path $dataDir)) {
        throw 'Existing MiniShareMega Neon configuration is required.'
    }
    $secure = $null
    $pointer = [IntPtr]::Zero
    try {
        $secure = ConvertTo-SecureString -String ([IO.File]::ReadAllText($secretFile).Trim())
        $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
        $url = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer).Trim()
    } finally {
        if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
        if ($secure) { $secure.Dispose() }
    }
    if ($url -match '(?i)([?&])sslmode=[^&]*') {
        $url = [regex]::Replace($url,'(?i)([?&])sslmode=[^&]*','${1}sslmode=verify-full')
    } else {
        $url += $(if ($url.Contains('?')) { '&' } else { '?' }) + 'sslmode=verify-full'
    }
    $fullPath = [IO.Path]::GetFullPath($dataDir)
    if (-not $fullPath.StartsWith('\\?\')) { $fullPath = '\\?\' + $fullPath }
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $identity = -join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes("$fullPath|$url")) | ForEach-Object { $_.ToString('x2') })
    } finally { $sha.Dispose() }
    if (-not ('MiniShareCredentialBridge' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MiniShareCredentialBridge {
    [StructLayout(LayoutKind.Sequential)]
    private struct Credential {
        public uint Flags, Type;
        public IntPtr TargetName, Comment;
        public long LastWritten;
        public uint BlobSize;
        public IntPtr Blob;
        public uint Persist, AttributeCount;
        public IntPtr Attributes, TargetAlias, UserName;
    }
    [DllImport("advapi32.dll", EntryPoint="CredReadW", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern bool CredRead(string target, uint type, uint flags, out IntPtr credential);
    [DllImport("advapi32.dll")] private static extern void CredFree(IntPtr pointer);
    public static byte[] ReadMasterKey(string identity) {
        IntPtr pointer;
        if (!CredRead(identity + ".MiniShareMega/RustBackend/v1", 1, 0, out pointer))
            throw new InvalidOperationException("Existing MiniShareMega master key unavailable.");
        try {
            var credential = (Credential)Marshal.PtrToStructure(pointer, typeof(Credential));
            if (credential.BlobSize != 32) throw new InvalidOperationException("Invalid master key size.");
            var bytes = new byte[32];
            Marshal.Copy(credential.Blob, bytes, 0, 32);
            return bytes;
        } finally { CredFree(pointer); }
    }
}
'@
    }
    $key = [MiniShareCredentialBridge]::ReadMasterKey($identity)
    try {
        return @{
            MINISHARE_DATABASE_URL = $url
            MINISHARE_MASTER_KEY = [Convert]::ToBase64String($key)
            MINISHARE_ALLOWED_ORIGINS = 'https://tux1cm.github.io'
        }
    } finally { [Array]::Clear($key,0,$key.Length); $url = $null }
}
