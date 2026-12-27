using System.Text;
using System.Text.Json;
using Lume;

var dir = Directory.CreateDirectory(Path.Combine(AppContext.BaseDirectory, "fixture-" + Guid.NewGuid().ToString("N")));
var root = dir.FullName;
var sessionPath = Path.Combine(root, "session-dotnet.json");
var files = new Documents(sessionPath);
int checks = 0;

void Check(bool result, string label)
{
    if (!result) throw new InvalidOperationException(label);
    checks++;
}

void Fails(Action action, string label)
{
    try { action(); }
    catch (IOException) { checks++; return; }
    throw new InvalidOperationException(label);
}

JsonElement Resume(string? startup = null) =>
    JsonSerializer.SerializeToElement(new Documents(sessionPath).Ready(startup));

try
{
    Fails(() => files.Refresh(), "Atualização sem pasta");
    Fails(() => files.Read("X.md"), "Leitura sem pasta");
    Fails(() => files.CreateNote("X.md"), "Criação sem pasta");
    var sample = Path.Combine(root, "Atenção.md");
    foreach (var bom in new[] { true, false })
    foreach (var eol in new[] { "\n", "\r\n", "\r" })
    {
        var encoding = new UTF8Encoding(bom);
        var initial = $"# Olá{eol}π 🐚{eol}";
        File.WriteAllText(sample, initial, encoding);
        var opened = JsonSerializer.SerializeToElement(files.Open(sample));
        Check(opened.GetProperty("text").GetString() == initial, "Leitura UTF-8");
        files.Save(sample, "# Olá\nπ 🐚\nfim");
        var expected = encoding.GetPreamble().Concat(encoding.GetBytes(initial + "fim"));
        Check(File.ReadAllBytes(sample).SequenceEqual(expected), "BOM e final de linha");
    }
    File.WriteAllText(sample, "alterado por outro editor");
    Fails(() => files.Save(sample, "novo"), "Conflito externo");
    Check(File.ReadAllText(sample) == "alterado por outro editor", "Nenhum dado sobrescrito");

    var copy = Path.Combine(root, "Cópia.txt");
    files.Save(copy, "Salvo em outro local");
    Check(File.ReadAllText(copy) == "Salvo em outro local", "Salvar como");
    Fails(() => Documents.AtomicWrite(copy, path =>
    {
        File.WriteAllText(path, "rascunho incompleto");
        throw new IOException("Sem espaço");
    }), "Falha simulada durante a gravação");
    Check(File.ReadAllText(copy) == "Salvo em outro local", "Gravação atômica");
    Check(!Directory.EnumerateFiles(root, "*.tmp").Any(), "Limpeza do arquivo temporário");

    var invalid = Path.Combine(root, "inválido.txt");
    File.WriteAllBytes(invalid, [0xFF, 0xFE, 0x20, 0x00]);
    Fails(() => files.Open(invalid), "Codificação inválida");
    Check(files.Current == copy, "Falha ao abrir preserva documento");
    Fails(() => files.Save(Path.Combine(root, "errado.exe"), "oi"), "Extensão inválida");

    var child = Directory.CreateDirectory(Path.Combine(root, "anexos")).FullName;
    var note = Path.Combine(child, "outro.markdown");
    File.WriteAllText(note, "teste");
    var img = Path.Combine(child, "meu arquivo.png");
    File.WriteAllBytes(img, [0x89, 0x50, 0x4E, 0x47]);
    var list = JsonSerializer.SerializeToElement(files.Folder(root));
    Check(list.GetProperty("files").GetArrayLength() == 4, "Filtro da pasta");
    Check(list.GetProperty("name").GetString() == dir.Name, "Nome da pasta");
    Check(list.GetProperty("root").GetString() == root, "Caminho absoluto da pasta");
    Check(!list.GetProperty("truncated").GetBoolean(), "Listagem completa");
    Check(list.GetProperty("files").EnumerateArray().Any(f =>
        f.GetProperty("relative").GetString() == "anexos/outro.markdown" &&
        f.GetProperty("name").GetString() == "outro.markdown"), "Caminho relativo com barra");
    Check(files.Read("anexos/outro.markdown") == "teste", "Leitura sem abrir");
    Check(files.Current == copy, "Indexação preserva a nota ativa");
    Fails(() => files.Read("inválido.txt"), "Codificação inválida durante a indexação");
    Fails(() => files.Read("../Atenção.md"), "Leitura fora da pasta");
    Fails(() => files.Read("anexos/meu arquivo.png"), "Arquivo fora da lista de documentos");
    var indexed = Path.Combine(root, "Indexação.md");
    File.WriteAllText(indexed, "# Olá\n\n#teste", new UTF8Encoding(true));
    Fails(() => files.Read("Indexação.md"), "Arquivo novo ainda sem atualização");
    var refreshed = JsonSerializer.SerializeToElement(files.Refresh());
    Check(refreshed.GetProperty("files").GetArrayLength() == 5, "Atualização encontra nova nota");
    Check(files.Read("Indexação.md") == "# Olá\n\n#teste", "Indexação sem BOM");
    Check(files.Current == copy, "Atualização preserva a nota ativa");
    files.Save(copy, "Salvo\nsem mudar o padrão");
    Check(File.ReadAllText(copy) == "Salvo\rsem mudar o padrão", "Indexação preserva final de linha e bytes originais");
    foreach (var relative in new[] { "", ".md", "../fuga.md", "/fora.md", "pasta\\fora.md",
        "anexos/../fora.md", "outro.txt", "anexos/novo:fluxo.md", "anexos//novo.md", "pasta./nova.md",
        "CON.md", "com1.md", "LPT².md", "NUL.md", "PRN.md", "CONOUT$.md", indexed })
        Fails(() => files.CreateNote(relative), "Caminho de criação recusado: " + relative);
    var created = JsonSerializer.SerializeToElement(files.CreateNote("anexos/Próxima versão.md"));
    var createdPath = Path.Combine(child, "Próxima versão.md");
    Check(created.GetProperty("path").GetString() == createdPath && files.Current == createdPath,
        "Criação seleciona a nota nova");
    Check(created.GetProperty("name").GetString() == "Próxima versão.md", "Nome da nota criada");
    Check(created.GetProperty("text").GetString() == "# Próxima versão\n\n", "Título inicial da nota");
    Check(files.Read("anexos/Próxima versão.md") == "# Próxima versão\n\n", "Nova nota disponível para o índice");
    files.Save(createdPath, "# Próxima versão\n\nRascunho");
    Fails(() => files.CreateNote("anexos/Próxima versão.md"), "Recusa sobrescrever");
    Check(File.ReadAllText(createdPath) == "# Próxima versão\n\nRascunho", "Nota existente permanece intacta");
    File.Delete(indexed);
    Fails(() => files.Read("Indexação.md"), "Arquivo removido antes da leitura");
    Check(JsonSerializer.SerializeToElement(files.Refresh()).GetProperty("files").GetArrayLength() == 5,
        "Atualização descarta arquivo removido");
    // A depth-limited scan reports that it could not cover the entire tree.
    var deep = new Stack<DirectoryInfo>();
    try
    {
        var parent = dir;
        for (var i = 0; i < 9; i++) { parent = parent.CreateSubdirectory($"sub-{i}"); deep.Push(parent); }
        Check(JsonSerializer.SerializeToElement(files.Refresh()).GetProperty("truncated").GetBoolean(),
            "Limite de profundidade sinalizado");
    }
    finally { while (deep.TryPop(out var sub)) sub.Delete(); }
    files.OpenRelative("anexos/outro.markdown");
    Check(files.Current == note, "Abrir na subpasta");
    Fails(() => files.OpenRelative("../outro.md"), "Caminho fora da lista");
    var uri = Documents.Image(copy, "anexos/meu%20arquivo.png");
    Check(uri == "data:image/png;base64,iVBORw==", "Imagem local");
    foreach (var src in new[] { "https://example.org/imagem.png", img, "../anexos/meu arquivo.png", "..%2fanexos/meu arquivo.png", "Atenção.md", "anexos/meu arquivo.png:stream" })
        Check(Documents.Image(copy, src) == null, "Caminho de imagem recusado");
    foreach (var src in new[] { "../anexos/meu arquivo.png", "..%2fanexos/./meu arquivo.png" })
        Check(Documents.Image(note, src, root) == uri, "Imagem acima da nota, dentro da pasta aberta");
    Check(Documents.Image(note, "../anexos/meu arquivo.png") == null, "Sem pasta aberta, a nota é o limite");
    foreach (var src in new[] { $"../../{dir.Name}/anexos/meu arquivo.png", "/anexos/meu arquivo.png" })
        Check(Documents.Image(note, src, root) == null, "Imagem fora da pasta aberta");
    foreach (var relative in new[] { "nova/CON.md", "nova/x.txt", "1/2/3/4/5/6/7/8/9/x.md" })
        Fails(() => files.CreateNote(relative), "Criação inválida em pasta nova: " + relative);
    Check(!Directory.Exists(Path.Combine(root, "nova")) && !Directory.Exists(Path.Combine(root, "1")),
        "Caminho inválido não cria pastas");
    files.CreateNote("nova/dentro/nota.md");
    Check(File.Exists(Path.Combine(root, "nova", "dentro", "nota.md")), "Criação de pastas da nota");
    Directory.Delete(Path.Combine(root, "nova"), true);
    files.Open(note);
    File.Delete(note);
    Fails(() => files.Save(note, "restaurar"), "Arquivo removido fora do editor");
    files.New();
    Check(files.Current == null, "Novo documento");
    var blank = Resume();
    Check(blank.GetProperty("session").GetBoolean(), "Contrato de restauração");
    Check(blank.GetProperty("doc").ValueKind == JsonValueKind.Null &&
        blank.GetProperty("folder").ValueKind == JsonValueKind.Null, "Primeira sessão vazia");
    Fails(() => files.AutoSave("sem destino"), "Sem diálogo automático para documento sem nome");
    const string draft = "Rascunho 🐚\n\n#ação";
    files.SaveDraft(draft, 7);
    var recovered = Resume();
    Check(recovered.GetProperty("doc").GetProperty("draft").GetBoolean(), "Rascunho identificado");
    Check(recovered.GetProperty("doc").GetProperty("name").GetString() == "Sem título.md",
        "Nome do rascunho");
    Check(recovered.GetProperty("doc").GetProperty("text").GetString() == draft,
        "Recuperação do texto do rascunho");
    Check(recovered.GetProperty("folder").GetProperty("root").GetString() == root,
        "Pasta e rascunho restaurados juntos");
    Check(recovered.GetProperty("cursor").GetInt32() == 7, "Posição do rascunho");
    var restored = new Documents(sessionPath);
    restored.Ready(null);
    restored.Checkpoint(11, false);
    Check(Resume().GetProperty("cursor").GetInt32() == 11 &&
        Resume().GetProperty("doc").GetProperty("text").GetString() == draft, "Checkpoint preserva rascunho");
    Fails(() => restored.SaveDraft("texto\0inválido", 1), "Validação de rascunho");
    Check(Resume().GetProperty("doc").GetProperty("text").GetString() == draft, "Falha mantém rascunho anterior");
    var explicitDoc = Resume(copy);
    Check(explicitDoc.GetProperty("doc").GetProperty("path").GetString() == copy &&
        explicitDoc.GetProperty("cursor").GetInt32() == 0, "Argumento tem prioridade");
    Check(explicitDoc.GetProperty("folder").ValueKind == JsonValueKind.Null, "Abertura avulsa não herda a pasta");
    restored.New();
    restored.Checkpoint(0, true);
    Check(Resume().GetProperty("doc").GetProperty("text").GetString() == draft, "Guia mantém a sessão");
    restored.SaveDraft("Guia editado", 2);
    Check(Resume().GetProperty("doc").GetProperty("text").GetString() == "Guia editado",
        "Guia editado vira rascunho");
    restored.SaveDraft("", 0);
    Check(Resume().GetProperty("doc").ValueKind == JsonValueKind.Null, "Rascunho vazio apaga o texto");
    restored.SaveDraft("temporário", 2);
    restored.New();
    restored.Checkpoint(0, false);
    Check(Resume().GetProperty("doc").ValueKind == JsonValueKind.Null, "Novo documento não recupera texto antigo");
    restored.SaveDraft("antes de salvar", 3);
    var final = Path.Combine(root, "Sessão.md");
    restored.Save(final, "antes de salvar");
    restored.AutoSave("mudança\nconfirmada");
    Check(File.ReadAllText(final) == "mudança\r\nconfirmada", "Salvamento automático no arquivo ativo");
    restored.Checkpoint(8, false);
    Fails(() => restored.SaveDraft("texto errado", 1), "Recusa rascunho quando há arquivo ativo");
    var named = Resume();
    Check(named.GetProperty("doc").GetProperty("path").GetString() == final &&
        named.GetProperty("cursor").GetInt32() == 8, "Reabertura de arquivo com posição");
    Check(!File.ReadAllText(sessionPath).Contains("antes de salvar"), "Arquivo salvo não mantém rascunho anterior");
    File.WriteAllText(final, "feito fora");
    Fails(() => restored.AutoSave("mudança"), "Conflito externo impede salvamento automático");
    Check(File.ReadAllText(final) == "feito fora", "Alteração externa preservada");
    Check(Resume().GetProperty("doc").GetProperty("text").GetString() == "feito fora",
        "Restauro lê versão atual do disco");
    File.Delete(final);
    Fails(() => restored.AutoSave("mudança"), "Arquivo removido impede salvamento automático");
    Check(!File.Exists(final), "Salvamento automático não recria arquivo apagado");
    var missing = Resume();
    Check(missing.GetProperty("doc").ValueKind == JsonValueKind.Null &&
        missing.GetProperty("folder").GetProperty("root").GetString() == root &&
        !string.IsNullOrEmpty(missing.GetProperty("warning").GetString()), "Pasta volta mesmo se o arquivo sumiu");
    var gone = dir.CreateSubdirectory("removida");
    restored.Folder(gone.FullName);
    restored.Open(copy);
    restored.Checkpoint(0, false);
    gone.Delete();
    var lostFolder = Resume();
    Check(lostFolder.GetProperty("folder").ValueKind == JsonValueKind.Null &&
        lostFolder.GetProperty("doc").GetProperty("path").GetString() == copy &&
        !string.IsNullOrEmpty(lostFolder.GetProperty("warning").GetString()), "Arquivo volta mesmo se a pasta sumiu");
    using (var first = new Documents(sessionPath, independentWindow: true))
    {
        first.Ready(null);
        first.New();
        first.SaveDraft("primeira janela", 5);
        using var second = new Documents(sessionPath, independentWindow: true);
        var other = JsonSerializer.SerializeToElement(second.Ready(null));
        Check(other.GetProperty("doc").ValueKind == JsonValueKind.Null,
            "Uma janela aberta não recebe a sessão da outra");
        second.SaveDraft("segunda janela", 3);
        Check(Resume().GetProperty("doc").GetProperty("text").GetString() == "primeira janela",
            "Duas janelas não sobrescrevem o mesmo rascunho");
    }
    using (var standalone = new Documents(sessionPath, independentWindow: true))
    {
        var start = JsonSerializer.SerializeToElement(standalone.Ready(copy));
        Check(start.GetProperty("doc").GetProperty("path").GetString() == copy,
            "Abertura explícita vence os rascunhos salvos");
        standalone.Checkpoint(2, false);
        Check(Resume().GetProperty("doc").GetProperty("text").GetString() == "primeira janela",
            "Arquivo explícito não desloca rascunho da sessão anterior");
    }
    using (var next = new Documents(sessionPath, independentWindow: true))
    using (var other = new Documents(sessionPath, independentWindow: true))
    {
        Check(JsonSerializer.SerializeToElement(next.Ready(null)).GetProperty("doc").GetProperty("text").GetString()
            == "primeira janela", "Restauração da primeira janela");
        Check(JsonSerializer.SerializeToElement(other.Ready(null)).GetProperty("doc").GetProperty("text").GetString()
            == "segunda janela", "Restauração da segunda janela");
        next.New();
        next.Switched();
        Check(Resume().GetProperty("doc").ValueKind == JsonValueKind.Null, "Troca de documento limpa o rascunho");
    }
    File.WriteAllText(sessionPath, "{");
    var broken = Resume();
    Check(broken.GetProperty("doc").ValueKind == JsonValueKind.Null &&
        !string.IsNullOrEmpty(broken.GetProperty("warning").GetString()), "Sessão inválida permite continuar");
    using (var fallback = new Documents(sessionPath, independentWindow: true))
    {
        fallback.Ready(null);
        fallback.Checkpoint(0, false);
        Check(File.ReadAllText(sessionPath) == "{", "Sessão danificada é preservada");
    }
    Check(Integration.ColorRef("#1234aB") == 0xab3412, "RGB convertido para BGR do Windows");
    Check(Integration.ColorRef("#zzzzzz") == -1 && Integration.ColorRef(null) == -1,
        "Cor ausente ou inválida usa o padrão nativo");
    Check(Integration.BrowserAddress("https://example.com/a?x=1&y=2") == "https://example.com/a?x=1&y=2",
        "Endereço HTTPS sem interpretação de comandos");
    Check(Integration.BrowserAddress("http://127.0.0.1:3000/") == "http://127.0.0.1:3000/",
        "Endereço HTTP local");
    foreach (var unsafeUrl in new[] { "", "file:///C:/arquivo", "javascript:alert(1)", "data:text/plain,x",
        @"C:\bloco.exe", "mailto:nome@example.com", "http:///arquivo", "https://exemplo.com/\"teste",
        "https://nome:senha@example.org/", "https://exemplo.com/\n", @"https:\\example.com" })
        Fails(() => Integration.BrowserAddress(unsafeUrl), "Endereço inválido recusado");
    var versions = new Documents(sessionPath);
    var historyFile = Path.Combine(root, "Versões.md");
    File.WriteAllText(historyFile, "Primeira versão\nπ", new UTF8Encoding(true));
    Check(!JsonSerializer.SerializeToElement(versions.Ready(historyFile, false)).GetProperty("firstRun").GetBoolean(),
        "Boas-vindas desativadas no teste");
    Check(versions.History().Length == 0, "Abrir não cria uma versão");
    versions.AutoSave("Primeira versão\nπ");
    Check(versions.History().Length == 0, "Gravar texto idêntico não cria uma versão");
    versions.AutoSave("Segunda versão");
    versions.Save(historyFile, "Terceira versão");
    var daily = JsonSerializer.SerializeToElement(versions.History());
    Check(daily.GetArrayLength() == 1, "Uma versão diária por arquivo");
    var dailyId = daily[0].GetProperty("id").GetString()!;
    var dailyDate = daily[0].GetProperty("date").GetString()!;
    Check(DateOnly.TryParseExact(dailyDate, "yyyy-MM-dd", null, System.Globalization.DateTimeStyles.None, out _),
        "Data ISO da versão diária");
    Check(daily[0].GetProperty("size").GetInt64() == Encoding.UTF8.GetByteCount("Primeira versão\nπ") + 3,
        "Tamanho da cópia inclui BOM");
    Check(JsonSerializer.SerializeToElement(versions.Revision(dailyId)).GetProperty("text").GetString()
        == "Primeira versão\nπ", "Versão preserva o texto anterior ao primeiro salvamento");
    Fails(() => versions.Revision("../" + dailyId), "ID da versão não permite travessia");
    Check(versions.BackupBeforeRestore(), "Cópia de segurança antes da restauração");
    var afterBackup = JsonSerializer.SerializeToElement(versions.History());
    Check(afterBackup.GetArrayLength() == 2, "Cópia de restauração distinta da diária");
    var backupId = afterBackup[0].GetProperty("id").GetString()!;
    Check(JsonSerializer.SerializeToElement(versions.Revision(backupId)).GetProperty("text").GetString()
        == "Terceira versão", "A cópia adicional preserva o estado mais recente");
    Check(File.ReadAllText(historyFile) == "Terceira versão", "Consulta não altera a nota em disco");
    File.WriteAllText(historyFile, "Alteração externa");
    Fails(() => versions.BackupBeforeRestore(), "Recusa restaurar sobre uma alteração externa");
    versions.New();
    Check(versions.History().Length == 0, "Rascunho sem histórico em disco");
    Check(!Directory.EnumerateFiles(root, "*.tmp").Any(), "Sessão sem temporários residuais");
    Console.WriteLine($"{checks} verificações passaram.");
}
finally
{
    // Remove only the temporary files created in this test run.
    foreach (var file in dir.GetFiles("*", SearchOption.AllDirectories)) file.Delete();
    foreach (var child in dir.GetDirectories("*", SearchOption.AllDirectories).OrderByDescending(d => d.FullName.Length))
        child.Delete();
    dir.Delete();
}
