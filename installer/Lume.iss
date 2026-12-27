; Compilar com Inno Setup 7.1.1 e o script Gerar.ps1.
#ifndef BinDir
  #define BinDir "..\publicar"
#endif
#ifndef AppVersionNumber
  #define AppVersionNumber "0.4.2"
#endif
#define FileStem "Lume-" + AppVersionNumber + "-Setup-x64"
#define ProgID "Lume.Markdown"

[Setup]
AppId={{A8AFE110-0853-4F40-AC35-F9F2195FE58F}
AppName=Lume
AppVersion={#AppVersionNumber}
AppPublisher=Lume
AppVerName=Lume {#AppVersionNumber}
VersionInfoVersion={#AppVersionNumber}.0
VersionInfoDescription=Instalador do Lume para Windows x64
VersionInfoProductName=Lume
SetupArchitecture=x64
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
MinVersion=10.0
DefaultDirName={localappdata}\Programs\Lume
DisableProgramGroupPage=yes
DisableDirPage=yes
AllowNoIcons=no
UninstallDisplayIcon={app}\Lume.exe,0
UninstallDisplayName=Lume
ChangesAssociations=yes
SetupIconFile=..\assets\lume.ico
WizardStyle=modern dynamic
ShowLanguageDialog=no
Compression=lzma2/normal
OutputBaseFilename={#FileStem}
#ifdef ManifestPath
  OutputManifestFile={#ManifestPath}
#endif

[Languages]
Name: "ptBR"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Messages]
FinishedLabel=O Lume já está no menu Iniciar e na lista Abrir com. Para usá-lo por padrão, selecione .md nas configurações do Windows e confirme a escolha.

[Tasks]
Name: "desktopicon"; Description: "Criar um atalho na área de trabalho"; GroupDescription: "Atalhos"; Flags: unchecked

[Files]
; Os recursos grandes já usam Brotli. Manter os dois binários sem nova
; compressão permite comparar cada byte no instalador sem executá-lo.
Source: "{#BinDir}\Lume.exe"; DestDir: "{app}"; Flags: ignoreversion nocompression
Source: "{#BinDir}\WebView2Loader.dll"; DestDir: "{app}"; Flags: ignoreversion nocompression

[Icons]
Name: "{userprograms}\Lume"; Filename: "{app}\Lume.exe"; WorkingDir: "{app}"; Comment: "Editor de Markdown"
Name: "{userdesktop}\Lume"; Filename: "{app}\Lume.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Registry]
; Só o próprio valor em OpenWithProgids pertence ao instalador. A escolha
; padrão do usuário é gerenciada exclusivamente pela interface do Windows.
Root: HKCU; Subkey: "Software\Classes\{#ProgID}"; ValueType: string; ValueData: "Documento Markdown do Lume"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\{#ProgID}\DefaultIcon"; ValueType: string; ValueData: """{app}\Lume.exe"",0"
Root: HKCU; Subkey: "Software\Classes\{#ProgID}\shell\open\command"; ValueType: string; ValueData: """{app}\Lume.exe"" ""%1"""
Root: HKCU; Subkey: "Software\Classes\{#ProgID}\Application"; ValueType: string; ValueName: "ApplicationName"; ValueData: "Lume"
Root: HKCU; Subkey: "Software\Classes\{#ProgID}\Application"; ValueType: string; ValueName: "ApplicationIcon"; ValueData: """{app}\Lume.exe"",0"
Root: HKCU; Subkey: "Software\Classes\.md\OpenWithProgids"; ValueType: string; ValueName: "{#ProgID}"; ValueData: ""; Flags: uninsdeletevalue uninsdeletekeyifempty
Root: HKCU; Subkey: "Software\Lume"; Flags: uninsdeletekeyifempty
Root: HKCU; Subkey: "Software\Lume\Capabilities"; ValueType: string; ValueName: "ApplicationName"; ValueData: "Lume"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Lume\Capabilities"; ValueType: string; ValueName: "ApplicationDescription"; ValueData: "Ler, editar e exportar notas em Markdown"
Root: HKCU; Subkey: "Software\Lume\Capabilities"; ValueType: string; ValueName: "ApplicationIcon"; ValueData: """{app}\Lume.exe"",0"
Root: HKCU; Subkey: "Software\Lume\Capabilities\FileAssociations"; ValueType: string; ValueName: ".md"; ValueData: "{#ProgID}"
Root: HKCU; Subkey: "Software\RegisteredApplications"; ValueType: string; ValueName: "Lume"; ValueData: "Software\Lume\Capabilities"; Flags: uninsdeletevalue

[Run]
Filename: "{app}\Lume.exe"; Description: "Abrir o Lume"; Flags: nowait postinstall skipifsilent
Filename: "{code:DefaultApps}"; Description: "Escolher o Lume para .md em Aplicativos padrão"; Flags: shellexec nowait postinstall skipifsilent

[Code]
function DefaultApps(Param: String): String;
var
  Windows: TWindowsVersion;
begin
  GetWindowsVersionEx(Windows);
  Result := 'ms-settings:defaultapps';
  if Windows.Build >= 22000 then
    Result := Result + '?registeredAppUser=Lume';
end;
