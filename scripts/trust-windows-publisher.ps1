. (Join-Path $PSScriptRoot "signing-common.ps1")

$config = Read-SigningConfig
$certificatePath = [string]$config.windows.certificatePath
Assert-FileExists $certificatePath "Windows public certificate"

$certificate = [Security.Cryptography.X509Certificates.X509Certificate2]::new(
  [IO.File]::ReadAllBytes($certificatePath)
)
$actualFingerprint = Normalize-CertificateFingerprint (Get-CertificateSha256 $certificate)
$expectedFingerprint = Normalize-CertificateFingerprint ([string]$config.windows.certificateSha256)
if ($actualFingerprint -ne $expectedFingerprint) {
  $certificate.Dispose()
  throw "Windows public certificate does not match the signing vault metadata."
}

$store = [Security.Cryptography.X509Certificates.X509Store]::new(
  "Root",
  [Security.Cryptography.X509Certificates.StoreLocation]::CurrentUser
)
$store.Open([Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
try {
  $alreadyTrusted = @($store.Certificates | Where-Object {
    (Normalize-CertificateFingerprint (Get-CertificateSha256 $_)) -eq $expectedFingerprint
  }).Count -gt 0
  if (-not $alreadyTrusted) {
    Write-Host "Windows will ask whether to trust the Markdown TodoList self-signed certificate."
    Write-Host "Confirm only the certificate whose SHA-256 is $expectedFingerprint."
    $store.Add($certificate)
  }
} finally {
  $store.Close()
  $certificate.Dispose()
}

Write-Host "Windows publisher trust is installed for the current user."
