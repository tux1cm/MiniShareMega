param([switch]$InitializeOnly)
$ErrorActionPreference='Stop'
$env:JAVA_HOME='C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME=Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$env:ANDROID_SDK_ROOT=$env:ANDROID_HOME
if(-not(Test-Path (Join-Path $env:JAVA_HOME 'bin\java.exe'))){throw 'Android Studio JDK not found'}
if(-not(Test-Path (Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe'))){throw 'Android SDK not found'}
$ndk=Get-ChildItem (Join-Path $env:ANDROID_HOME 'ndk') -Directory | Sort-Object Name -Descending | Select-Object -First 1
if(-not $ndk){throw 'Android NDK not installed'}
$env:NDK_HOME=$ndk.FullName
$env:PATH=(Join-Path $env:JAVA_HOME 'bin')+';'+$env:PATH
Push-Location $PSScriptRoot
try {
    if(-not(Test-Path 'gen\android')){
        & npm run tauri -- android init --ci
        if($LASTEXITCODE -ne 0){throw 'Android project initialization failed'}
    }
    if(-not $InitializeOnly){
        & npm run tauri -- android build --debug --target aarch64 --apk true
        if($LASTEXITCODE -ne 0){throw 'Android APK build failed'}
    }
} finally {Pop-Location}
