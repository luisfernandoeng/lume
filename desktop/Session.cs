using System.Text.Json;

namespace Lume;

internal sealed partial class Documents : IDisposable
{
    // The path comes from the native host only. Tests supply their own isolated location.
    private string sessionPath;
    private readonly bool independentWindow;
    private FileStream? lease;
    private Snapshot? stored;
    private string? lastDraft;
    private sealed record Snapshot(string? Path, string? Root, int Cursor, string? Draft);

    internal Documents(string sessionPath, bool independentWindow = false)
    {
        this.sessionPath = Path.GetFullPath(sessionPath);
        this.independentWindow = independentWindow;
    }

    public void Dispose() => lease?.Dispose();

    private static void ValidateDraft(string text)
    {
        if (text.Contains('\0')) throw new IOException("O rascunho contém um caractere nulo.");
        if (Utf8.GetByteCount(text) > MaxDocument) throw new IOException("O rascunho excede o limite de 16 MiB.");
    }

    private void Store(int cursor, string? draft)
    {
        if (independentWindow && lease == null)
            throw new IOException("A sessão não está disponível. Salve uma cópia do rascunho em arquivo.");
        var snapshot = new Snapshot(Current, folder?.Root, Math.Max(0, cursor), draft);
        if (snapshot == stored && File.Exists(sessionPath)) return;
        var directory = Path.GetDirectoryName(sessionPath)!;
        Directory.CreateDirectory(directory);
        CheckDirectory(directory);
        if (File.Exists(sessionPath) && File.GetAttributes(sessionPath).HasFlag(FileAttributes.ReparsePoint))
            throw new IOException("O arquivo de sessão não pode ser um link.");
        // Text and position are committed together. A failed write leaves the last good draft intact.
        AtomicWrite(sessionPath, temp =>
        {
            using var output = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            JsonSerializer.Serialize(output, snapshot);
            output.Flush(flushToDisk: true);
        });
        stored = snapshot;
    }

    internal bool Checkpoint(int cursor, bool guide)
    {
        if (!guide) Store(cursor, Current == null ? lastDraft : null);
        return true;
    }

    internal bool SaveDraft(string text, int cursor)
    {
        if (Current != null) throw new IOException("O documento atual já tem um arquivo associado.");
        ValidateDraft(text);
        var next = text.Length == 0 ? null : text;
        Store(next == null ? 0 : cursor, next);
        lastDraft = next;
        return true;
    }

    private static bool Recoverable(Exception error) =>
        error is IOException or UnauthorizedAccessException or JsonException or ArgumentException or NotSupportedException;

    internal void Switched()
    {
        // A switch has already succeeded. The next JS checkpoint retries and
        // reports persistence failures without repeating a save or creation.
        try { Checkpoint(0, false); }
        catch (Exception error) when (Recoverable(error)) { }
    }

    private static Snapshot? ReadSnapshot(string path)
    {
        if (!File.Exists(path)) return null;
        CheckDirectory(Path.GetDirectoryName(path)!);
        if (File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint))
            throw new IOException("A sessão é um link.");
        using var input = File.OpenRead(path);
        // A JSON escape can take six bytes per source character, plus two Windows paths.
        if (input.Length > MaxDocument * 6L + 524288) throw new IOException("Sessão grande demais.");
        var snapshot = JsonSerializer.Deserialize<Snapshot>(input) ?? throw new JsonException();
        if (snapshot.Draft != null) ValidateDraft(snapshot.Draft);
        return snapshot;
    }

    private Snapshot? Acquire(bool explicitFile, List<string> warnings)
    {
        if (!independentWindow) return explicitFile ? null : ReadSnapshot(sessionPath);
        if (lease != null) throw new IOException("Uma sessão já foi aberta.");
        var directory = Path.GetDirectoryName(sessionPath)!;
        Directory.CreateDirectory(directory);
        CheckDirectory(directory);
        // Hold a separate handle for the life of the window. The JSON itself
        // is replaced atomically and therefore cannot be used as a lock.
        for (int i = 0; i < 256; i++)
        {
            var path = i == 0 ? sessionPath : Path.Combine(directory, $"session-dotnet-{i}.json");
            var guard = Path.ChangeExtension(path, ".lock");
            if (File.Exists(guard) && File.GetAttributes(guard).HasFlag(FileAttributes.ReparsePoint)) continue;
            FileStream handle;
            try { handle = File.Open(guard, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
            catch (IOException error) when ((error.HResult & 0xffff) is 32 or 33) { continue; }
            try
            {
                var snapshot = ReadSnapshot(path);
                if (explicitFile && snapshot?.Draft is { Length: > 0 })
                {
                    if (warnings.Count == 0) warnings.Add("Abra outra janela do Lume para recuperar o rascunho anterior.");
                    continue;
                }
                sessionPath = path;
                lease = handle;
                return snapshot;
            }
            catch (Exception error) when (Recoverable(error))
            {
                if (warnings.Count == 0) warnings.Add("Uma sessão danificada foi preservada.");
            }
            finally { if (lease != handle) handle.Dispose(); }
        }
        throw new IOException("Todas as sessões estão ocupadas.");
    }

    // Do not follow UNC or device paths from an edited recovery file.
    private static bool LocalPath(string path) =>
        path.Length >= 3 && char.IsAsciiLetter(path[0]) && path[1] == ':' && path[2] is '\\' or '/';

    internal object Ready(string? startup, bool firstRun = true)
    {
        New();
        folder = null;
        object? doc = null, listing = null;
        var warnings = new List<string>();
        int cursor = 0;
        Snapshot? saved = null;
        try { saved = stored = Acquire(startup != null, warnings); }
        catch (Exception error) when (Recoverable(error))
        {
            warnings.Add("Não foi possível ler a sessão anterior.");
        }
        if (saved?.Root is string root)
        {
            try
            {
                if (!LocalPath(root)) throw new IOException("Pasta inválida.");
                listing = Folder(root);
            }
            catch (Exception error) when (Recoverable(error))
            {
                warnings.Add("Não foi possível reabrir a pasta anterior.");
            }
        }
        try
        {
            if ((startup ?? saved?.Path) is string path)
            {
                if (startup == null && !LocalPath(path)) throw new IOException("Caminho inválido.");
                doc = Open(path);
            }
            else if (saved?.Draft is { Length: > 0 } text)
            {
                ValidateDraft(text);
                lastDraft = text;
                doc = new { draft = true, name = "Sem título.md", text };
            }
            if (doc != null && (startup == null || string.Equals(Current, saved?.Path, StringComparison.OrdinalIgnoreCase)))
                cursor = Math.Max(0, saved?.Cursor ?? 0);
        }
        catch (Exception error) when (Recoverable(error))
        {
            warnings.Add("Não foi possível reabrir o documento. " + error.Message);
        }
        return new { session = true, firstRun, doc, folder = listing, cursor, warning = warnings.Count > 0 ? string.Join(" ", warnings) : null };
    }
}
