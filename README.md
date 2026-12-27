# Lume

Editor de Markdown leve e local para Windows. Escreva com o texto já formatado, conecte suas notas e exporte em PDF ou HTML, sem conta nem nuvem.

![Lume com uma nota de física, fórmulas, tabela e o painel de conexões](docs/lume.png)

- Prévia enquanto você escreve, com tabelas, tarefas, imagens e fórmulas KaTeX
- Vínculos `[[entre notas]]`, `#tags` e mapa de conexões
- Exportação em PDF e HTML com seis modelos
- Salvamento automático, recuperação de rascunhos e histórico diário
- Corretor ortográfico em português do Brasil que funciona sem internet
- Doze temas e modo de foco
- Suas notas continuam sendo arquivos `.md` comuns

## Instalar

Baixe o ZIP portátil em [Releases](../../releases), extraia a pasta inteira e abra **Lume.exe**. Mantenha **WebView2Loader.dll** ao lado dele. O Lume requer Windows x64 com o Microsoft Edge WebView2 Runtime, já presente no Windows 11. O programa não tem assinatura digital, então o Windows pode exibir um aviso do SmartScreen.

Para abrir notas com o Lume, clique com o botão direito em um arquivo `.md`, use **Abrir com → Escolher outro aplicativo** e selecione **Lume.exe**.

O instalador está temporariamente fora do ar porque o Microsoft Defender o detecta como suspeito. Acreditamos em um falso positivo, ainda sem confirmação da Microsoft. As instruções para gerá-lo continuam em [installer](installer/README.md).

## Primeiros passos

Na primeira abertura, o guia mostra como começar uma nota, conectar assuntos e exportar o documento. Use as setas ou **Avançar**. **Esc** pula o guia. Para revê-lo, clique no nome do documento e escolha **Guia rápido**. A opção **Primeiras notas** abre o tutorial em Markdown. Nas aberturas seguintes, o Lume retoma sua pasta, nota e posição do cursor. Você também pode soltar um arquivo sobre o ícone do programa no Explorador do Windows.

Para experimentar as conexões, pressione **Ctrl+Shift+O**, escolha a pasta **Caderno** e clique em **Movimento uniforme.md**. Abra a aba **Conexões** ou use **Ctrl+Shift+K**.

## Escrita sem distrações

O botão **Aa** e **Ctrl+Shift+F** mostram ou recolhem os comandos de formatação. **Ctrl+Shift+L** alterna a lateral. **F8** oculta as barras, realça o parágrafo em edição e esconde os sublinhados do corretor. Volte com **Esc** ou **F8**.

No menu do nome do arquivo, escolha **Escolher tema**. Há quatro temas próprios, quatro adaptações de [Catppuccin](https://catppuccin.com/palette/) e quatro de [Tokyo Night](https://github.com/folke/tokyonight.nvim). As licenças originais estão na pasta `themes`.

## Conexões e tags

O painel reúne **Arquivos**, **Sumário** e **Conexões**. Selecione uma aba e use as setas laterais para alternar. Em **Arquivos**, expanda as subpastas ou digite partes do nome e do caminho, mesmo sem acentos. Clique no nome da pasta para trocar. Em **Conexões**, clique nos títulos para recolher ou expandir as seções.

- Digite `[[` para sugerir notas ou `#` para sugerir tags. **Ctrl+Espaço** reabre as sugestões. **Enter** e **Tab** completam. **Alt+clique** edita a marcação.
- `[[Nome da nota]]` abre outra nota. `[[Exercícios#Respostas|conferir respostas]]` aponta para uma seção e mostra um apelido. Quando duas notas têm o mesmo nome, indique uma subpasta. Um link para uma nota ausente oferece criá-la, após confirmação. As pastas que faltarem também são criadas.
- Clique em `#física` para filtrar as notas. Uma tag como `#movimento/uniforme` também aparece ao filtrar `#movimento`. O painel mostra links, referências recebidas e um mapa navegável dos vizinhos diretos.
- O Lume lembra a pasta escolhida e reconstrói o índice em memória ao abri-la. Depois de alterar arquivos em outro programa, clique no ícone de atualizar ao lado do nome da pasta. O Lume não cria um banco de dados na pasta nem modifica as notas para indexá-las.
- O botão **Exportar** e o atalho **Ctrl+P** abrem a prévia do documento atual inteiro, inclusive alterações ainda não salvas. Os modelos são **Clássico**, **Relatório**, **Livro**, **Técnico**, **Caderno** e **Revista**. A prévia é contínua. As quebras de página aparecem no PDF A4. Quebras de linha simples são mantidas no PDF e no HTML. As notas citadas ficam de fora e os vínculos `[[...]]` aparecem como texto. No HTML, `[texto](#título)` leva ao título correspondente.

## Escrita e revisão

- A barra de título usa as cores do tema no Windows 11. Versões do Windows sem suporte às cores da moldura usam a aparência nativa disponível.
- Clique no texto de um link Markdown para abrir um endereço HTTP ou HTTPS no navegador padrão. **Alt+clique** permite editar a marcação. Links com credenciais e outros protocolos ficam inativos.
- Um cabeçalho YAML no início da nota, delimitado por `---` e encerrado por `---` ou `...`, aparece como **Propriedades**. Clique para editar diretamente o texto e mova o cursor para o corpo para recolher. O reconhecimento usa os primeiros 256 mil caracteres. As listas simples `tags` e `tag` alimentam o painel. O Lume preserva o texto original e ignora essas propriedades no sumário e na revisão ortográfica. Uma linha em branco logo após o primeiro `---` indica texto comum. A exportação inclui o corpo da nota. Marque **Incluir propriedades YAML** para exportar também os metadados.

- **Modo visual** mostra o texto formatado enquanto você escreve. Ao editar, as marcas do trecho ativo aparecem. A opção **Fonte** exibe todo o Markdown. Alterne com **Ctrl+/**.
- O tema, o tamanho do texto, o estado do corretor, o modelo de exportação e as preferências das barras ficam salvos no perfil local do WebView2.
- **PT-BR** ativa o corretor ortográfico local. Clique com o botão direito em uma palavra sublinhada para substituir ou ignorar na sessão. O motor Hunspell usa o dicionário VERO. Não há análise gramatical. Nomes próprios e termos técnicos podem receber sugestões indevidas.
- **Fórmulas** usam KaTeX. Pressione **Ctrl+M** para inserir no texto ou **Ctrl+Shift+M** para uma equação destacada. Na janela, digite a expressão sem delimitadores. No arquivo, use `$x^2$` ou um bloco com `$$` antes e depois. Clique em uma equação para editar seu código. O KaTeX aceita um subconjunto da matemática do LaTeX. Blocos de várias linhas devem ser contínuos, sem linhas em branco internas.
- **Tabelas** seguem o padrão GitHub Flavored Markdown. Use a grade da barra superior para escolher as dimensões. Clique numa célula para editar. **Enter** confirma, **Esc** cancela, **Tab** avança e **Shift+Tab** volta. Cada célula ocupa uma linha. **Alt+clique** abre o Markdown da tabela para alterações estruturais. Para converter dados de planilha, cole o texto tabulado, selecione e clique na grade.
- **Arquivos** permite abrir uma pasta e filtrar documentos por nome. **Sumário** leva aos títulos. **F8** realça o parágrafo atual. **F1** mostra os atalhos. Use **Ctrl+F** para localizar e substituir.
- Para incluir imagens, salve o documento primeiro e use caminhos relativos, como `![Gráfico](figuras/grafico.png)`. PNG, JPEG, GIF e WebP podem ser lidos da mesma pasta ou de subpastas, até 8 MiB por imagem. Com uma pasta aberta no Lume, também funcionam imagens de outros lugares dentro dela, como `../fotos/praia.jpg`. URLs remotas não são carregadas.
- **Exportar** gera um PDF A4 ou HTML com estilos e fórmulas incorporados. A saída usa fundo branco para impressão. HTML digitado no Markdown aparece como texto.

## Salvamento automático e retomada

O Lume grava o próprio arquivo após um segundo de pausa na digitação. Se você continuar escrevendo, o editor inicia uma gravação a cada seis segundos. O ponto perto do nome indica alterações pendentes. Ao sair ou trocar de documento, o Lume aguarda a gravação das últimas alterações. Use **Ctrl+S** para salvar agora e **Ctrl+Shift+S** para gravar uma cópia.

Uma página nova com texto aparece como **Rascunho**. Você pode fechar o Lume e continuar depois. Até escolher um arquivo com **Ctrl+S**, o texto existe só no perfil local deste usuário. Se tentar trocar de nota, o editor pergunta se deseja guardar o rascunho em arquivo ou descartá-lo.

Se o arquivo foi apagado ou editado por outro programa, o salvamento automático pausa e mantém sua edição na janela. Use **Salvar como** para criar uma cópia com outro nome. Se a pasta ou a nota não estiver disponível ao reabrir, o Lume avisa e recupera o que estiver acessível. A abertura explícita de um arquivo tem prioridade. A retomada automática considera caminhos em unidades do Windows e exclui caminhos de rede UNC.

A versão em Rust armazena caminhos, posição e rascunhos em texto simples em `%LOCALAPPDATA%\Lume\Sessions`. Cada janela usa um registro separado. Se a interface cair ou não responder por dez segundos durante o fechamento, o Windows oferece a opção de forçar a saída. Edições recentes ainda sem gravação podem ser perdidas.

## Histórico de versões

Clique no nome do documento e escolha **Histórico de versões**. Antes da primeira gravação de cada dia em um arquivo existente, o Lume guarda o conteúdo anterior. Escolha uma data para conferir o texto. Ao confirmar **Restaurar versão**, o editor cria uma cópia adicional do texto atual antes de substituí-lo. **Ctrl+Z** também desfaz a restauração durante a edição.

O histórico fica em texto simples em `%LOCALAPPDATA%\Lume\History`, associado ao caminho de cada arquivo. Mover ou renomear a nota inicia um histórico separado. Não há sincronização ou expiração automática. A cópia diária não contém todas as alterações intermediárias. Rascunhos sem nome usam a recuperação de sessão.

O Lume abre um arquivo por janela. Formatos aceitos incluem .md, .markdown, .mdown, .mkd e .txt em UTF-8 até 16 MiB. O salvamento preserva o BOM e segue o primeiro tipo de quebra de linha do arquivo. A visualização de pastas tem limite de 2.000 documentos e oito níveis de subpastas.

## Compilar e personalizar

A versão distribuída tem janela, arquivos e ponte de impressão em Rust e usa o Microsoft Edge WebView2 Runtime para executar a interface local de edição. Para recompilar no Windows, use PowerShell 7, Node.js 22.15 ou mais recente com npm, a ferramenta Rust estável para **x86_64-pc-windows-gnu**, Cargo e MinGW-w64 x64 com GCC e Binutils no PATH. O script não instala essas ferramentas no sistema. A restauração inicial precisa de acesso aos repositórios npm e Cargo.

```powershell
.\Compilar.ps1
```

O script compila a interface, executa testes e gera a distribuição em `publicar`. Os testes de integração usam uma pasta de amostra em `native/target/release`. Para recompilar só o programa nativo usando os recursos prontos em `packed`, execute `.\native\build.ps1 -Integration`. Com nomes curtos desativados no Windows, use caminhos sem espaços nem acentos para o MinGW e a pasta do projeto.

Para gerar o instalador, use `.\installer\Gerar.ps1` após a compilação. O script confere a integridade das ferramentas e dos binários incluídos.

Também está incluída a alternativa C# em `desktop`. Para construir essa variante, use `.\Compilar.ps1 -DotNet` com SDK .NET 10 x64 e NuGet. Ela requer .NET Desktop Runtime 10 x64 para executar.

| Arquivo | Função |
| --- | --- |
| src/app.css, src/themes.css e src/writing.css | Paletas, tipografia e modo de foco |
| src/index.html e src/controls.js | Barra de ferramentas, menus e atalhos |
| src/app.js e src/bridge.js | Ciclo do documento e comunicação com o Windows |
| src/autosave.js e native/src/session.rs | Fila de gravação, retomada e rascunhos locais |
| src/history.js e native/src/history.rs | Prévia e restauração de versões |
| src/frontmatter.js e src/external.js | Propriedades YAML e endereços web |
| src/sidebar.js, src/note-tree.js e src/welcome.js | Navegação e guia inicial |
| native/src/frame.rs e native/src/shutdown.rs | Cores da janela e fechamento |
| src/live.js e src/live.css | Prévia durante a edição, tarefas e tabelas |
| src/format.js e src/insert.js | Comandos de formatação, tabela e fórmula |
| src/math.js | Delimitadores e renderização de matemática |
| src/spelling.js e src/spell-worker.js | Sugestões e verificação em segundo plano |
| src/notes.js, src/note-parser.js e src/notebook.js | Sugestões, leitura de tags e índice |
| src/connections.js e src/index-worker.js | Painel, mapa e leitura em segundo plano |
| src/export.js, src/print-* e src/paper.css.txt | Prévia, modelos e exportação |
| native/ | Janela Win32, arquivos, PDF e integração WebView2 em Rust |
| tests/ e desktop/tests/ | Testes de edição, matemática, ortografia, índice, impressão e arquivos |

## Licença

O Lume é software livre sob a [GNU General Public License 3.0](LICENSE). Você pode usar, estudar, modificar e redistribuir. Versões modificadas que forem distribuídas precisam manter a mesma licença e oferecer o código.

As dependências têm licenças próprias. Os créditos estão em **Sobre o Lume** no menu do documento, em `dist/TERCEIROS.txt`, gerado pelo build, e em [native/THIRD-PARTY.txt](native/THIRD-PARTY.txt). As licenças dos temas adaptados estão em `themes`.
