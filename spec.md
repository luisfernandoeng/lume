# Spec: correções de salvamento, rascunho e exportação (Lume 0.4.0)

Status: **aguardando aprovação**. Nenhum código foi alterado.

## Objetivo

Impedir que o Lume pare de salvar após uma falha passageira, avisar quando houver outro rascunho guardado e manter no PDF/HTML as quebras de linha vistas no editor.

## Situação na 0.4.0

A revisão foi feita na 0.3.0. Os cenários foram repetidos no `Lume.exe` 0.4.0 com perfis isolados.

| # | Bug | Na 0.4.0 | Evidência |
| --- | --- | --- | --- |
| 1 | Autosave para após falha passageira | **Continua** | Arquivo travado por 4 s. Depois de liberado, mais texto digitado e 7,5 s de espera, o disco seguia com o texto antigo |
| 1b | Trava confundida com conflito | **Continua** | Com o arquivo totalmente bloqueado, o aviso diz "removido ou alterado fora do Lume", o que não ocorreu |
| 2 | Rascunho escondido | **Continua** | Dois rascunhos em disco (`session-0` e `session-1`), um só na tela, nenhum aviso |
| 3 | X não fecha após queda da interface | **Já corrigido** | O aviso aparece na queda e de novo ao clicar no X. "Sim" fecha |
| 4 | Exportação junta linhas | **Continua** | `print-core.js` é igual ao da 0.3.0: `linha 1\nlinha 2` vira um só `<p>` sem `<br>` |

O bug 3 sai do escopo. `shutdown.rs` já tem testes para ele.

## Fora do escopo

- Versão C# (`desktop/`). Ela usa a mesma interface, mas seus erros não terão o campo `retry`, então o autosave dela continua pausando como hoje. A correção 4 vale para as duas.
- Bugs menores da revisão, número da versão e instalador.
- Botão para abrir o outro rascunho direto. O aviso explica como chegar a ele.
- Fusão de conflitos. Conflito real continua pausando o autosave.

## Decisões para você confirmar

1. **Quebras de linha:** toda quebra simples passa a aparecer no PDF/HTML, como no editor. Efeito colateral: um `.md` com linhas cortadas em 80 colunas também sairá cortado no PDF. O arquivo `.md` não muda.
2. **Git antes de mexer:** criar o repositório local e um commit com a 0.4.0 intacta. O projeto não tem Git, e os arquivos foram trocados durante a revisão. Sem isso, não há como desfazer com segurança. Nada é enviado ao GitHub.
3. **Compilação:** as correções 1 e 2 mexem em Rust, que não está no PATH deste computador. É preciso instalar Rust `x86_64-pc-windows-gnu` (1.89 ou mais recente, por causa de `File::try_lock`) e MinGW-w64, ou compilar onde a 0.4.0 foi gerada.

## Correção 1: autosave volta sozinho

### Regra

| Tipo | Exemplos | Comportamento |
| --- | --- | --- |
| Passageiro | arquivo ou histórico em uso, erro de E/S, acesso negado, disco cheio | Mostra o aviso e tenta de novo após 2, 4, 8, 16 e depois a cada 30 s. Digitar também provoca nova tentativa |
| Definitivo | conteúdo mudou, arquivo removido, mais de 16 MiB, formato inválido, sessão indisponível | Pausa como hoje, até o usuário salvar ou escolher outro arquivo |

### Contrato

A resposta de erro do Rust ganha um campo. O restante não muda.

```json
{"id": 7, "ok": false, "error": "…", "retry": true}
```

`retry` ausente ou `false` significa definitivo.

### Rust

**`native/src/main.rs`**
- Criar o tipo de erro e a classificação:

```rust
#[derive(Debug)]
pub struct Transient(pub String);
impl std::fmt::Display for Transient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for Transient {}

type AppError = Box<dyn std::error::Error>;
pub fn is_transient(e: &AppError) -> bool {
    e.is::<Transient>() || e.is::<std::io::Error>() || e.is::<windows::core::Error>()
}
/// Acrescenta contexto sem perder a classificação.
pub fn context(prefix: &str, e: AppError) -> AppError {
    let text = format!("{prefix} {e}");
    if is_transient(&e) { Box::new(Transient(text)) } else { text.into() }
}
```

- Em `dispatch`, incluir `"retry": is_transient(&e)` na resposta de erro. O erro de impressão em `event` não muda.

**`native/src/documents.rs`**, em `lock_original`
- `File::open`: `NotFound` retorna `CONFLICT`. Os demais erros retornam `Transient("O arquivo está em uso por outro programa.")`.
- `try_lock`: a mesma mensagem atual, agora como `Transient`.
- Conteúdo diferente continua retornando `CONFLICT`, definitivo.

**`native/src/history.rs`**
- `writer` e `snapshot`: trocar os `format!` por `context(...)`. Hoje eles transformam o erro em texto e a classificação se perderia.
- `open`: nos códigos 32 e 33, retornar `Transient`. Nos demais, manter o `io::Error` original em vez de `e.to_string()`.

### Interface

**`src/bridge.js`**: em `listenClosing`, rejeitar com `Object.assign(new Error(data.error),{retry:data.retry===true})`.

**`src/autosave.js`**
- Construtor: `this.failures=0`.
- `cancel()`: também limpa `this.retryTimer`.
- `flush()`: substituir `.then(this.write).catch(this.report)` por:

```js
.then(this.write).then(()=>{this.failures=0},error=>{
  this.report(error)
  if(error?.retry && !this.paused)
    this.retryTimer=setTimeout(()=>this.flush(),Math.min(2000*2**this.failures++,30000))
})
```

**`src/app.js`**
- Novo estado `savePaused=false`. `saveError` passa a ser só a mensagem visível, e `savePaused` decide se o autosave roda.
- Trocar `!saveError` por `!savePaused` em `changed` (linha 215), no `finally` de `run` (624) e no evento `blur` (706). Trocar `saveError` por `savePaused` na guarda de `writeChanges` (300).
- Onde `saveError` é zerado (linhas 99, 235 e 321), zerar também `savePaused`. Zerar ambos após gravar o rascunho em `writeChanges`, para o aviso sumir mesmo que o usuário já tenha digitado mais.
- `reportFailure(error)`: definir `savePaused=!error.retry`. Se for passageiro, mostrar só na primeira falha: "Não foi possível salvar agora. O Lume vai tentar de novo." Se for definitivo, manter o texto atual.
- `mayLeave` não muda: tenta gravar uma vez e, se falhar, abre o diálogo atual.

## Correção 2: rascunho que parecia perdido

**`native/src/session.rs`**
- `acquire`, ao abrir sem arquivo indicado:
  1. Se a sessão 0 estiver livre, usá-la, como hoje.
  2. Se estiver ocupada, usar a primeira sessão livre **que tenha rascunho**.
  3. Sem rascunho livre, usar a primeira sessão livre, como hoje.

  Isso garante que "abra uma nova janela" leve mesmo ao rascunho, inclusive se houver uma sessão de arquivo antes dele. Durante a busca, manter o bloqueio da primeira sessão livre e não criar `.lock` para números sem `.json`.
- `acquire`, com arquivo indicado: não muda a escolha. Remover o aviso de dentro do laço.
- Nova função `other_drafts(&self) -> bool`: percorre os `session-N.json` existentes, exceto o da própria janela. Ignora os que estiverem em uso ou danificados e retorna `true` ao achar um rascunho não vazio. Não cria arquivos.
- `restore`: após `acquire`, se `other_drafts()`, acrescentar **um** aviso: "Há outro rascunho guardado. Abra uma nova janela do Lume para recuperá-lo."

**`src/controls.js`**: `toast(message, ms=3000)`.

**`src/app.js`**, linha 705: `toast(initial.warning,10000)`. Três segundos é pouco para esse aviso.

Limite aceito: se duas janelas abrirem no mesmo instante, a verificação pode fazer uma delas escolher outra sessão. Nenhum texto se perde, e o aviso volta na próxima abertura.

## Correção 4: quebras de linha na exportação

- **`src/print-core.js`**, linha 13: `new MarkdownIt({ html: false, linkify: false, breaks: true })`.
- **`README.md`**, item de exportação: acrescentar "Quebras de linha simples são mantidas no PDF e no HTML."

## Testes

Cada teste é escrito antes e precisa falhar no código atual.

| Arquivo | Caso |
| --- | --- |
| `tests/print.test.js` | `linha 1\nlinha 2` gera `<br>`. Bloco de código e fórmula de várias linhas não ganham `<br>` |
| `tests/autosave.test.js` | Erro com `retry` tenta de novo em 2 s e depois em 4 s, e para após o sucesso |
| `tests/autosave.test.js` | O intervalo não passa de 30 s e volta a 2 s depois de um sucesso |
| `tests/autosave.test.js` | Erro sem `retry` não agenda nada. `cancel()` e `pause()` cancelam a nova tentativa |
| `documents.rs` | Arquivo aberto com `share_mode(0)`: erro passageiro, original intacto. Liberado, salva |
| `documents.rs` | Conteúdo alterado ou arquivo removido: erro definitivo |
| `history.rs` | Histórico em uso: erro passageiro mesmo com o texto de contexto |
| `session.rs` | Dois rascunhos fechados: a primeira abertura mostra um e avisa. A segunda janela mostra o outro |
| `session.rs` | Rascunho na sessão 2 e arquivo na sessão 1: a segunda janela abre o rascunho |
| `session.rs` | Sem outro rascunho, ou com o outro em uso: nenhum aviso |

**Regressão:** todos os testes atuais da interface, do Rust e do C#, além de `--self-test` e `--integration-test`.

**No aplicativo compilado, com perfil isolado:**
1. Travar o arquivo por 4 s, de leitura e total. O texto deve chegar ao disco sozinho em até 10 s após a liberação, e o aviso deve sumir.
2. Alterar o arquivo em outro programa. O autosave deve pausar e não sobrescrever.
3. Repetir o caso dos dois rascunhos. O aviso aparece, e a segunda janela abre o outro.
4. Exportar um PDF com linhas seguidas nos seis modelos.

## Fases

1. **Base:** Git com a 0.4.0 intacta, se aprovado, com `node_modules`, `dist`, `publicar`, `native/target`, `bin` e `obj` no `.gitignore`. Rodar os testes atuais.
2. **Exportação (correção 4):** 3 arquivos, sem Rust.
3. **Autosave, interface:** `autosave.js`, `bridge.js`, `app.js` e testes. Sozinha não muda o comportamento, pois nenhum erro traz `retry` ainda.
4. **Autosave, Rust:** `main.rs`, `documents.rs`, `history.rs` e testes.
5. **Rascunho:** `session.rs`, `controls.js`, `app.js` e testes.
6. **Fechamento:** regenerar `packed/`, compilar, fazer a verificação no aplicativo e só então trocar o `Lume.exe`.

Cada fase termina com os testes passando e um commit. As fases 4 a 6 dependem da decisão 3.

## Riscos e retorno

- **Disco cheio ou arquivo somente leitura:** o Lume tentará a cada 30 s enquanto a nota estiver aberta. O aviso permanece visível, e "Salvar como" continua disponível.
- **Pen drive ou rede desconectados:** o arquivo aparece como removido, e o autosave pausa como hoje.
- **Formato dos dados:** sessões e histórico não mudam, então voltar à 0.4.0 é seguro.
- **Como desfazer:** reverter o commit da fase e recompilar.
