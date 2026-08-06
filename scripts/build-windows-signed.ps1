param([switch]$SkipBuild)

. (Join-Path $PSScriptRoot "signing-common.ps1")

$projectRoot = Get-ProjectRoot
$config = Read-SigningConfig
$secrets = Read-SigningSecrets
$version = Get-ProjectVersion
$artifactPath = Join-Path $projectRoot "release\Markdown TodoList $version.exe"

if (-not $SkipBuild) {
  Invoke-CheckedCommand "npm.cmd" @("run", "dist") $projectRoot
}

Assert-FileExists $artifactPath "Windows portable artifact"
$windowsPasswordPlain = Convert-SecureStringToPlainText $secrets.WindowsPfxPassword
$env:MARKDOWN_TODOLIST_WINDOWS_PFX_PASSWORD = $windowsPasswordPlain

try {
  $java = (Get-Command java.exe -ErrorAction Stop).Source
  $tsaUrls = [string]::Join(",", @($config.windows.tsaUrls))
  Invoke-CheckedCommand $java @(
    "-jar", [string]$config.windows.jsignPath,
    "sign",
    "--keystore", [string]$config.windows.pfxPath,
    "--storetype", "PKCS12",
    "--storepass", "env:MARKDOWN_TODOLIST_WINDOWS_PFX_PASSWORD",
    "--alg", "SHA-256",
    "--tsaurl", $tsaUrls,
    "--tsmode", "RFC3161",
    "--tsretries", "3",
    "--tsretrywait", "2",
    "--name", "Markdown TodoList",
    "--url", "https://github.com/AXing567/MarkdownTodoList",
    "--replace",
    $artifactPath
  )
} finally {
  $env:MARKDOWN_TODOLIST_WINDOWS_PFX_PASSWORD = $null
  $windowsPasswordPlain = $null
}

$result = Test-WindowsArtifactSignature $artifactPath $config
$result | Format-List
