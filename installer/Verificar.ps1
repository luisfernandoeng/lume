#requires -Version 7.2
# Análise estática. Não executa o instalador nem acessa o Registro.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Instalador,
    [Parameter(Mandatory)][string]$Binarios,
    [string]$Versao = '0.4.1',
    [string]$Manifesto
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Read-LumeX64([string]$Path) {
    $data = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Path).Path)
    $pe = [BitConverter]::ToInt32($data, 60)
    if ([BitConverter]::ToUInt16($data, 0) -ne 0x5a4d -or
        [BitConverter]::ToUInt32($data, $pe) -ne 0x4550 -or
        [BitConverter]::ToUInt16($data, $pe + 4) -ne 0x8664) {
        throw "O arquivo $Path não é um binário do Windows x64."
    }
    return ,$data
}

$versionInfo = (Get-Item -LiteralPath $Instalador).VersionInfo
if ($versionInfo.ProductName.Trim() -ne 'Lume' -or $versionInfo.FileVersion.Trim() -ne "$Versao.0") {
    throw 'Nome ou versão inesperados no instalador.'
}
$image = [Convert]::ToHexString((Read-LumeX64 $Instalador))
if ($Manifesto) {
    $rows = @(Import-Csv -LiteralPath $Manifesto -Delimiter ([char]9))
    if ($rows.Count -ne 2) { throw 'O manifesto deve conter somente o editor e o carregador WebView2.' }
}
foreach ($file in 'Lume.exe','WebView2Loader.dll') {
    $path = Join-Path $Binarios $file
    $data = Read-LumeX64 $path
    $offset = $image.IndexOf([Convert]::ToHexString($data), [StringComparison]::Ordinal)
    if ($offset -lt 0 -or $offset % 2 -ne 0) { throw "Os bytes de $file não coincidem com o conteúdo do instalador." }
    if ($Manifesto) {
        $entry = @($rows | Where-Object { [IO.Path]::GetFileName($_.SourceFilename) -eq $file })
        if ($entry.Count -ne 1 -or [int64]$entry[0].OriginalSize -ne $data.LongLength -or
            $entry[0].SHA256Sum -ne (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash) {
            throw "O manifesto não corresponde a $file."
        }
    }
    Write-Host "$file conferido byte a byte ($($data.Length) bytes)."
}

$spec = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'Lume.iss') -Raw
if ($spec -match '(?im)^\s*Root:\s*(?!\s*HKCU;)\S+|UserChoice|^\s*\[UninstallDelete\]') {
    throw 'Reveja as permissões e as entradas de desinstalação.'
}
foreach ($requirement in 'PrivilegesRequired=lowest','ChangesAssociations=yes','{userprograms}\Lume',
    'Software\Classes\.md\OpenWithProgids','Software\Lume\Capabilities\FileAssociations',
    'Software\RegisteredApplications','\shell\open\command','""%1""','ms-settings:defaultapps','?registeredAppUser=Lume') {
    if (!$spec.Contains($requirement)) { throw "Diretiva ausente no instalador: $requirement" }
}
if ($spec -match '(?im)^Root:.*Subkey:\s*"Software\\Classes\\\.md"') {
    throw 'O instalador não deve substituir o aplicativo padrão de .md.'
}
Write-Host "Lume $Versao x64 verificado. SHA-256 $((Get-FileHash -LiteralPath $Instalador -Algorithm SHA256).Hash)"
