using System.Globalization;
using System.Security.Cryptography;

namespace Lume;

internal sealed partial class Documents
{
    private static readonly CultureInfo Invariant = CultureInfo.InvariantCulture;

    private string HistoryPath(bool create)
    {
        var current = Current ?? throw new IOException("Salve esta nota em um arquivo primeiro.");
        var hash = Convert.ToHexString(SHA256.HashData(Utf8.GetBytes(current.ToUpperInvariant())));
        var dir = Path.GetDirectoryName(sessionPath)!;
        if (create) Directory.CreateDirectory(dir);
        CheckDirectory(dir);
        foreach (var part in new[] { "History-dotnet", hash })
        {
            dir = Path.Combine(dir, part);
            if (create) Directory.CreateDirectory(dir);
            if (Directory.Exists(dir)) CheckDirectory(dir);
        }
        return dir;
    }

    private static bool ValidVersion(string id)
    {
        if (id.Length is not (10 or 51) ||
            !DateOnly.TryParseExact(id[..10], "yyyy-MM-dd", Invariant, DateTimeStyles.None, out _)) return false;
        return id.Length == 10 || (id[10] == '-' && id[18] == '-' &&
            id[11..18].All(char.IsAsciiDigit) && Guid.TryParseExact(id[19..], "N", out _));
    }

    private void PreserveVersion(bool restoring)
    {
        var dir = HistoryPath(true);
        var now = DateTime.Now;
        var day = now.ToString("yyyy-MM-dd", Invariant);
        var id = restoring ? day + "-" + now.ToString("HHmmssf", Invariant) + "-" + Guid.NewGuid().ToString("N") : day;
        var dest = Path.Combine(dir, id + ".snapshot");
        if (!restoring && File.Exists(dest)) return;
        if (!ReadLimited(Current!, MaxDocument).AsSpan().SequenceEqual(original))
            throw new IOException("O arquivo foi alterado fora do Lume. Use Salvar como para criar uma cópia.");
        try
        {
            AtomicWrite(dest, temp =>
            {
                using var output = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None);
                output.Write(original);
                output.Flush(true);
            }, createOnly: true);
        }
        catch (IOException) when (!restoring && File.Exists(dest))
        {
            // A second window can win the race to record today's first saved state.
        }
    }

    internal bool BackupBeforeRestore()
    {
        PreserveVersion(true);
        return true;
    }

    internal object[] History()
    {
        if (Current == null) return [];
        var dir = HistoryPath(false);
        if (!Directory.Exists(dir)) return [];
        return new DirectoryInfo(dir).EnumerateFiles("*.snapshot")
            .Where(f => !f.Attributes.HasFlag(FileAttributes.ReparsePoint) && f.Length <= MaxDocument)
            .Select(f => new { id = Path.GetFileNameWithoutExtension(f.Name), size = f.Length })
            .Where(o => ValidVersion(o.id)).OrderByDescending(o => o.id, StringComparer.Ordinal)
            .Select(o => new { o.id, date = o.id[..10], o.size }).ToArray();
    }

    internal object Revision(string id)
    {
        if (!ValidVersion(id)) throw new IOException("Versão inválida.");
        var path = Child(HistoryPath(false), id + ".snapshot", false);
        return new { text = Decode(ReadLimited(path, MaxDocument)), date = id[..10] };
    }
}
