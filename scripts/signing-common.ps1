Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$script:SigningConfigFileName = "signing-config.json"
$script:SigningSecretsFileName = "signing-secrets.clixml"
$script:JsignSha256 = "602A51C3545A6DC4FB99BD2EA7152B26D1345916D0C93DDFBD5936CB735AF91C"
$script:WindowsPasswordEnvironmentVariable = "MARKDOWN_TODOLIST_WINDOWS_PFX_PASSWORD"
$script:AndroidKeystoreEnvironmentVariable = "MARKDOWN_TODOLIST_ANDROID_KEYSTORE"
$script:AndroidStorePasswordEnvironmentVariable = "MARKDOWN_TODOLIST_ANDROID_STORE_PASSWORD"
$script:AndroidKeyAliasEnvironmentVariable = "MARKDOWN_TODOLIST_ANDROID_KEY_ALIAS"
$script:AndroidKeyPasswordEnvironmentVariable = "MARKDOWN_TODOLIST_ANDROID_KEY_PASSWORD"

function Get-ProjectRoot {
  return (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
}

function Get-SigningVaultPath {
  if ($env:MARKDOWN_TODOLIST_SIGNING_VAULT) {
    $vaultPath = [IO.Path]::GetFullPath($env:MARKDOWN_TODOLIST_SIGNING_VAULT)
  } else {
    $vaultPath = Join-Path $env:USERPROFILE "Documents\MarkdownTodoList-signing"
  }

  $projectRoot = [IO.Path]::GetFullPath((Get-ProjectRoot)).TrimEnd([IO.Path]::DirectorySeparatorChar)
  $normalizedVaultPath = [IO.Path]::GetFullPath($vaultPath).TrimEnd([IO.Path]::DirectorySeparatorChar)
  $projectPrefix = $projectRoot + [IO.Path]::DirectorySeparatorChar
  if (
    $normalizedVaultPath.Equals($projectRoot, [StringComparison]::OrdinalIgnoreCase) -or
    $normalizedVaultPath.StartsWith($projectPrefix, [StringComparison]::OrdinalIgnoreCase)
  ) {
    throw "Signing vault must be outside the project repository. Choose a private path such as '$env:USERPROFILE\Documents\MarkdownTodoList-signing'."
  }

  return $normalizedVaultPath
}

function Get-SigningVaultFiles {
  $vaultPath = Get-SigningVaultPath
  return [PSCustomObject]@{
    VaultPath = $vaultPath
    ConfigPath = Join-Path $vaultPath $script:SigningConfigFileName
    SecretsPath = Join-Path $vaultPath $script:SigningSecretsFileName
  }
}

function Read-SigningConfig {
  $files = Get-SigningVaultFiles
  Assert-FileExists $files.ConfigPath "Signing config"

  try {
    $config = Get-Content -Raw -LiteralPath $files.ConfigPath | ConvertFrom-Json
  } catch {
    throw "Signing config is unreadable. Run 'npm run signing:setup' after restoring the signing vault."
  }

  if ($config.version -ne 1) {
    throw "Unsupported signing config version '$($config.version)'."
  }

  foreach ($propertyPath in @(
    "windows.pfxPath",
    "windows.certificatePath",
    "windows.certificateSha256",
    "windows.jsignPath",
    "windows.jsignSha256",
    "android.keystorePath",
    "android.certificatePath",
    "android.keyAlias",
    "android.certificateSha256"
  )) {
    $segments = $propertyPath.Split(".")
    $value = $config
    foreach ($segment in $segments) {
      $property = $value.PSObject.Properties[$segment]
      if ($null -eq $property) {
        throw "Signing config is missing '$propertyPath'."
      }
      $value = $property.Value
    }
    if ([string]::IsNullOrWhiteSpace([string]$value)) {
      throw "Signing config value '$propertyPath' is empty."
    }
  }

  Assert-FileExists ([string]$config.windows.pfxPath) "Windows PFX"
  Assert-FileExists ([string]$config.windows.certificatePath) "Windows public certificate"
  Assert-FileExists ([string]$config.windows.jsignPath) "Jsign CLI"
  Assert-FileExists ([string]$config.android.keystorePath) "Android release keystore"
  Assert-FileExists ([string]$config.android.certificatePath) "Android public certificate"

  $configuredJsignSha256 = Normalize-CertificateFingerprint ([string]$config.windows.jsignSha256)
  if ($configuredJsignSha256 -ne $script:JsignSha256) {
    throw "Signing config contains an unsupported Jsign SHA-256 fingerprint."
  }
  $actualJsignSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath ([string]$config.windows.jsignPath)).Hash
  if ($actualJsignSha256 -ne $script:JsignSha256) {
    throw "Jsign SHA-256 mismatch. Restore the pinned Jsign 7.5 tool before signing."
  }
  return $config
}

function Read-SigningSecrets {
  $files = Get-SigningVaultFiles
  Assert-FileExists $files.SecretsPath "DPAPI signing secrets"

  try {
    $secrets = Import-Clixml -LiteralPath $files.SecretsPath
  } catch {
    throw "Signing secrets cannot be decrypted for the current Windows user. Restore the vault on its original account or recreate the signing identities."
  }

  foreach ($name in @("WindowsPfxPassword", "AndroidStorePassword", "AndroidKeyPassword")) {
    $property = $secrets.PSObject.Properties[$name]
    if ($null -eq $property -or $property.Value -isnot [Security.SecureString]) {
      throw "DPAPI signing secrets are missing '$name'."
    }
  }

  return $secrets
}

function Convert-SecureStringToPlainText {
  param([Parameter(Mandatory = $true)][Security.SecureString]$SecureString)

  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecureString)
  try {
    return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
  }
}

function Assert-FileExists {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Label
  )

  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    throw "$Label is missing at '$Path'. Run 'npm run signing:setup' or restore the signing vault."
  }
}

function Invoke-CheckedCommand {
  param(
    [Parameter(Mandatory = $true)][string]$FilePath,
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [string]$WorkingDirectory
  )

  if ($WorkingDirectory) {
    Push-Location $WorkingDirectory
  }

  try {
    & $FilePath @Arguments
    if ($LASTEXITCODE -ne 0) {
      throw "Command '$FilePath' failed with exit code $LASTEXITCODE."
    }
  } finally {
    if ($WorkingDirectory) {
      Pop-Location
    }
  }
}

function Get-ProjectVersion {
  $packagePath = Join-Path (Get-ProjectRoot) "package.json"
  $package = Get-Content -Raw -LiteralPath $packagePath | ConvertFrom-Json
  if ([string]::IsNullOrWhiteSpace([string]$package.version)) {
    throw "package.json does not contain a version."
  }
  return [string]$package.version
}

function Get-CertificateSha256 {
  param([Parameter(Mandatory = $true)][Security.Cryptography.X509Certificates.X509Certificate2]$Certificate)

  $sha256 = [Security.Cryptography.SHA256]::Create()
  try {
    $hash = $sha256.ComputeHash($Certificate.RawData)
    return ([BitConverter]::ToString($hash)).Replace("-", "")
  } finally {
    $sha256.Dispose()
  }
}

function Normalize-CertificateFingerprint {
  param([Parameter(Mandatory = $true)][string]$Fingerprint)
  return ($Fingerprint -replace "[^0-9A-Fa-f]", "").ToUpperInvariant()
}

function Get-AndroidSdkRoot {
  foreach ($candidate in @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT)) {
    if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Container)) {
      return [IO.Path]::GetFullPath($candidate)
    }
  }

  $propertiesPath = Join-Path (Get-ProjectRoot) "android\local.properties"
  if (Test-Path -LiteralPath $propertiesPath -PathType Leaf) {
    $sdkLine = Get-Content -LiteralPath $propertiesPath | Where-Object { $_ -match "^sdk\.dir=" } | Select-Object -First 1
    if ($sdkLine) {
      $sdkPath = ($sdkLine -replace "^sdk\.dir=", "") -replace "\\:", ":"
      $sdkPath = $sdkPath -replace "\\\\", "\"
      if (Test-Path -LiteralPath $sdkPath -PathType Container) {
        return [IO.Path]::GetFullPath($sdkPath)
      }
    }
  }

  throw "Android SDK was not found through ANDROID_HOME, ANDROID_SDK_ROOT, or android/local.properties."
}

function Get-AndroidBuildTool {
  param([Parameter(Mandatory = $true)][string]$ToolName)

  $buildToolsRoot = Join-Path (Get-AndroidSdkRoot) "build-tools"
  if (-not (Test-Path -LiteralPath $buildToolsRoot -PathType Container)) {
    throw "Android build-tools are missing under '$buildToolsRoot'."
  }

  $tool = Get-ChildItem -LiteralPath $buildToolsRoot -Directory |
    Sort-Object { [version](($_.Name -replace "[^0-9.]", "").Trim(".")) } -Descending |
    ForEach-Object { Join-Path $_.FullName $ToolName } |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
    Select-Object -First 1

  if (-not $tool) {
    throw "Android build tool '$ToolName' was not found under '$buildToolsRoot'."
  }
  return $tool
}

function Test-WindowsArtifactSignature {
  param(
    [Parameter(Mandatory = $true)][string]$ArtifactPath,
    [Parameter(Mandatory = $true)]$Config,
    [switch]$RequireTrusted
  )

  Assert-FileExists $ArtifactPath "Windows artifact"
  $signature = Get-AuthenticodeSignature -LiteralPath $ArtifactPath
  if ($null -eq $signature.SignerCertificate) {
    throw "Windows signature does not contain a signer certificate."
  }
  if ($null -eq $signature.TimeStamperCertificate) {
    throw "Windows signature does not contain an RFC3161 timestamp."
  }

  $actualFingerprint = Normalize-CertificateFingerprint (Get-CertificateSha256 $signature.SignerCertificate)
  $expectedFingerprint = Normalize-CertificateFingerprint ([string]$Config.windows.certificateSha256)
  if ($actualFingerprint -ne $expectedFingerprint) {
    throw "Windows signer fingerprint '$actualFingerprint' does not match the configured release certificate."
  }

  $isTrusted = $signature.Status -eq [Management.Automation.SignatureStatus]::Valid
  $isExpectedUntrustedChain = $signature.Status -eq [Management.Automation.SignatureStatus]::UnknownError
  if (-not $isTrusted -and -not $isExpectedUntrustedChain) {
    throw "Windows signature verification failed with status '$($signature.Status)': $($signature.StatusMessage)"
  }
  if ($RequireTrusted -and -not $isTrusted) {
    throw "Windows signature and timestamp are valid, but the self-signed publisher is not trusted as a current-user root. Run 'npm run signing:trust-windows' in a private interactive terminal, accept the Windows certificate warning once, then verify again."
  }

  $artifact = Get-Item -LiteralPath $ArtifactPath
  return [PSCustomObject]@{
    Platform = "Windows"
    Name = $artifact.Name
    Bytes = $artifact.Length
    Sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $ArtifactPath).Hash
    SignerSha256 = $actualFingerprint
    TimestampSubject = $signature.TimeStamperCertificate.Subject
    TrustStatus = if ($isTrusted) { "Valid" } else { "CurrentUserRootTrustRequired" }
  }
}

function Test-AndroidArtifactSignature {
  param(
    [Parameter(Mandatory = $true)][string]$ArtifactPath,
    [Parameter(Mandatory = $true)]$Config
  )

  Assert-FileExists $ArtifactPath "Android artifact"
  $apkSigner = Get-AndroidBuildTool "apksigner.bat"
  $output = & $apkSigner verify --verbose --print-certs $ArtifactPath 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Android signature verification failed: $($output -join [Environment]::NewLine)"
  }

  $outputText = $output -join [Environment]::NewLine
  if ($outputText -notmatch "Verified using v2 scheme \(APK Signature Scheme v2\): true") {
    throw "Android artifact is not verified with APK Signature Scheme v2."
  }
  if ($outputText -notmatch "Signer #1 certificate SHA-256 digest:\s*([0-9a-fA-F]+)") {
    throw "Android signer SHA-256 fingerprint was not reported by apksigner."
  }

  $actualFingerprint = Normalize-CertificateFingerprint $Matches[1]
  $expectedFingerprint = Normalize-CertificateFingerprint ([string]$Config.android.certificateSha256)
  if ($actualFingerprint -ne $expectedFingerprint) {
    throw "Android signer fingerprint '$actualFingerprint' does not match the configured release certificate."
  }

  $aapt = Get-AndroidBuildTool "aapt.exe"
  $badging = & $aapt dump badging $ArtifactPath 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Android package metadata verification failed."
  }
  $packageLine = $badging | Where-Object { $_ -match "^package:" } | Select-Object -First 1

  $artifact = Get-Item -LiteralPath $ArtifactPath
  return [PSCustomObject]@{
    Platform = "Android"
    Name = $artifact.Name
    Bytes = $artifact.Length
    Sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $ArtifactPath).Hash
    SignerSha256 = $actualFingerprint
    Package = $packageLine
  }
}
