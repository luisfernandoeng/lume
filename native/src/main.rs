#![windows_subsystem = "windows"]
mod dialog;
mod documents;
mod external;
mod frame;
mod history;
mod session;
mod shutdown;
mod web;
use documents::{Documents, Pending};
use serde_json::{json, Value};
use std::{
    cell::{Cell, RefCell},
    path::{Path, PathBuf},
    sync::mpsc,
};
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use windows::{
    core::{w, HSTRING},
    Win32::{
        Foundation::*,
        System::{Com::*, LibraryLoader::GetModuleHandleW},
        UI::{HiDpi::*, WindowsAndMessaging::*},
    },
};

type AppError = Box<dyn std::error::Error>;
type AppResult<T> = Result<T, AppError>;

/// A failure worth repeating, such as a file held for a moment by another program.
/// Plain text errors are definitive and pause autosave.
#[derive(Debug)]
struct Transient(String);
impl std::fmt::Display for Transient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for Transient {}
fn is_transient(e: &AppError) -> bool {
    e.is::<Transient>() || e.is::<std::io::Error>() || e.is::<windows::core::Error>()
}
/// Add context without losing whether the failure can be repeated.
fn context(prefix: &str, e: AppError) -> AppError {
    let text = format!("{prefix} {e}");
    if is_transient(&e) {
        Box::new(Transient(text))
    } else {
        text.into()
    }
}
thread_local! {
    static CONTROL:RefCell<Option<ICoreWebView2Controller>>=const{RefCell::new(None)};
    static CLOSING:Cell<bool>=const{Cell::new(false)};
}
unsafe fn resize(hwnd: HWND) {
    let mut area = RECT::default();
    if GetClientRect(hwnd, &mut area).is_ok() {
        CONTROL.with(|c| {
            if let Some(v) = c.borrow().as_ref() {
                let _ = v.SetBounds(area);
            }
        })
    }
}

unsafe extern "system" fn proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match msg {
        WM_ACTIVATE
        | WM_THEMECHANGED
        | WM_DWMCOMPOSITIONCHANGED
        | WM_DWMCOLORIZATIONCOLORCHANGED => {
            let result = DefWindowProcW(hwnd, msg, w, l);
            frame::refresh(hwnd);
            return result;
        }
        WM_CLOSE => {
            CLOSING.set(true);
            if CONTROL.with(|c| c.borrow().is_none()) {
                // WebView2 creation pumps the queue before the application loop runs.
                // No document has been handed to the renderer at this point.
                PostQuitMessage(0);
            }
            let _ = PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0));
        }
        WM_DESTROY => PostQuitMessage(0),
        WM_SIZE => resize(hwnd),
        WM_GETMINMAXINFO if l.0 != 0 => {
            (*(l.0 as *mut MINMAXINFO)).ptMinTrackSize = POINT { x: 620, y: 440 };
        }
        WM_SETFOCUS => CONTROL.with(|c| {
            if let Some(v) = c.borrow().as_ref() {
                let _ = v.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
            }
        }),
        WM_MOVE => CONTROL.with(|c| {
            if let Some(v) = c.borrow().as_ref() {
                let _ = v.NotifyParentWindowPositionChanged();
            }
        }),
        _ => return DefWindowProcW(hwnd, msg, w, l),
    }
    LRESULT(0)
}

unsafe fn window(hidden: bool) -> AppResult<HWND> {
    let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    let instance = HINSTANCE(GetModuleHandleW(None)?.0);
    let class = w!("LumeDocument");
    let icon = include_bytes!("../../assets/lume.ico");
    let offset = u32::from_le_bytes(icon[18..22].try_into()?) as usize;
    let size = u32::from_le_bytes(icon[14..18].try_into()?) as usize;
    let image = CreateIconFromResourceEx(
        &icon[offset..offset + size],
        true,
        0x30000,
        32,
        32,
        LR_DEFAULTCOLOR,
    )
    .unwrap_or_default();
    let wc = WNDCLASSW {
        lpfnWndProc: Some(proc),
        hInstance: instance,
        lpszClassName: class,
        hIcon: image,
        hCursor: LoadCursorW(None, IDC_ARROW)?,
        ..Default::default()
    };
    if RegisterClassW(&wc) == 0 {
        return Err(windows::core::Error::from_thread().into());
    }
    let scale = GetDpiForSystem() as i32;
    let sw = GetSystemMetrics(SM_CXSCREEN);
    let sh = GetSystemMetrics(SM_CYSCREEN);
    let width = (1180 * scale / 96).min(sw - 40);
    let height = (820 * scale / 96).min(sh - 95);
    let hwnd = CreateWindowExW(
        WINDOW_EX_STYLE::default(),
        class,
        w!("Lume"),
        WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
        (sw - width) / 2,
        (sh - height) / 3,
        width,
        height,
        None,
        None,
        Some(instance),
        None,
    )?;
    if hidden {
        SetTimer(Some(hwnd), 1, 30000, None);
    } else {
        let _ = ShowWindow(hwnd, SW_SHOW);
    }
    Ok(hwnd)
}

struct Editor {
    hwnd: HWND,
    env: ICoreWebView2Environment,
    view: ICoreWebView2,
    events: mpsc::Sender<web::Event>,
    printing: Option<(i64, Pending)>,
    shutdown: shutdown::Shutdown,
    docs: Documents,
    session: session::Session,
    ready: bool,
    loaded: bool,
    startup: Option<PathBuf>,
    integration: Option<PathBuf>,
    test: bool,
    exit: Option<i32>,
}
impl Editor {
    unsafe fn emit(&self, message: Value) -> AppResult<()> {
        Ok(self
            .view
            .PostWebMessageAsJson(&HSTRING::from(message.to_string()))?)
    }
    unsafe fn pick(&self, kind: &str, name: Option<&str>) -> AppResult<Option<PathBuf>> {
        if let Some(root) = &self.integration {
            return Ok(Some(if kind == "folder" {
                root.clone()
            } else {
                root.join(format!("Export.{kind}"))
            }));
        }
        if self.test {
            return Ok(None);
        }
        dialog::pick(self.hwnd, kind, name)
    }
    unsafe fn handle(&mut self, op: &str, q: &Value) -> AppResult<Value> {
        let get = |field: &str| q[field].as_str().ok_or("Parâmetro inválido.");
        let cursor = q["cursor"].as_u64().unwrap_or(0).min(documents::MAX as u64);
        match op {
            "ready" => {
                if self.ready {
                    return Err("Sessão já iniciada.".into());
                }
                self.ready = true;
                let mut initial = self
                    .session
                    .restore(&mut self.docs, self.startup.take().as_deref());
                initial["firstRun"] = Value::Bool(!self.test);
                return Ok(initial);
            }
            "checkpoint" => {
                self.session
                    .checkpoint(&self.docs, cursor, q["guide"] == true)?;
                return Ok(Value::Bool(true));
            }
            "draft" => {
                self.session.draft(&self.docs, get("text")?, cursor)?;
                return Ok(Value::Bool(true));
            }
            "loaded" => {
                self.loaded = true;
                if self.integration.is_some() {
                    self.view
                        .ExecuteScript(&HSTRING::from(include_str!("integration.js")), None)?;
                } else if self.test {
                    self.exit = Some(0)
                }
            }
            "tested" if self.integration.is_some() => {
                self.exit = Some(if q["ok"] == true { 0 } else { 2 });
            }
            "status" => {
                SetWindowTextW(self.hwnd, &HSTRING::from(get("title")?))?;
                frame::update(self.hwnd, q);
            }
            "notices" => return Ok(Value::String(web::notices()?)),
            "external" => return external::open(self.hwnd, get("url")?, self.test),
            "history" => return self.docs.history(),
            "revision" => return self.docs.revision(get("revisionId")?),
            "backupBeforeRestore" => return self.docs.backup_before_restore(),
            "new" => {
                self.session
                    .new_document(&mut self.docs, q["guide"] == true);
                return Ok(json!(true));
            }
            "open" => {
                if let Some(path) = self.pick("md", None)? {
                    let doc = self.docs.open(&path)?;
                    self.session.switched(&self.docs);
                    return Ok(doc);
                }
            }
            "folder" => {
                if let Some(path) = self.pick("folder", None)? {
                    return self.docs.list(&path);
                }
            }
            "refresh" => {
                return self
                    .docs
                    .list(&self.docs.root.clone().ok_or("Abra uma pasta.")?)
            }
            "openRelative" => {
                let doc = self.docs.open(&self.docs.listed(get("relative")?)?)?;
                self.session.switched(&self.docs);
                return Ok(doc);
            }
            "read" => return self.docs.read(get("relative")?),
            "image" => {
                return Ok(self
                    .docs
                    .image(q["relative"].as_str(), get("src")?)
                    .unwrap_or(Value::Null))
            }
            "createNote" => {
                let doc = self.docs.create(get("relative")?)?;
                self.session.switched(&self.docs);
                return Ok(doc);
            }
            "save" => {
                if q["automatic"] == true {
                    return self.docs.autosave(get("text")?);
                }
                let path = if self.docs.current.is_none() || q["saveAs"] == true {
                    self.pick("md", Some(get("name")?))?
                } else {
                    self.docs.current.clone()
                };
                if let Some(path) = path {
                    let relocated = self.docs.current.as_ref() != Some(&path);
                    let doc = self.docs.save(&path, get("text")?)?;
                    if relocated {
                        self.session.switched(&self.docs)
                    }
                    return Ok(doc);
                }
            }
            "pdf" | "exportHtml" => {
                let kind = if op == "pdf" { "pdf" } else { "html" };
                if let Some(dest) = self.pick(kind, Some(get("name")?))? {
                    if op == "pdf" {
                        if self.printing.is_some() {
                            return Err("Aguarde a exportação atual.".into());
                        }
                        let id = q["id"].as_i64().ok_or("Pedido de impressão inválido.")?;
                        let output = Pending::new(&dest)?;
                        web::print(
                            self.hwnd,
                            &self.view,
                            &self.env,
                            &output.temp,
                            self.events.clone(),
                        )?;
                        self.printing = Some((id, output));
                    } else {
                        Pending::new(&dest)?.write(get("html")?.as_bytes(), None)?
                    }
                    return Ok(json!(true));
                }
            }
            "closeCancelled" => {
                let _ = KillTimer(Some(self.hwnd), shutdown::CLOSE_TIMER);
                self.shutdown.cancel();
            }
            "close" => self.exit = Some(0),
            _ => return Err("Comando desconhecido.".into()),
        };
        Ok(Value::Null)
    }
    unsafe fn dispatch(&mut self, raw: &str) -> AppResult<()> {
        let q: Value = serde_json::from_str(raw)?;
        let op = q["op"].as_str().unwrap_or_default();
        let response = self.handle(op, &q);
        if let Some(root) = &self.integration {
            use std::io::Write;
            let mut file = std::fs::OpenOptions::new()
                .append(true)
                .create(true)
                .open(root.join("results.log"))?;
            writeln!(
                file,
                "{op} {:?} {}",
                response.as_ref().err().map(|err| err.to_string()),
                q["detail"]
            )?;
        }
        if let Some(id) = q["id"].as_i64() {
            if op == "pdf"
                && response.is_ok()
                && self.printing.as_ref().is_some_and(|(job, _)| *job == id)
            {
                return Ok(());
            }
            self.emit(match response {
                Ok(value) => json!({"id":id,"ok":true,"value":value}),
                Err(e) => {
                    json!({"id":id,"ok":false,"error":e.to_string(),"retry":is_transient(&e)})
                }
            })?
        }
        Ok(())
    }

    unsafe fn event(&mut self, event: web::Event) -> AppResult<()> {
        match event {
            web::Event::Message(raw) => self.dispatch(&raw)?,
            web::Event::Failed(reason) => self.shutdown.failed(reason),
            web::Event::Printed(ok) => {
                if let Some((id, output)) = self.printing.take() {
                    let result = if ok && output.temp.metadata().is_ok_and(|m| m.len() > 0) {
                        output.commit(None)
                    } else {
                        Err("Não foi possível gerar o PDF.".into())
                    };
                    self.emit(match result {
                        Ok(()) => json!({"id":id,"ok":true,"value":true}),
                        Err(e) => json!({"id":id,"ok":false,"error":e.to_string()}),
                    })?;
                }
            }
        }
        Ok(())
    }

    unsafe fn check_close(&mut self) {
        if CLOSING.replace(false) {
            match self.shutdown.request(self.loaded) {
                shutdown::Action::Exit => self.exit = Some(0),
                shutdown::Action::Ignore => {}
                shutdown::Action::Notify => {
                    let timer = SetTimer(
                        Some(self.hwnd),
                        shutdown::CLOSE_TIMER,
                        shutdown::TIMEOUT_MS,
                        None,
                    );
                    if self.emit(json!({"event":"closing"})).is_err() {
                        self.shutdown.failed(shutdown::Failure::Exited)
                    } else if timer == 0 {
                        self.shutdown.failed(shutdown::Failure::Unresponsive)
                    }
                }
            }
        }
        if let Some(reason) = self.shutdown.take_warning() {
            let _ = KillTimer(Some(self.hwnd), shutdown::CLOSE_TIMER);
            if self.test {
                self.exit = Some(3)
            } else if shutdown::confirm_force(self.hwnd, reason) {
                // Only terminate this host after explicit confirmation. A stalled WebView
                // must not make a synchronous COM shutdown another blocking operation.
                self.printing.take();
                std::process::exit(0);
            }
            CLOSING.set(false);
        }
    }
}

unsafe fn run(test: bool, integrating: bool) -> AppResult<i32> {
    let hwnd = window(test)?;
    let integration = if integrating {
        let root = std::env::current_exe()?.with_file_name(format!("test-{}", std::process::id()));
        std::fs::create_dir(&root)?;
        std::fs::write(root.join("Prova.md"),"# Prova\n\nEsta palvra está errrada.\n\n$A = \\pi r^2$\n\n$$\nx=\\frac{1}{2}\n$$\n\n| Nome | Valor |\n| --- | --- |\n| Área | $r^2$ |\n")?;
        Some(root)
    } else {
        None
    };
    let startup = match &integration {
        Some(root) => Some(root.join("Prova.md")),
        None => std::env::args_os()
            .skip(1)
            .find(|p| !p.to_string_lossy().starts_with("--"))
            .map(PathBuf::from),
    };
    let data = if test {
        std::env::temp_dir().join("Lume-Test-WebView")
    } else {
        Path::new(&std::env::var_os("LOCALAPPDATA").ok_or("Pasta de dados não encontrada.")?)
            .join("Lume")
            .join("WebView2")
    };
    let (tx, rx) = mpsc::channel();
    let storage = if let Some(root) = &integration {
        root.join("Sessions")
    } else if test {
        std::env::temp_dir().join(format!("Lume-Test-Session-{}", std::process::id()))
    } else {
        data.with_file_name("Sessions")
    };
    let (env, ctrl) = match web::start(hwnd, &data, tx.clone()) {
        Err(_) if CLOSING.get() => return Ok(0),
        result => result?,
    };
    let view = ctrl.CoreWebView2()?;
    CONTROL.with(|c| c.replace(Some(ctrl.clone())));
    resize(hwnd);
    let mut editor = Editor {
        hwnd,
        env,
        view,
        events: tx,
        printing: None,
        shutdown: shutdown::Shutdown::default(),
        docs: Documents::new(if integration.is_some() || !test {
            storage.with_file_name("History")
        } else {
            storage.join("History")
        }),
        session: session::Session::new(storage),
        loaded: false,
        ready: false,
        startup,
        integration,
        test,
        exit: None,
    };
    let mut msg = MSG::default();
    // Deliver WebView messages on the STA after its callback returns, outside any native dialog.
    while editor.exit.is_none() && GetMessageW(&mut msg, None, 0, 0).0 > 0 {
        if msg.hwnd == hwnd && msg.message == WM_TIMER {
            if test && msg.wParam.0 == 1 {
                editor.exit = Some(1);
                break;
            }
            if msg.wParam.0 == shutdown::CLOSE_TIMER {
                editor.shutdown.failed(shutdown::Failure::Unresponsive);
            }
        }
        let _ = TranslateMessage(&msg);
        DispatchMessageW(&msg);
        while let Ok(event) = rx.try_recv() {
            if editor.event(event).is_err() {
                editor.shutdown.failed(shutdown::Failure::Exited);
            }
            if editor.exit.is_some() {
                break;
            }
        }
        if editor.exit.is_none() {
            editor.check_close()
        }
    }
    CONTROL.with(|c| c.replace(None));
    let _ = ctrl.Close();
    let _ = DestroyWindow(hwnd);
    Ok(editor.exit.unwrap_or(1))
}
fn main() {
    let integration = std::env::args().any(|s| s == "--integration-test");
    let test = integration || std::env::args().any(|s| s == "--self-test");
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let result = run(test, integration);
        CoUninitialize();
        let status = result.unwrap_or_else(|e| {
            if !test {
                MessageBoxW(
                    None,
                    &HSTRING::from(format!(
                        "Falha ao iniciar o editor. Verifique o WebView2.\n\n{e}"
                    )),
                    w!("Lume"),
                    MB_ICONERROR,
                );
            } else if integration {
                eprintln!("{e}")
            }
            1
        });
        std::process::exit(status);
    }
}
