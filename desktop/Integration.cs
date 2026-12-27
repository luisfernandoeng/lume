using System.Globalization;

namespace Lume;

internal static class Integration
{
    // Windows DWM expects COLORREF (0x00BBGGRR). -1 restores the system default.
    internal static int ColorRef(string? hex)
    {
        if (hex == null || hex.Length != 7 || hex[0] != '#' ||
            !int.TryParse(hex.AsSpan(1), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var rgb))
            return -1;
        return ((rgb & 255) << 16) | (rgb & 0xff00) | (rgb >> 16);
    }

    internal static string BrowserAddress(string url)
    {
        if (url.Length is < 8 or > 8192 || url.Any(c => char.IsControl(c) || char.IsWhiteSpace(c) || c is '"' or '\\') ||
            !Uri.TryCreate(url, UriKind.Absolute, out var uri) || !uri.IsWellFormedOriginalString() ||
            uri.Scheme is not ("https" or "http") || uri.UserInfo.Length > 0 ||
            uri.HostNameType is not (UriHostNameType.Dns or UriHostNameType.IPv4 or UriHostNameType.IPv6))
            throw new IOException("Escolha um endereço HTTP ou HTTPS válido.");
        return uri.AbsoluteUri;
    }
}
