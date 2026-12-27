[CmdletBinding()]
param([switch]$Offline, [switch]$Integration, [switch]$SkipLaunch)

$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
$save = @{}
foreach ($name in 'PATH','RUSTUP_TOOLCHAIN','CARGO_TARGET_DIR','RUSTFLAGS','LUME_LONG_DIR','LUME_SHORT_DIR','LUME_GCC','TMP','TEMP') {
    $save[$name] = [Environment]::GetEnvironmentVariable($name)
}
try {
    if (!(Test-Path -LiteralPath '../packed/index.html.br')) { throw 'Gere a interface e seus arquivos .br em ../packed antes de compilar.' }
    $rustup = Get-Command rustup.exe -ErrorAction SilentlyContinue
    if ($rustup -and (Get-Command rustc.exe).Source -eq (Join-Path (Split-Path $rustup.Source) rustc.exe)) {
        $installed = & rustup.exe toolchain list
        $toolchain = $installed | Where-Object { $_ -match '^[^ ]+-x86_64-pc-windows-gnu( |$)' } | Select-Object -First 1
        if (!$toolchain) { throw 'É necessário ter uma toolchain Rust x86_64-pc-windows-gnu instalada.' }
        $env:RUSTUP_TOOLCHAIN = ($toolchain -split ' ')[0]
    }
    if (!(Get-Command cargo.exe -ErrorAction SilentlyContinue)) { throw 'Instale Rust e Cargo para Windows x64 GNU.' }
    if (!((rustc.exe -vV) -match '^host: x86_64-pc-windows-gnu$')) { throw 'Use a toolchain Rust x86_64-pc-windows-gnu.' }
    $fso = New-Object -ComObject Scripting.FileSystemObject
    $sysroot = $fso.GetFolder((rustc.exe --print sysroot)).ShortPath
    $bundled = Join-Path $sysroot 'lib\rustlib\x86_64-pc-windows-gnu\bin\self-contained'
    if (Test-Path -LiteralPath $bundled) { $env:PATH += ';' + $bundled }
    foreach ($binary in 'as.exe','windres.exe','dlltool.exe') {
        if (!(Get-Command $binary -ErrorAction SilentlyContinue)) { throw "Adicione o binutils do MinGW x64 ao PATH. Falta $binary." }
    }
    $gcc = Get-Command x86_64-w64-mingw32-gcc.exe -ErrorAction SilentlyContinue
    if (!$gcc) { $gcc = Get-Command gcc.exe -ErrorAction Stop }
    $env:LUME_GCC = $gcc.Source
    $env:LUME_LONG_DIR = (Get-Item -LiteralPath $PSScriptRoot).FullName
    $env:LUME_SHORT_DIR = $fso.GetFolder($env:LUME_LONG_DIR).ShortPath
    $env:CARGO_TARGET_DIR = Join-Path $env:LUME_SHORT_DIR 'target'
    New-Item -ItemType Directory -Path $env:CARGO_TARGET_DIR -Force | Out-Null
    $env:TMP = $env:TEMP = $env:CARGO_TARGET_DIR

    if (($env:LUME_LONG_DIR + $sysroot) -match '[^\x00-\x7f]' -or (rustc.exe --print sysroot) -ne $sysroot) {
        if (($sysroot + $env:LUME_SHORT_DIR) -match '[^\x21-\x7e]') {
            throw 'O Windows não forneceu nomes curtos. Use uma pasta sem espaços ou acentos para o projeto e a toolchain.'
        }
        $linker = Join-Path $env:CARGO_TARGET_DIR tool.exe
        rustc.exe --sysroot=$sysroot tools/linker.rs -o $linker
        if ($LASTEXITCODE -ne 0) { throw 'Falha ao preparar o adaptador de caminhos do MinGW.' }
        $env:RUSTFLAGS = "--sysroot=$sysroot -Clinker=$linker -Clink-self-contained=yes"
    }
    $flags = @('--release','--locked')
    if ($Offline) { $flags += '--offline' }
    cargo.exe build @flags
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao compilar o Lume.' }
    if ($Integration) {
        cargo.exe test @flags
        if ($LASTEXITCODE -ne 0) { throw 'Os testes de arquivos do Rust falharam.' }
    }

    $release = Join-Path $env:CARGO_TARGET_DIR 'release'
    $loader = Get-ChildItem (Join-Path $release 'build') -Filter WebView2Loader.dll -Recurse |
        Where-Object { $_.Directory.Name -eq 'x64' -and $_.FullName -match 'webview2-com-sys' } |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (!$loader) { throw 'Biblioteca WebView2Loader.dll para x64 não encontrada.' }
    Copy-Item -LiteralPath $loader.FullName -Destination $release -Force
    $exe = Join-Path $release 'Lume.exe'
    if (!$SkipLaunch) {
        $tests = @('--self-test')
        if ($Integration) { $tests += '--integration-test' }
        foreach ($arg in $tests) {
            $proc = Start-Process -FilePath $exe -ArgumentList $arg -WindowStyle Hidden -Wait -PassThru
            if ($proc.ExitCode -ne 0) { throw "Teste $arg falhou com código $($proc.ExitCode)." }
            Write-Output "Teste $arg aprovado."
        }
    }
    Write-Output "Distribua Lume.exe e WebView2Loader.dll de $release"
} finally {
    foreach ($item in $save.GetEnumerator()) { [Environment]::SetEnvironmentVariable($item.Key, $item.Value) }
    Pop-Location
}
