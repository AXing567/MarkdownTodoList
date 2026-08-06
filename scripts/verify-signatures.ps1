. (Join-Path $PSScriptRoot "signing-common.ps1")

$projectRoot = Get-ProjectRoot
$config = Read-SigningConfig
$version = Get-ProjectVersion
$windowsArtifact = Join-Path $projectRoot "release\Markdown TodoList $version.exe"
$androidArtifact = Join-Path $projectRoot "release\MarkdownTodoList-android-release-$version.apk"

Test-WindowsArtifactSignature $windowsArtifact $config -RequireTrusted | Format-List
Test-AndroidArtifactSignature $androidArtifact $config | Format-List
