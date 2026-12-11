param([switch]$InitializeOnly,[switch]$Release)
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
    # gen/android is regenerated locally, so reapply the tracked build requirements.
    # Kotlin's incremental path cache is unreliable when Gradle and sources are on different drives.
    $properties='gen\android\gradle.properties'
    $settings=Get-Content -LiteralPath $properties -Raw
    foreach($setting in @('kotlin.incremental=false','kotlin.compiler.execution.strategy=in-process','org.gradle.workers.max=2')){
        $key=($setting -split '=',2)[0]
        $settings=[regex]::Replace($settings,'(?m)^'+[regex]::Escape($key)+'=.*\r?\n?','')
        $settings=$settings.TrimEnd()+"`n"+$setting+"`n"
    }
    Set-Content -LiteralPath $properties -Value $settings -NoNewline
    $appGradle='gen\android\app\build.gradle.kts'
    $gradle=Get-Content -LiteralPath $appGradle -Raw
    if($gradle -match 'minSdk = 24'){
        Set-Content -LiteralPath $appGradle -Value ($gradle -replace 'minSdk = 24','minSdk = 29') -NoNewline
    }
    $stringsPath='gen\android\app\src\main\res\values\strings.xml'
    $strings=Get-Content -LiteralPath $stringsPath -Raw
    $strings=$strings -replace '<string name="app_name">.*?</string>','<string name="app_name">"MiniShare"</string>'
    $strings=$strings -replace '<string name="main_activity_title">.*?</string>','<string name="main_activity_title">"MiniShare"</string>'
    Set-Content -LiteralPath $stringsPath -Value $strings -NoNewline
    $iconSource=Join-Path (Split-Path $PSScriptRoot -Parent) 'design\minishare-logo.svg'
    $iconTemp=Join-Path ([System.IO.Path]::GetTempPath()) ('minishare-android-icons-'+[guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $iconTemp | Out-Null
    try {
        & npm run tauri -- icon $iconSource -o $iconTemp | Out-Null
        if($LASTEXITCODE -ne 0){throw 'Android icon generation failed'}
        $res='gen\android\app\src\main\res'
        foreach($density in @('mipmap-mdpi','mipmap-hdpi','mipmap-xhdpi','mipmap-xxhdpi','mipmap-xxxhdpi')){
            foreach($name in @('ic_launcher.png','ic_launcher_round.png','ic_launcher_foreground.png')){
                Copy-Item -LiteralPath (Join-Path $iconTemp "android\$density\$name") -Destination (Join-Path $res "$density\$name") -Force
            }
        }
        $anydpi=Join-Path $res 'mipmap-anydpi-v26'
        New-Item -ItemType Directory -Path $anydpi -Force | Out-Null
        Copy-Item -LiteralPath (Join-Path $iconTemp 'android\mipmap-anydpi-v26\ic_launcher.xml') -Destination (Join-Path $anydpi 'ic_launcher.xml') -Force
        Copy-Item -LiteralPath (Join-Path $iconTemp 'android\mipmap-anydpi-v26\ic_launcher.xml') -Destination (Join-Path $anydpi 'ic_launcher_round.xml') -Force
        $background=Join-Path $res 'values\ic_launcher_background.xml'
        Copy-Item -LiteralPath (Join-Path $iconTemp 'android\values\ic_launcher_background.xml') -Destination $background -Force
        (Get-Content -LiteralPath $background -Raw) -replace '#FFFFFF','#081A2E' | Set-Content -LiteralPath $background -NoNewline
    } finally {Remove-Item -LiteralPath $iconTemp -Recurse -Force}
    if(-not $InitializeOnly){
        if($Release){
            & npm run tauri -- android build --target aarch64 --apk
        }else{
            & npm run tauri -- android build --debug --target aarch64 --apk
        }
        if($LASTEXITCODE -ne 0){throw 'Android APK build failed'}
        if($Release){
            # Local testing identity, not a production distribution certificate.
            # Preserve the existing certificate for in-place Android upgrades.
            # Keep a dedicated key copy outside the repository, not a disposable SDK debug key.
            $keyHome=Join-Path $env:APPDATA 'MiniShareMega-release'
            $keystore=Join-Path $keyHome 'android.keystore'
            if(-not(Test-Path $keystore)){
                $previous=Join-Path $env:USERPROFILE '.android\debug.keystore'
                if(-not(Test-Path $previous)){throw 'Existing Android signing key missing; do not generate a replacement'}
                New-Item -ItemType Directory -Path $keyHome -Force | Out-Null
                Copy-Item -LiteralPath $previous -Destination $keystore
            }
            $tools=Get-ChildItem (Join-Path $env:ANDROID_HOME 'build-tools') -Directory |
                Where-Object {Test-Path (Join-Path $_.FullName 'apksigner.bat')} |
                Sort-Object {[version]$_.Name} -Descending | Select-Object -First 1
            if(-not $tools){throw 'Android signing tools not found'}
            $apk=Get-ChildItem 'gen\android\app\build\outputs\apk' -Recurse -Filter '*release-unsigned.apk' |
                Sort-Object LastWriteTime -Descending | Select-Object -First 1
            if(-not $apk){throw 'Unsigned release APK not found'}
            $signTemp=Join-Path ([System.IO.Path]::GetTempPath()) ('minishare-apk-sign-'+[guid]::NewGuid().ToString('N'))
            New-Item -ItemType Directory -Path $signTemp | Out-Null
            try{
                $aligned=Join-Path $signTemp 'aligned.apk'
                $signed=Join-Path $signTemp 'signed.apk'
                & (Join-Path $tools.FullName 'zipalign.exe') -P 16 -f 4 $apk.FullName $aligned
                if($LASTEXITCODE -ne 0){throw 'APK alignment failed'}
                & (Join-Path $tools.FullName 'apksigner.bat') sign --ks $keystore --ks-key-alias androiddebugkey --ks-pass pass:android --key-pass pass:android --out $signed $aligned
                if($LASTEXITCODE -ne 0){throw 'APK signing failed'}
                & (Join-Path $tools.FullName 'apksigner.bat') verify $signed
                if($LASTEXITCODE -ne 0){throw 'APK signature verification failed'}
                $output=Join-Path (Split-Path $PSScriptRoot -Parent) 'release\MiniShareMega.apk'
                Copy-Item -LiteralPath $signed -Destination $output -Force
                Get-Item -LiteralPath $output | Select-Object FullName,Length
                Get-FileHash -LiteralPath $output -Algorithm SHA256
            }finally{Remove-Item -LiteralPath $signTemp -Recurse -Force}
        }
    }
} finally {Pop-Location}
