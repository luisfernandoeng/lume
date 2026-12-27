using System.Text;

namespace Lume;

/// <summary>One open document. Preserve the exact original bytes to detect external edits.</summary>
internal sealed partial class Documents
{
    internal const string Extensions = "*.md;*.markdown;*.mdown;*.mkd;*.txt";
    const int MaxDocument = 16 * 1024 * 1024;
    const int MaxImage = 8 * 1024 * 1024;
    static readonly UTF8Encoding Utf8 = new(false, true);
    static readonly HashSet<string> Allowed = new(
        Extensions.Split(';').Select(s => s[1..]), StringComparer.OrdinalIgnoreCase);

    internal string? Current { get; private set; }
    private byte[] original = [];
    private string endOfLine = "\r\n";
    private bool bom;
    // Background reads capture one immutable snapshot, even during a refresh.
    private sealed record FolderIndex(string Root, HashSet<string> Files);
    private volatile FolderIndex? folder;
    internal string? Root => folder?.Root;
    private FolderIndex Selected => folder ?? throw new IOException("Abra uma pasta primeiro.");

    static byte[] ReadLimited(string path, int limit)
    {
        using var stream = File.OpenRead(path);
        if (stream.Length > limit)
            throw new IOException($"O arquivo excede o limite de {limit / 1048576} MiB.");
        var bytes = new byte[stream.Length];
        stream.ReadExactly(bytes);
        return bytes;
    }

    static void ValidateDocument(string path)
    {
        if (!Allowed.Contains(Path.GetExtension(path)))
            throw new IOException("Escolha um arquivo Markdown ou de texto (.md, .markdown, .mdown, .mkd ou .txt).");
        if (File.Exists(path) && File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint))
            throw new IOException("Escolha o arquivo original em vez de um link.");
    }

    internal void New()
    {
        Current = null;
        lastDraft = null;
        original = [];
        bom = false;
        endOfLine = "\r\n";
    }

    static string Decode(byte[] bytes)
    {
        var hasBom = bytes.AsSpan().StartsWith(Encoding.UTF8.Preamble);
        string text;
        try { text = Utf8.GetString(bytes.AsSpan(hasBom ? 3 : 0)); }
        catch (DecoderFallbackException)
        {
            throw new IOException("Não consegui ler esse arquivo como UTF-8. Converta uma cópia para UTF-8 e tente novamente.");
        }
        if (text.Contains('\0')) throw new IOException("Este arquivo parece conter dados binários.");
        return text;
    }

    internal object Open(string filename)
    {
        var path = Path.GetFullPath(filename);
        ValidateDocument(path);
        var bytes = ReadLimited(path, MaxDocument);
        var text = Decode(bytes);
        var first = text.IndexOfAny(['\r', '\n']);
        endOfLine = first < 0 || text.AsSpan(first).StartsWith("\r\n") ? "\r\n" : text[first].ToString();
        Current = path;
        lastDraft = null;
        original = bytes;
        bom = bytes.AsSpan().StartsWith(Encoding.UTF8.Preamble);
        return new { text, name = Path.GetFileName(path), path };
    }

    internal object Save(string filename, string text)
    {
        var path = Path.GetFullPath(filename);
        ValidateDocument(path);
        if (text.Contains('\0')) throw new IOException("O texto contém um caractere nulo.");
        var normalized = text.Replace("\r\n", "\n").Replace('\r', '\n').Replace("\n", endOfLine);
        var bytes = Utf8.GetBytes(bom ? "\uFEFF" + normalized : normalized);
        if (bytes.Length > MaxDocument) throw new IOException("O documento excede o limite de 16 MiB.");
        var isCurrent = string.Equals(path, Current, StringComparison.OrdinalIgnoreCase);
        if (isCurrent && !bytes.AsSpan().SequenceEqual(original)) PreserveVersion(false);
        AtomicWrite(path, temp => File.WriteAllBytes(temp, bytes), isCurrent ? original : null);
        Current = path;
        lastDraft = null;
        original = bytes;
        return new { name = Path.GetFileName(path), path };
    }

    internal object AutoSave(string text)
    {
        var path = Current ?? throw new IOException("Este documento ainda não tem um arquivo associado.");
        if (!File.Exists(path))
            throw new IOException("O arquivo foi removido. Use Salvar como para criar uma cópia.");
        // Save compares the original bytes immediately before replacing the file.
        return Save(path, text);
    }

    // Write in the same directory. If conversion, export or replacement fails, leave the old file intact.
    internal static void AtomicWrite(string path, Action<string> write, byte[]? expected = null, bool createOnly = false)
    {
        var temp = Path.Combine(Path.GetDirectoryName(path)!, $".lume-{Guid.NewGuid():N}.tmp");
        var exists = File.Exists(path);
        if (exists && createOnly) throw new IOException("Esta nota já existe.");
        try
        {
            write(temp);
            if (expected != null && (!exists || !File.Exists(path) ||
                !ReadLimited(path, MaxDocument).AsSpan().SequenceEqual(expected)))
                throw new IOException("O arquivo mudou ou foi removido fora do Lume. Use Salvar como para criar uma cópia.");
            if (exists) File.Replace(temp, path, null);
            else File.Move(temp, path);
        }
        finally
        {
            try { File.Delete(temp); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
    }

    static void CheckDirectory(string path)
    {
        var attributes = File.GetAttributes(path);
        if (!attributes.HasFlag(FileAttributes.Directory) || attributes.HasFlag(FileAttributes.ReparsePoint))
            throw new IOException("Escolha uma pasta original, sem atalhos.");
    }

    internal object Folder(string root)
    {
        root = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));
        var files = new HashSet<string>(StringComparer.Ordinal);
        var pending = new Stack<(string Path, int Depth)>();
        pending.Push((root, 0));
        int count = 0;
        bool truncated = false;
        const FileAttributes skip = FileAttributes.Hidden | FileAttributes.System | FileAttributes.ReparsePoint;
        while (pending.TryPop(out var dir))
        {
            try
            {
                CheckDirectory(dir.Path);
                foreach (var item in new DirectoryInfo(dir.Path).EnumerateFileSystemInfos())
                {
                    if (++count > 50_000) { truncated = true; pending.Clear(); break; }
                    if ((item.Attributes & skip) != 0) continue;
                    if (item is DirectoryInfo)
                    {
                        if (dir.Depth < 8) pending.Push((item.FullName, dir.Depth + 1));
                        else truncated = true;
                        continue;
                    }
                    if (!Allowed.Contains(item.Extension)) continue;
                    if (files.Count == 2000) { truncated = true; pending.Clear(); break; }
                    files.Add(Path.GetRelativePath(root, item.FullName).Replace('\\', '/'));
                }
            }
            catch (Exception ex) when (dir.Depth > 0 && ex is IOException or UnauthorizedAccessException)
            {
                truncated = true;
            }
        }
        folder = new(root, files);
        return new
        {
            name = new DirectoryInfo(root).Name, root, truncated,
            files = files.Order(StringComparer.Ordinal)
                .Select(relative => new { name = Path.GetFileName(relative), relative }).ToArray()
        };
    }

    internal object Refresh() => Folder(Selected.Root);

    static bool ValidPart(string part)
    {
        if (part.Length == 0 || part.EndsWith('.') || part.EndsWith(' ') || part.Any(char.IsControl) ||
            part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) return false;
        var device = part.Split('.', 2)[0].Trim().ToUpperInvariant();
        if (device is "CON" or "NUL" or "AUX" or "PRN" or "CONIN$" or "CONOUT$") return false;
        return !(device.Length == 4 && device[..3] is "COM" or "LPT" && "0123456789¹²³".Contains(device[3]));
    }

    // Reject alternate streams, reserved names, dot segments and reparse points.
    // A previously listed directory may have been replaced since enumeration.
    static string Child(string root, string relative, bool creating)
    {
        var parts = relative.Split('/');
        if (!parts.All(ValidPart)) throw new IOException("Nome ou caminho inválido.");
        CheckDirectory(root);
        var path = root;
        for (var i = 0; i < parts.Length - 1; i++)
        {
            path = Path.Combine(path, parts[i]);
            CheckDirectory(path);
        }
        path = Path.Combine(path, parts[^1]);
        if (!creating && (File.GetAttributes(path) & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != 0)
            throw new IOException("Escolha um arquivo local sem atalhos.");
        return path;
    }

    internal string Listed(string relative)
    {
        var snapshot = Selected;
        if (!snapshot.Files.Contains(relative)) throw new IOException("Selecione um arquivo da pasta aberta.");
        return Child(snapshot.Root, relative, false);
    }

    internal object OpenRelative(string relative) => Open(Listed(relative));

    internal string Read(string relative) => Decode(ReadLimited(Listed(relative), MaxDocument));

    internal object CreateNote(string relative)
    {
        var snapshot = Selected;
        // Validate everything first, so a refused name never leaves folders behind.
        var parts = relative.Split('/');
        if (!parts.All(ValidPart)) throw new IOException("Nome ou caminho inválido.");
        if (!Path.GetExtension(relative).Equals(".md", StringComparison.OrdinalIgnoreCase))
            throw new IOException("A nova nota precisa da extensão .md.");
        var title = Path.GetFileNameWithoutExtension(relative);
        if (string.IsNullOrWhiteSpace(title)) throw new IOException("O título está vazio.");
        if (parts.Length > 9) throw new IOException("Use no máximo 8 níveis de pastas.");
        for (var depth = 1; depth < parts.Length; depth++)
            Directory.CreateDirectory(Child(snapshot.Root, string.Join('/', parts[..depth]), true));
        var path = Child(snapshot.Root, relative, true);
        AtomicWrite(path, temp => File.WriteAllText(temp, $"# {title}\n\n", Utf8), createOnly: true);
        var next = new HashSet<string>(snapshot.Files, snapshot.Files.Comparer) { relative };
        folder = new(snapshot.Root, next);
        return OpenRelative(relative);
    }

    internal static string? Image(string? document, string source, string? root = null)
    {
        if (document == null || string.IsNullOrWhiteSpace(source) || source.Length > 2048) return null;
        try
        {
            var relative = Uri.UnescapeDataString(source).Replace('/', '\\');
            if (Path.IsPathRooted(relative) || relative.Contains(':')) return null;
            // A note may use images from anywhere in the open folder, but not above it.
            var path = Path.GetDirectoryName(document)!;
            var parts = new List<string>();
            var inside = root == null ? ".." : Path.GetRelativePath(root, path);
            if (inside.Split('\\')[0] != ".." && !Path.IsPathRooted(inside))
            {
                path = root!;
                if (inside != ".") parts.AddRange(inside.Split('\\'));
            }
            foreach (var part in relative.Split('\\', StringSplitOptions.RemoveEmptyEntries))
            {
                if (part == ".") continue;
                if (part != "..") parts.Add(part);
                else if (parts.Count == 0) return null;
                else parts.RemoveAt(parts.Count - 1);
            }
            foreach (var part in parts)
            {
                if (part.EndsWith('.') || part.EndsWith(' ') || part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
                    return null;
                path = Path.Combine(path, part);
                if (File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint)) return null;
            }
            if (!File.Exists(path)) return null;
            var mime = Path.GetExtension(path).ToLowerInvariant() switch
            {
                ".png" => "image/png",
                ".jpg" or ".jpeg" => "image/jpeg",
                ".gif" => "image/gif",
                ".webp" => "image/webp",
                _ => null
            };
            return mime == null ? null : $"data:{mime};base64,{Convert.ToBase64String(ReadLimited(path, MaxImage))}";
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or ArgumentException)
        {
            return null;
        }
    }
}
