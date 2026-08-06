param([switch]$SkipWindowsTrust)

. (Join-Path $PSScriptRoot "signing-common.ps1")

$files = Get-SigningVaultFiles
$vaultPath = $files.VaultPath
$toolsPath = Join-Path $vaultPath "tools"
$windowsPfxPath = Join-Path $vaultPath "MarkdownTodoList-Windows.pfx"
$windowsCerPath = Join-Path $vaultPath "MarkdownTodoList-Windows.cer"
$androidKeystorePath = Join-Path $vaultPath "MarkdownTodoList-Android-Release.jks"
$androidCerPath = Join-Path $vaultPath "MarkdownTodoList-Android-Release.cer"
$jsignPath = Join-Path $toolsPath "jsign-7.5.jar"
$jsignUrl = "https://repo1.maven.org/maven2/net/jsign/jsign/7.5/jsign-7.5.jar"
$androidAlias = "markdown-todolist"
$windowsSubject = "CN=Markdown TodoList Personal Publisher"

$protectedFiles = @(
  $files.ConfigPath,
  $files.SecretsPath,
  $windowsPfxPath,
  $androidKeystorePath
)
$existingFiles = @($protectedFiles | Where-Object { Test-Path -LiteralPath $_ })
if ($existingFiles.Count -gt 0) {
  throw "Signing identities already exist. Setup refuses to overwrite long-lived keys. Restore or inspect '$vaultPath' instead."
}

New-Item -ItemType Directory -Path $vaultPath -Force | Out-Null
New-Item -ItemType Directory -Path $toolsPath -Force | Out-Null

function New-RandomPassword {
  $bytes = New-Object byte[] 32
  $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $generator.GetBytes($bytes)
  } finally {
    $generator.Dispose()
  }
  return [Convert]::ToBase64String($bytes).TrimEnd("=").Replace("+", "-").Replace("/", "_")
}

function Protect-SigningVault {
  param([Parameter(Mandatory = $true)][string]$Path)

  $identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  $security = New-Object Security.AccessControl.DirectorySecurity
  $inheritance = [Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit
  $propagation = [Security.AccessControl.PropagationFlags]::None
  foreach ($principal in @($identity, "NT AUTHORITY\SYSTEM")) {
    $rule = New-Object Security.AccessControl.FileSystemAccessRule(
      $principal,
      [Security.AccessControl.FileSystemRights]::FullControl,
      $inheritance,
      $propagation,
      [Security.AccessControl.AccessControlType]::Allow
    )
    $security.AddAccessRule($rule)
  }
  $security.SetAccessRuleProtection($true, $false)
  Set-Acl -LiteralPath $Path -AclObject $security
}

function Add-CertificateToCurrentUserStore {
  param(
    [Parameter(Mandatory = $true)][string]$CertificatePath,
    [Parameter(Mandatory = $true)][string]$StoreName
  )

  $certificate = [Security.Cryptography.X509Certificates.X509Certificate2]::new(
    [IO.File]::ReadAllBytes($CertificatePath)
  )
  $store = [Security.Cryptography.X509Certificates.X509Store]::new(
    $StoreName,
    [Security.Cryptography.X509Certificates.StoreLocation]::CurrentUser
  )
  $store.Open([Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
  try {
    $store.Add($certificate)
  } finally {
    $store.Close()
    $certificate.Dispose()
  }
}

Protect-SigningVault $vaultPath

Write-Host "Downloading pinned Jsign 7.5..."
Invoke-WebRequest -Uri $jsignUrl -OutFile $jsignPath
$actualJsignSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $jsignPath).Hash
if ($actualJsignSha256 -ne $script:JsignSha256) {
  throw "Jsign SHA-256 mismatch. Expected $script:JsignSha256, got $actualJsignSha256."
}

$windowsPasswordPlain = New-RandomPassword
$androidPasswordPlain = New-RandomPassword
$windowsPasswordSecure = ConvertTo-SecureString $windowsPasswordPlain -AsPlainText -Force
$androidPasswordSecure = ConvertTo-SecureString $androidPasswordPlain -AsPlainText -Force

try {
  Write-Host "Creating the Windows Authenticode identity..."
  $windowsCertificate = New-SelfSignedCertificate `
    -Type CodeSigningCert `
    -Subject $windowsSubject `
    -FriendlyName "Markdown TodoList Personal Code Signing" `
    -CertStoreLocation "Cert:\CurrentUser\My" `
    -KeyAlgorithm RSA `
    -KeyLength 3072 `
    -HashAlgorithm SHA256 `
    -KeyExportPolicy Exportable `
    -NotAfter (Get-Date).AddYears(10)

  Export-PfxCertificate `
    -Cert $windowsCertificate `
    -FilePath $windowsPfxPath `
    -Password $windowsPasswordSecure `
    -ChainOption EndEntityCertOnly `
    -NoProperties | Out-Null
  Export-Certificate -Cert $windowsCertificate -FilePath $windowsCerPath -Type CERT | Out-Null

  if (-not $SkipWindowsTrust) {
    Write-Host "Trusting the Windows publisher for the current user..."
    Add-CertificateToCurrentUserStore $windowsCerPath "TrustedPeople"
    Add-CertificateToCurrentUserStore $windowsCerPath "TrustedPublisher"
  }

  Write-Host "Creating the Android release identity..."
  $keytool = (Get-Command keytool.exe -ErrorAction Stop).Source
  $env:MARKDOWN_TODOLIST_ANDROID_STORE_PASSWORD = $androidPasswordPlain
  $env:MARKDOWN_TODOLIST_ANDROID_KEY_PASSWORD = $androidPasswordPlain
  Invoke-CheckedCommand $keytool @(
    "-genkeypair",
    "-keystore", $androidKeystorePath,
    "-storetype", "JKS",
    "-storepass:env", "MARKDOWN_TODOLIST_ANDROID_STORE_PASSWORD",
    "-keypass:env", "MARKDOWN_TODOLIST_ANDROID_KEY_PASSWORD",
    "-alias", $androidAlias,
    "-keyalg", "RSA",
    "-keysize", "4096",
    "-sigalg", "SHA256withRSA",
    "-validity", "10000",
    "-dname", "CN=Markdown TodoList, OU=Personal Release, O=Markdown TodoList, C=CN",
    "-noprompt"
  )
  Invoke-CheckedCommand $keytool @(
    "-exportcert",
    "-keystore", $androidKeystorePath,
    "-storepass:env", "MARKDOWN_TODOLIST_ANDROID_STORE_PASSWORD",
    "-alias", $androidAlias,
    "-file", $androidCerPath
  )

  $secrets = [PSCustomObject]@{
    Version = 1
    WindowsPfxPassword = $windowsPasswordSecure
    AndroidStorePassword = $androidPasswordSecure
    AndroidKeyPassword = $androidPasswordSecure
  }
  $secrets | Export-Clixml -LiteralPath $files.SecretsPath

  $config = [ordered]@{
    version = 1
    createdAt = (Get-Date).ToUniversalTime().ToString("o")
    windows = [ordered]@{
      subject = $windowsSubject
      pfxPath = $windowsPfxPath
      certificatePath = $windowsCerPath
      certificateSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $windowsCerPath).Hash
      jsignPath = $jsignPath
      jsignSha256 = $script:JsignSha256
      tsaUrls = @("http://timestamp.digicert.com", "http://timestamp.sectigo.com")
    }
    android = [ordered]@{
      keyAlias = $androidAlias
      keystorePath = $androidKeystorePath
      certificatePath = $androidCerPath
      certificateSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $androidCerPath).Hash
    }
  }
  $config | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $files.ConfigPath -Encoding UTF8

  Protect-SigningVault $vaultPath
  Write-Host "Signing setup completed at '$vaultPath'."
  Write-Host "Back up the entire vault and use 'npm run signing:show-recovery' once to store the passwords in a password manager."
} finally {
  $env:MARKDOWN_TODOLIST_ANDROID_STORE_PASSWORD = $null
  $env:MARKDOWN_TODOLIST_ANDROID_KEY_PASSWORD = $null
  $windowsPasswordPlain = $null
  $androidPasswordPlain = $null
}
