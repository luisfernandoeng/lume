# Spec: 11 correções de exportação, edição e vínculos (Lume 0.4.2)

Status: **aprovada em 27/12/2026**.

## Objetivo

Garantir que nenhum texto fique fora do PDF/HTML sem aviso, que o Ctrl+Z sobreviva a um clique na nota aberta e que formatação, imagens e vínculos funcionem como esperado.

## Situação na 0.4.1

Os 11 bugs foram reproduzidos no `Lume.exe` 0.4.1 com perfil isolado ou executando os módulos de `src/`.

| # | Bug | Causa |
| --- | --- | --- |
| 1 | Texto entre dois `---` some do PDF/HTML | `frontMatter()` aceita qualquer bloco com uma linha `x:`, e a exportação retira o bloco mesmo quando o YAML é inválido |
| 2 | Clicar na nota aberta perde o Ctrl+Z | `run('openRelative')` sempre chama `load()`, que cria outro estado do editor |
| 3 | Negrito em vários blocos gera `**- um` | `mark()` envolve a seleção inteira |
| 4 | `../foto.png` não aparece | `safe_name()` (Rust) e o filtro de partes (C#) recusam `..` |
| 5 | `[[pasta/nota]]` falha se a pasta não existe | A criação exige que a pasta já exista |
| 6 | `[ir](#título)` não funciona no HTML | Os títulos exportados não têm `id` |
| 7 | X não faz nada com um diálogo aberto | `run('close')` desiste quando há `dialog[open]` |
| 8 | Ctrl+K em `[[Nota]]` gera `[Nota]` | O leitor de Markdown vê um link simples dentro dos colchetes |
| 9 | `[[Nota\|apelido]]` em tabela é ignorado | `\|` é tratado como escape, e `parseLink()` não o aceita |
| 10 | Duplo clique abre o navegador duas vezes | Os dois eventos `click` abrem o endereço |
| 11 | Cancelar da tabela não funciona com campo vazio | O botão passa pela validação do formulário |

## Decisões para você confirmar

1. **`---` seguido de linha em branco é texto comum**, não propriedades (mesma regra do Pandoc). Efeito colateral: uma nota de outro programa com linha em branco logo após o primeiro `---` passa a mostrar esse bloco como texto, e as tags dele saem do índice.
2. **Imagens em pasta acima só dentro da pasta aberta no Lume.** Sem pasta aberta, vale a regra atual: mesma pasta e subpastas. Assim, um `.md` recebido de terceiros não lê imagens de qualquer lugar do disco.
3. **O X fecha diálogos comuns e depois o Lume.** O que foi digitado no diálogo, como uma fórmula ainda não inserida, é perdido. Perguntas sobre salvar ou descartar continuam exigindo resposta.

## Fora do escopo

- Links internos clicáveis no PDF. A correção 6 vale só para o HTML.
- Mostrar `[[Nota]]` como link dentro da tabela já desenhada no editor. A correção 9 vale para o índice, o painel Conexões e o mapa.
- Ir a um título clicando em `[ir](#título)` no editor.
- Corretor ortográfico e publicação no GitHub.

## Fase 1: nenhum texto some da exportação (bug 1)

**`src/frontmatter.js`**: `frontMatter()` devolve `null` se a linha após a abertura estiver em branco.

**`src/print-panel.js`**: só separar o bloco do texto quando ele for mesmo de propriedades.
- Exportar a nota inteira se `properties(meta.source)` for inválido, ou se tiver zero campos e o bloco não estiver vazio (por exemplo, só um `# Título`).
- Quando houver propriedades de fora, mostrar em `.ps-feedback`: "As propriedades do início da nota não entram no documento. Marque a opção para incluí-las." O aviso convive com o de imagens ausentes e some quando a opção é marcada.

O caso `---`, `Obs: texto`, `---` é YAML válido e continua sendo propriedade. O aviso acima cobre esse caso.

A decisão de separar ou não fica numa função pura em `frontmatter.js`, para ser testada sem interface.

## Fase 2: edição sem perdas (bugs 2, 3 e 8)

### Bug 2: `src/app.js`
Em `open` e `openRelative`, depois da resposta: se o caminho for o da nota atual e o texto, com quebras normalizadas para `\n`, for igual ao do editor, não chamar `load()`. Atualizar `saved`, limpar a falha, fechar a barra lateral em janela estreita e focar o editor.

Se o arquivo mudou fora do Lume, a nota é recarregada como hoje.

### Bug 3: `src/format.js`
Vale para negrito, itálico e tachado com texto selecionado:

- Aplicar a marca em cada linha ou célula, depois do marcador de lista, tarefa, citação ou título.
- Ignorar linhas em branco, blocos de código, fórmulas em bloco, propriedades, réguas e a linha separadora da tabela.
- Repetir o comando remove a marca se todos os trechos já a tiverem.
- Se a seleção tocar um trecho já marcado, unir os dois: `a **b** c` vira `**a b c**`.
- Seleção simples continua como hoje. Um único Ctrl+Z desfaz tudo.

| Antes | Depois |
| --- | --- |
| `- um` / `- dois` | `- **um**` / `- **dois**` |
| `# T` | `# **T**` |
| <code>&#124; c &#124; d &#124;</code> | <code>&#124; **c** &#124; **d** &#124;</code> |

### Bug 8: `src/format.js` e `src/app.js`
Se o cursor ou a seleção tocar um `[[...]]`, o comando de link não altera o texto e `format()` devolve `false`. O aplicativo avisa: "Este trecho já é um vínculo entre notas."

## Fase 3: imagens e pastas (bugs 4 e 5)

### Bug 4
- **`native/src/documents.rs`, `image()`**: se a nota estiver dentro da pasta aberta, usar essa pasta como limite. Caso contrário, o limite é a pasta da nota. Resolver `.` e `..` sobre o caminho relativo ao limite, recusar o que sair dele e passar o resultado por `child()`, que já barra atalhos e nomes inválidos.
- **`desktop/Documents.cs`, `Image()`**: mesma regra, recebendo a pasta aberta. `Program.cs` passa o valor.
- **`src/app.js`, `setFolder()`**: recriar `resolveImage` ao trocar de pasta, para que imagens antes recusadas apareçam.
- **`README.md`**: atualizar a frase sobre imagens.

### Bug 5
- **`create()` em Rust e `CreateNote()` em C#**: validar todas as partes e a extensão antes de tocar no disco. Depois, criar as pastas que faltam, uma a uma, recusando atalhos. Aceitar no máximo 8 níveis de pasta, o limite da listagem.
- Se a criação do arquivo falhar depois, uma pasta vazia pode sobrar. Nada é apagado automaticamente.

## Fase 4: vínculos e janelas (bugs 6, 7, 9, 10 e 11)

- **Bug 6, `src/print-core.js` e `src/export.js`**: gerar `id` no padrão do GitHub: minúsculas, sem pontuação, espaços viram `-`, repetidos ganham `-1`, `-2`. Aplicar **somente em `htmlFile()`**. No PDF e na prévia, um título "Editor" criaria um segundo `#editor` na página do Lume.
- **Bug 7, `src/app.js`**: ao receber `closing` com um diálogo aberto e sem `leaving`, fechá-lo como cancelado. Se havia ação em andamento, marcar `closePending`; caso contrário, chamar `run('close')`. Com `leaving`, manter o diálogo.
- **Bug 9, `src/note-parser.js`**: aceitar `\|` como separador em `parseLink()` e não tratar esse escape como trecho bloqueado em `tokens()`.
- **Bug 10, `src/app.js`**: abrir o endereço só quando `e.detail < 2`. Enter continua funcionando.
- **Bug 11, `src/controls.js`**: em `dialog()`, o botão `cancel` recebe `formNoValidate`.

## Testes

Cada teste é escrito antes da correção e precisa falhar primeiro.

| Bug | Teste automático | No aplicativo |
| --- | --- | --- |
| 1 | Linha em branco, YAML inválido, só título, YAML válido, bloco vazio, CRLF | Prévia de PDF e HTML com o texto inteiro; aviso aparece e some |
| 2 | — | Digitar, clicar na nota aberta, Ctrl+Z desfaz; mudança externa ainda recarrega |
| 3 | Todos os casos da fase 2, ida e volta, e um só desfazer | Negrito em lista |
| 4 | Rust e C#: `../` dentro do limite, fora dele, sem pasta aberta, com `%2e%2e`, atalho | Imagem no editor e na exportação |
| 5 | Rust e C#: pasta nova, dois níveis, 9 níveis, nome inválido não cria nada | Criar pelo vínculo |
| 6 | Acentos, pontuação e repetidos | HTML gerado contém `id` igual ao destino do link |
| 7 | — | X com Atalhos, exportação, guia e pergunta de salvar |
| 8 | Cursor e seleção em `[[Nota]]`, `[[Nota#t\|x]]` e texto ao lado | Aviso aparece |
| 9 | Dentro e fora de tabela, com âncora | Painel Conexões |
| 10 | — | Duplo clique com a abertura do navegador interceptada |
| 11 | — | Campo vazio e Cancelar |

Regressão completa ao fim de cada fase: testes JS, e ao fim das fases 3 e 4 também Rust, C#, `--self-test` e `--integration-test`.

O teste atual `anexos/../fora.md` recusado na criação de notas continua valendo: `..` só passa a ser aceito em imagens.

## Entrega

1. Branch `fix/0.4.2`, um commit por fase.
2. Versão 0.4.2, `packed/` regenerado, `Lume.exe` e instalador novos em `D:\Desktop\Lume`.
3. Junção na `main` e qualquer envio ao GitHub só com seu pedido.

## Riscos e retorno

| Risco | Proteção |
| --- | --- |
| Nota de outro programa deixa de ter propriedades reconhecidas | Decisão 1. O arquivo não é alterado |
| Negrito por linha altera uma seleção que antes funcionava | Seleção simples mantém o caminho atual; os 54 testes JS atuais precisam passar |
| `..` abrir acesso indevido | Limite na pasta aberta e recusa de atalhos em cada nível |
| X descartar algo importante | Perguntas de salvamento não são fechadas; a nota segue o fluxo normal de gravação |

Para voltar atrás, basta desfazer o commit da fase. Nenhum formato de arquivo ou de sessão muda.

## O que já foi testado

Numa cópia fora do projeto, um protótipo das regras dos bugs 1 (regra da linha em branco), 3, 8 e 9 e do gerador de `id` do bug 6 produziu os resultados desta spec, com os 54 testes atuais passando. As demais correções ainda não foram experimentadas.
