using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Lume;

internal static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        var testing = args.Contains("--self-test");
        if (testing) Environment.ExitCode = 1;
        using var form = new MainWindow(testing, args.FirstOrDefault(s => !s.StartsWith("--")));
        Application.Run(form);
        return Environment.ExitCode;
    }
}

internal sealed class MainWindow : Form
{
    const string Filter = "Markdown e texto|" + Documents.Extensions + "|Markdown (*.md)|*.md|Texto (*.txt)|*.txt";
    private readonly WebView2 view = new() { Dock = DockStyle.Fill };
    private readonly Documents documents;
    private readonly string profile;
    private readonly System.Windows.Forms.Timer timeout = new() { Interval = 20_000 };
    private readonly System.Windows.Forms.Timer closeTimeout = new() { Interval = 15_000 };
    private readonly bool testing;
    private string? startupPath;
    private bool loaded, dirty, canClose, busy, pendingClose;
    private bool warningOpen, rendererLost;
    private readonly Dictionary<int, int> titleColors = new();

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr ShellExecute(IntPtr hwnd, string verb, string file, string? parameters, string? directory, int show);

    private void SetTitleColor(int attribute, int value)
    {
        if (titleColors.TryGetValue(attribute, out var old) && old == value) return;
        titleColors[attribute] = value;
        DwmSetWindowAttribute(Handle, attribute, ref value, sizeof(int));
    }

    internal MainWindow(bool testing, string? startupPath)
    {
        this.testing = testing;
        this.startupPath = startupPath;
        profile = testing
            ? Path.Combine(AppContext.BaseDirectory, "test-profile-" + Guid.NewGuid().ToString("N"))
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Lume");
        documents = new Documents(Path.Combine(profile, "session-dotnet.json"), independentWindow: true);
        Disposed += (_, _) => { documents.Dispose(); closeTimeout.Dispose(); };
        closeTimeout.Tick += (_, _) => ConfirmExit();
        Text = "Lume";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96, 96);
        MinimumSize = new Size(640, 450);
        ClientSize = new Size(1180, 790);
        StartPosition = FormStartPosition.CenterScreen;
        var area = Screen.PrimaryScreen!.WorkingArea;
        Size = new Size(Math.Min(Width, area.Width), Math.Min(Height, area.Height));
        Controls.Add(view);
        if (testing)
        {
            ShowInTaskbar = false;
            Opacity = 0;
            timeout.Tick += (_, _) => Finish();
            timeout.Start();
        }
        Shown += Initialize;
    }

    private async void Initialize(object? sender, EventArgs args)
    {
        try
        {
            var folder = Path.Combine(profile, "WebView2");
            var env = await CoreWebView2Environment.CreateAsync(userDataFolder: folder);
            if (IsDisposed) return;
            await view.EnsureCoreWebView2Async(env);
            if (IsDisposed) return;
            view.AllowExternalDrop = false;
            var browser = view.CoreWebView2;
            WebAssets.Configure(browser);
            browser.ProcessFailed += (_, e) =>
            {
                if (IsDisposed || canClose) return;
                if (e.ProcessFailedKind is CoreWebView2ProcessFailedKind.BrowserProcessExited or
                    CoreWebView2ProcessFailedKind.RenderProcessExited) rendererLost = true;
                else if (e.ProcessFailedKind != CoreWebView2ProcessFailedKind.RenderProcessUnresponsive) return;
                BeginInvoke(ConfirmExit);
            };
            browser.WebMessageReceived += (_, e) =>
            {
                if (e.Source != WebAssets.Home || IsDisposed) return;
                var message = e.WebMessageAsJson;
                // Native dialogs run outside WebView2 callbacks to avoid reentrancy.
                BeginInvoke(() => Receive(message));
            };
            browser.Navigate(WebAssets.Home);
            view.Focus();
        }
        catch (Exception error)
        {
            if (IsDisposed) return;
            if (!testing)
                MessageBox.Show(this, "O Lume não conseguiu iniciar a interface. Verifique a instalação do Microsoft Edge WebView2.\n\n" +
                    error.Message, "Lume", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Finish();
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!canClose && (loaded || dirty || busy || rendererLost))
        {
            e.Cancel = true;
            if (!closeTimeout.Enabled && !warningOpen)
            {
                closeTimeout.Start();
                if (rendererLost) BeginInvoke(ConfirmExit);
                else if (busy) pendingClose = true;
                else Send(new { @event = "closing" });
            }
        }
        base.OnFormClosing(e);
    }

    private void ConfirmExit()
    {
        if (canClose || IsDisposed || warningOpen) return;
        closeTimeout.Stop();
        if (testing) { Finish(); return; }
        warningOpen = true;
        try
        {
            var wait = new TaskDialogButton("Aguardar");
            var exit = new TaskDialogButton("Fechar");
            var answer = TaskDialog.ShowDialog(this, new TaskDialogPage
            {
                Caption = "Lume",
                Heading = "O editor não está respondendo",
                Text = "Fechar agora pode descartar alterações ainda não salvas. Você pode aguardar e tentar de novo.",
                Icon = TaskDialogIcon.Warning, Buttons = { wait, exit }, DefaultButton = wait,
                AllowCancel = true
            });
            if (answer == exit && !IsDisposed) Finish();
        }
        finally { warningOpen = false; }
    }

    private void Finish()
    {
        closeTimeout.Stop();
        timeout.Dispose();
        canClose = true;
        Close();
    }

    private void Send(object payload)
    {
        if (IsDisposed || view.IsDisposed || rendererLost) return;
        try { view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(payload)); }
        catch (Exception error) when (error is InvalidOperationException or COMException)
        {
            rendererLost = true;
            if (!IsDisposed && !canClose) BeginInvoke(ConfirmExit);
        }
    }

    private async void Receive(string message)
    {
        if (IsDisposed) return;
        long? id = null;
        try
        {
            using var json = JsonDocument.Parse(message);
            var request = json.RootElement;
            if (request.TryGetProperty("id", out var token) && token.TryGetInt64(out var number)) id = number;
            var op = request.GetProperty("op").GetString();
            object? value = null;
            switch (op)
            {
                case "loaded":
                    loaded = true;
                    if (testing)
                    {
                        Environment.ExitCode = 0;
                        Finish();
                        return;
                    }
                    break;
                case "status":
                    dirty = request.GetProperty("dirty").GetBoolean();
                    Text = request.GetProperty("title").GetString() ?? "Lume";
                    int Color(string key) => Integration.ColorRef(request.TryGetProperty(key, out var v) ? v.GetString() : null);
                    SetTitleColor(20, request.GetProperty("dark").GetBoolean() ? 1 : 0);
                    SetTitleColor(34, Color("border"));
                    SetTitleColor(35, Color("caption"));
                    SetTitleColor(36, Color("captionText"));
                    break;
                case "closeCancelled":
                    pendingClose = false;
                    closeTimeout.Stop();
                    break;
                case "image":
                    string? path = request.TryGetProperty("relative", out var note) && note.GetString() is string relative
                        ? documents.Listed(relative) : documents.Current;
                    string src = request.GetProperty("src").GetString()!;
                    string? root = documents.Root;
                    value = await Task.Run(() => Documents.Image(path, src, root));
                    break;
                case "read":
                    // Background indexing must not block editing or another index request.
                    var key = request.GetProperty("relative").GetString()!;
                    value = await Task.Run(() => documents.Read(key));
                    break;
                case "close" when !busy:
                    if (id != null) Send(new { id, ok = true, value = true });
                    Finish();
                    return;
                default:
                    if (busy) throw new InvalidOperationException("Aguarde a conclusão da operação atual.");
                    busy = true;
                    try
                    {
                        value = await Execute(op, request);
                        if (value != null && (op is "open" or "openRelative" or "createNote" ||
                            op == "new" && !(request.TryGetProperty("guide", out var guide) && guide.ValueKind == JsonValueKind.True)))
                            documents.Switched();
                    }
                    finally { busy = false; }
                    break;
            }
            if (id != null) Send(new { id, ok = true, value });
        }
        catch (Exception error)
        {
            if (id != null) Send(new { id, ok = false, error = error.Message });
        }
        finally
        {
            if (pendingClose && !busy && !canClose && !IsDisposed)
            {
                pendingClose = false;
                Send(new { @event = "closing" });
            }
        }
    }

    private async Task<object?> Execute(string? op, JsonElement request)
    {
        string Field(string key) => request.GetProperty(key).GetString()!;
        bool Flag(string key) => request.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.True;
        int Cursor() => request.TryGetProperty("cursor", out var value) && value.TryGetInt32(out var pos) ? pos : 0;
        switch (op)
        {
            case "notices":
                return WebAssets.Notices();
            case "ready":
                var path = startupPath;
                startupPath = null;
                return await Task.Run(() => documents.Ready(path, !testing));
            case "external":
                var address = Integration.BrowserAddress(Field("url"));
                if (testing) return false;
                // The OS receives one validated URL and no command-line arguments.
                if (ShellExecute(Handle, "open", address, null, null, 1).ToInt64() <= 32)
                    throw new IOException("O Windows não conseguiu abrir o navegador.");
                return true;
            case "history":
                return documents.History();
            case "revision":
                return documents.Revision(Field("revisionId"));
            case "backupBeforeRestore":
                return documents.BackupBeforeRestore();
            case "checkpoint":
                return documents.Checkpoint(Cursor(), Flag("guide"));
            case "draft":
                return documents.SaveDraft(Field("text"), Cursor());
            case "new":
                documents.New();
                return true;
            case "open":
                using (var dialog = new OpenFileDialog { Title = "Abrir documento", Filter = Filter, RestoreDirectory = true })
                {
                    return dialog.ShowDialog(this) == DialogResult.OK ? documents.Open(dialog.FileName) : null;
                }
            case "folder":
                using (var dialog = new FolderBrowserDialog { Description = "Abrir pasta", UseDescriptionForTitle = true })
                {
                    if (dialog.ShowDialog(this) != DialogResult.OK) return null;
                    var root = dialog.SelectedPath;
                    return await Task.Run(() => documents.Folder(root));
                }
            case "openRelative":
                return documents.OpenRelative(Field("relative"));
            case "refresh":
                return await Task.Run(documents.Refresh);
            case "createNote":
                return documents.CreateNote(Field("relative"));
            case "save":
                if (Flag("automatic")) return documents.AutoSave(Field("text"));
                var file = documents.Current;
                if (file == null || Flag("saveAs"))
                    file = Destination(Field("name"), "md", Filter);
                return file == null ? null : documents.Save(file, Field("text"));
            case "exportHtml":
                var html = Destination(Field("name"), "html", "HTML (*.html)|*.html");
                if (html == null) return null;
                Documents.AtomicWrite(html, temp => File.WriteAllText(temp, Field("html"), new UTF8Encoding(false)));
                return true;
            case "pdf":
                var pdf = Destination(Field("name"), "pdf", "PDF (*.pdf)|*.pdf");
                if (pdf == null) return null;
                var browser = view.CoreWebView2;
                var settings = browser.Environment.CreatePrintSettings();
                settings.ShouldPrintBackgrounds = true;
                settings.ShouldPrintHeaderAndFooter = false;
                settings.PageWidth = 210 / 25.4;
                settings.PageHeight = 297 / 25.4;
                using (var stream = await browser.PrintToPdfStreamAsync(settings))
                {
                    if (stream == null) throw new IOException("O WebView2 não conseguiu gerar o PDF.");
                    Documents.AtomicWrite(pdf, temp =>
                    {
                        using var output = File.Create(temp);
                        stream.CopyTo(output);
                        if (output.Length == 0) throw new IOException("O PDF gerado está vazio.");
                    });
                }
                return true;
            default:
                throw new InvalidOperationException("Comando desconhecido.");
        }
    }

    private string? Destination(string name, string extension, string filter)
    {
        var clean = string.Concat(Path.GetFileName(name).Split(Path.GetInvalidFileNameChars())).Trim();
        if (clean.Length == 0) clean = "Sem título";
        if (extension != "md" || !Path.HasExtension(clean)) clean = Path.ChangeExtension(clean, extension);
        using var dialog = new SaveFileDialog
        {
            Title = extension == "md" ? "Salvar como" : $"Exportar {extension.ToUpperInvariant()}",
            Filter = filter,
            FileName = clean,
            DefaultExt = extension,
            InitialDirectory = Path.GetDirectoryName(documents.Current),
            RestoreDirectory = true,
            OverwritePrompt = true
        };
        if (dialog.ShowDialog(this) != DialogResult.OK) return null;
        if (extension != "md" && !Path.GetExtension(dialog.FileName).Equals("." + extension, StringComparison.OrdinalIgnoreCase))
            throw new IOException($"Use a extensão .{extension} para exportar.");
        return dialog.FileName;
    }
}
