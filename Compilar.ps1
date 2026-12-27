# Execute com PowerShell 7 a partir da pasta do código-fonte.
param([switch]$DotNet)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Push-Location $PSScriptRoot
try {
    npm.cmd ci --no-audit --no-fund --ignore-scripts
    if ($LASTEXITCODE) { throw "Não foi possível baixar as dependências do editor." }
    npm.cmd run build
    if ($LASTEXITCODE) { throw "O pacote da interface não foi gerado." }
    npm.cmd test
    if ($LASTEXITCODE) { throw "Os testes do editor falharam." }
    if (!$DotNet) {
        & ./native/build.ps1 -Integration
        New-Item -ItemType Directory -Path publicar -Force | Out-Null
        Copy-Item -LiteralPath native/target/release/Lume.exe,native/target/release/WebView2Loader.dll -Destination publicar -Force
        Write-Output 'Lume para Windows x64 pronto na pasta publicar.'
        return
    }
    dotnet run --project desktop/tests/Lume.Tests.csproj -c Release
    if ($LASTEXITCODE) { throw "Os testes de arquivos falharam." }
    dotnet publish desktop/Lume.csproj -c Release -o publicar
    if ($LASTEXITCODE) { throw "A compilação do aplicativo falhou." }
    $app = Get-Item -LiteralPath publicar/Lume.exe
    $check = Start-Process -FilePath $app.FullName -ArgumentList '--self-test' -WindowStyle Hidden -PassThru -Wait
    if ($check.ExitCode -ne 0) { throw "O Lume não conseguiu abrir a interface." }
    Write-Output "Aplicativo pronto em $($app.FullName)"
}
finally {
    Pop-Location
}
