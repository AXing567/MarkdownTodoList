param([switch]$SkipWebBuild)

. (Join-Path $PSScriptRoot "signing-common.ps1")

$projectRoot = Get-ProjectRoot
$config = Read-SigningConfig
$secrets = Read-SigningSecrets
$version = Get-ProjectVersion
$sourcePath = Join-Path $projectRoot "android\app\build\outputs\apk\release\app-release.apk"
$artifactPath = Join-Path $projectRoot "release\MarkdownTodoList-android-release-$version.apk"

if (-not $SkipWebBuild) {
  Invoke-CheckedCommand "npm.cmd" @("run", "build:pwa") $projectRoot
  Invoke-CheckedCommand "npm.cmd" @("run", "android:sync") $projectRoot
}

$androidStorePasswordPlain = Convert-SecureStringToPlainText $secrets.AndroidStorePassword
$androidKeyPasswordPlain = Convert-SecureStringToPlainText $secrets.AndroidKeyPassword
$env:MARKDOWN_TODOLIST_ANDROID_KEYSTORE = [string]$config.android.keystorePath
$env:MARKDOWN_TODOLIST_ANDROID_STORE_PASSWORD = $androidStorePasswordPlain
$env:MARKDOWN_TODOLIST_ANDROID_KEY_ALIAS = [string]$config.android.keyAlias
$env:MARKDOWN_TODOLIST_ANDROID_KEY_PASSWORD = $androidKeyPasswordPlain

try {
  Invoke-CheckedCommand "node.exe" @("scripts/build-android.cjs", "release") $projectRoot
} finally {
  $env:MARKDOWN_TODOLIST_ANDROID_KEYSTORE = $null
  $env:MARKDOWN_TODOLIST_ANDROID_STORE_PASSWORD = $null
  $env:MARKDOWN_TODOLIST_ANDROID_KEY_ALIAS = $null
  $env:MARKDOWN_TODOLIST_ANDROID_KEY_PASSWORD = $null
  $androidStorePasswordPlain = $null
  $androidKeyPasswordPlain = $null
}

Assert-FileExists $sourcePath "Signed Android release APK"
New-Item -ItemType Directory -Path (Split-Path $artifactPath -Parent) -Force | Out-Null
Copy-Item -LiteralPath $sourcePath -Destination $artifactPath -Force

$result = Test-AndroidArtifactSignature $artifactPath $config
$result | Format-List
