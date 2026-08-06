param([switch]$AcknowledgeSecretOutput)

. (Join-Path $PSScriptRoot "signing-common.ps1")

if (-not $AcknowledgeSecretOutput) {
  throw "This command prints private signing passwords. Re-run with 'npm run signing:show-recovery -- -AcknowledgeSecretOutput' only in a private terminal, then store the values in a password manager."
}

$config = Read-SigningConfig
$secrets = Read-SigningSecrets
$windowsPasswordPlain = Convert-SecureStringToPlainText $secrets.WindowsPfxPassword
$androidPasswordPlain = Convert-SecureStringToPlainText $secrets.AndroidStorePassword

try {
  Write-Output "SIGNING VAULT RECOVERY - KEEP PRIVATE"
  Write-Output "Vault: $(Get-SigningVaultPath)"
  Write-Output "Windows PFX password: $windowsPasswordPlain"
  Write-Output "Windows certificate SHA-256: $($config.windows.certificateSha256)"
  Write-Output "Android keystore password: $androidPasswordPlain"
  Write-Output "Android key alias: $($config.android.keyAlias)"
  Write-Output "Android certificate SHA-256: $($config.android.certificateSha256)"
} finally {
  $windowsPasswordPlain = $null
  $androidPasswordPlain = $null
}
