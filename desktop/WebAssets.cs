using System.IO.Compression;
using System.Reflection;
using Microsoft.Web.WebView2.Core;

namespace Lume;

internal static class WebAssets
{
    internal const string Home = "https://lume.local/";
    private const string Headers = "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n" +
        "Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "font-src 'self' data:; img-src 'self' data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'\r\n";

    private static readonly Assembly App = typeof(WebAssets).Assembly;
    private static readonly Dictionary<string, string> Resources = App.GetManifestResourceNames()
        .Where(name => name.StartsWith("web/", StringComparison.Ordinal))
        .ToDictionary(name => "/" + name[4..].Replace('\\', '/'), name => name, StringComparer.Ordinal);

    private static Stream Open(string key)
    {
        var packed = App.GetManifestResourceStream(key) ?? throw new IOException("Recurso ausente no aplicativo.");
        using var decoder = new BrotliStream(packed, CompressionMode.Decompress);
        // WebView2 reads the returned stream later and expects it to be seekable.
        var decoded = new MemoryStream();
        decoder.CopyTo(decoded);
        decoded.Position = 0;
        return decoded;
    }

    internal static string Notices()
    {
        using var reader = new StreamReader(Open(Resources["/TERCEIROS.txt"]));
        return reader.ReadToEnd();
    }

    internal static void Configure(CoreWebView2 browser)
    {
        if (!Resources.ContainsKey("/index.html")) throw new InvalidOperationException("O aplicativo foi compilado sem a interface.");
        var settings = browser.Settings;
        settings.AreHostObjectsAllowed = false;
        settings.AreBrowserAcceleratorKeysEnabled = false;
        settings.AreDevToolsEnabled = false;
        settings.AreDefaultContextMenusEnabled = false;
        settings.IsGeneralAutofillEnabled = false;
        settings.IsPasswordAutosaveEnabled = false;
        settings.IsBuiltInErrorPageEnabled = false;

        // Only the initial navigation is allowed. A reload could discard an unsaved document.
        bool started = false;
        browser.NavigationStarting += (_, e) =>
        {
            e.Cancel = started || e.Uri != Home;
            if (!e.Cancel) started = true;
        };
        browser.NewWindowRequested += (_, e) => e.Handled = true;
        browser.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
        browser.DownloadStarting += (_, e) => e.Cancel = true;
        browser.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All,
            CoreWebView2WebResourceRequestSourceKinds.All);
        browser.WebResourceRequested += (_, e) =>
        {
            var uri = new Uri(e.Request.Uri);
            var path = uri.AbsolutePath == "/" ? "/index.html" : Uri.UnescapeDataString(uri.AbsolutePath);
            if (!e.Request.Uri.StartsWith(Home, StringComparison.Ordinal) || !Resources.TryGetValue(path, out var key))
            {
                e.Response = browser.Environment.CreateWebResourceResponse(null, 404, "Not Found", Headers);
                return;
            }
            string mime = Path.GetExtension(path).ToLowerInvariant() switch
            {
                ".html" => "text/html; charset=utf-8",
                ".css" => "text/css; charset=utf-8",
                ".js" => "text/javascript; charset=utf-8",
                ".woff2" => "font/woff2", ".woff" => "font/woff", ".ttf" => "font/ttf",
                ".png" => "image/png", ".jpg" or ".jpeg" => "image/jpeg",
                ".svg" => "image/svg+xml", ".ico" => "image/x-icon", ".webp" => "image/webp",
                _ => "application/octet-stream"
            };
            var stream = Open(key);
            e.Response = browser.Environment.CreateWebResourceResponse(stream, 200, "OK", $"Content-Type: {mime}\r\n" + Headers);
        };
    }
}
