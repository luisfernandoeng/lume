#requires -Version 7.2
# Compila o instalador x64 do Lume e verifica os binários sem instalar o aplicativo.
[CmdletBinding()]
param(
    [string]$Binarios = (Join-Path $PSScriptRoot '..\publicar'),
    [string]$Saida = (Join-Path $PSScriptRoot '..\instalador'),
    [string]$Ferramentas = (Join-Path $PSScriptRoot '.ferramentas'),
    [ValidatePattern('^\d{1,5}\.\d{1,5}\.\d{1,5}$')]
    [string]$Versao = '0.4.0'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (!$IsWindows -or ![Environment]::Is64BitOperatingSystem) { throw 'Use Windows x64 para gerar o instalador.' }
if ($Versao.Split('.') | Where-Object { [int]$_ -gt 65535 }) { throw 'Cada parte da versão deve estar entre 0 e 65535.' }
$Binarios = (Resolve-Path -LiteralPath $Binarios).Path
$Saida = [IO.Directory]::CreateDirectory($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Saida)).FullName
$Ferramentas = [IO.Directory]::CreateDirectory($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Ferramentas)).FullName
$scriptPath = Join-Path $PSScriptRoot 'Lume.iss'
$baseName = "Lume-$Versao-Setup-x64"
$manifest = Join-Path $Ferramentas "$baseName.manifest.txt"
$exe = Join-Path $Saida "$baseName.exe"

foreach ($file in 'Lume.exe','WebView2Loader.dll') {
    if (!(Test-Path -LiteralPath (Join-Path $Binarios $file) -PathType Leaf)) {
        throw "Falta $file em $Binarios. Compile a versão em Rust antes de gerar o instalador."
    }
}

# Pacote portátil fixado pelo hash conferido com a assinatura do repositório NuGet.org.
# O compilador também possui assinatura Authenticode da Pyrsys B.V.
$pkg = Join-Path $Ferramentas 'Tools.InnoSetup.7.1.1.nupkg'
$url = 'https://api.nuget.org/v3-flatcontainer/tools.innosetup/7.1.1/tools.innosetup.7.1.1.nupkg'
$sha256 = '116CC1548C861F2F9BB9AEF9B3017ED834E49804B6435853A8B6BA2E8F76BA67'
if (!(Test-Path -LiteralPath $pkg -PathType Leaf)) {
    Invoke-WebRequest -Uri $url -OutFile $pkg -TimeoutSec 120
}
if ((Get-FileHash -LiteralPath $pkg -Algorithm SHA256).Hash -ne $sha256) {
    throw "O pacote do compilador não corresponde à versão verificada. Confira o arquivo $pkg."
}
$toolDir = Join-Path $Ferramentas 'InnoSetup-7.1.1'
[IO.Compression.ZipFile]::ExtractToDirectory($pkg, $toolDir, $true)
$compiler = Join-Path $toolDir 'tools\ISCC.exe'
if ((Get-FileHash -LiteralPath $compiler -Algorithm SHA256).Hash -ne
    'E0F9F1DC32032650C6629F6DEE41EB6D20BA140E4E3C07C25D8A24F9BA781644') {
    throw 'A verificação do compilador falhou.'
}
$options = @('--no-ide-signtools', "--define=BinDir=$Binarios", "--define=AppVersionNumber=$Versao",
    "--define=ManifestPath=$manifest", "--output-dir=$Saida", $scriptPath)
& $compiler @options
if ($LASTEXITCODE -ne 0) { throw 'A compilação do instalador falhou.' }
& (Join-Path $PSScriptRoot 'Verificar.ps1') -Instalador $exe -Binarios $Binarios -Versao $Versao -Manifesto $manifest
Get-Item -LiteralPath $exe
