# Instalador do Lume para Windows x64

Execute `Lume-0.4.2-Setup-x64.exe` para instalar o editor no seu perfil, em `%LOCALAPPDATA%\Programs\Lume`. O instalador adiciona um atalho ao menu Iniciar. A criação de um atalho na área de trabalho é opcional.

O Lume aparece em **Abrir com** para arquivos `.md`. Para torná-lo o aplicativo padrão, deixe marcada a opção **Escolher o Lume para .md em Aplicativos padrão**. Na janela do Windows, escolha `.md`, selecione **Lume** e confirme. Em versões que abrem a página geral de configurações, pesquise `.md` na lista de extensões. Se preferir manter o programa atual, desmarque a opção ou feche a janela sem confirmar.

Para remover o aplicativo, abra **Configurações → Aplicativos → Aplicativos instalados** e desinstale o Lume. O desinstalador remove os arquivos do programa, os atalhos e os registros próprios do Lume. As notas, as preferências e os rascunhos em `%LOCALAPPDATA%\Lume` ficam preservados.

## Recompilar o instalador

Use PowerShell 7.2 ou mais recente no Windows x64. Execute os comandos na raiz dos fontes. A primeira etapa gera a versão em Rust. Se os dois binários já estiverem disponíveis, execute só a segunda.

```powershell
.\Compilar.ps1
.\installer\Gerar.ps1
```

O resultado fica em `instalador\Lume-0.4.2-Setup-x64.exe`. Para empacotar outra pasta com **Lume.exe** e **WebView2Loader.dll**, indique os caminhos e a versão desejada.

```powershell
.\installer\Gerar.ps1 -Binarios .\publicar -Saida .\dist-windows -Ferramentas .\cache-local -Versao 0.4.2
```

O script baixa [Tools.InnoSetup 7.1.1](https://www.nuget.org/packages/Tools.InnoSetup/7.1.1), valida o SHA-256 do pacote e do compilador e extrai a ferramenta localmente. O pacote fica em `installer\.ferramentas` por padrão. Para compilar sem rede, coloque o arquivo `Tools.InnoSetup.7.1.1.nupkg` nessa pasta antes de executar o script. A geração usa o [Inno Setup](https://jrsoftware.org/) de Jordan Russell e Martijn Laan. O instalador gerado não tem assinatura digital do editor.

Ao concluir, o script verifica a arquitetura, a versão, as entradas de associação e o manifesto de compilação. Também compara os dois arquivos de origem, byte a byte, com o conteúdo do instalador. Essas verificações não executam a instalação. Para repetir a comparação separadamente, use

```powershell
.\installer\Verificar.ps1 -Instalador .\instalador\Lume-0.4.2-Setup-x64.exe -Binarios .\publicar
```

O registro por usuário segue a orientação da Microsoft para [Abrir com](https://learn.microsoft.com/windows/desktop/shell/how-to-include-an-application-on-the-open-with-dialog-box) e [Aplicativos padrão](https://learn.microsoft.com/windows/apps/develop/launch/launch-default-apps-settings).
