use crate::{shutdown::Failure, AppResult};
use std::{cell::Cell, io::Read, path::Path, sync::mpsc};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::{
    core::{w, Interface, HSTRING, PCWSTR, PWSTR},
    Win32::{
        Foundation::{HWND, LPARAM, WPARAM},
        UI::{
            Shell::SHCreateMemStream,
            WindowsAndMessaging::{PostMessageW, WM_NULL},
        },
    },
};

pub enum Event {
    Message(String),
    Failed(Failure),
    Printed(bool),
}
unsafe fn deliver(hwnd: HWND, tx: &mpsc::Sender<Event>, event: Event) {
    if tx.send(event).is_ok() {
        let _ = PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0));
    }
}

fn observed_failure(kind: COREWEBVIEW2_PROCESS_FAILED_KIND) -> Option<Failure> {
    match kind {
        COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED
        | COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED => Some(Failure::Exited),
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE => Some(Failure::Unresponsive),
        // WebView2 can restart auxiliary GPU and network processes on its own.
        _ => None,
    }
}
const HOME: &str = "https://lume.local/";
const POLICY:&str="Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'\r\n";

fn inflate(bytes: &[u8]) -> std::io::Result<Vec<u8>> {
    let mut out = Vec::new();
    brotli_decompressor::Decompressor::new(bytes, 16384).read_to_end(&mut out)?;
    Ok(out)
}
pub fn notices() -> AppResult<String> {
    let file = include_bytes!("../../packed/TERCEIROS.txt.br");
    let mut text = String::from_utf8(inflate(file)?)?;
    text.push_str(include_str!("../THIRD-PARTY.txt"));
    Ok(text)
}
fn resource(url: &str) -> Option<(&'static str, Vec<u8>)> {
    let (mime, bytes): (&str, &[u8]) = match url.strip_prefix(HOME)? {
        "" => ("text/html", include_bytes!("../../packed/index.html.br")),
        "app.js" => ("text/javascript", include_bytes!("../../packed/app.js.br")),
        "index-worker.js" => (
            "text/javascript",
            include_bytes!("../../packed/index-worker.js.br"),
        ),
        "spell-worker.js" => (
            "text/javascript",
            include_bytes!("../../packed/spell-worker.js.br"),
        ),
        "app.css" => ("text/css", include_bytes!("../../packed/app.css.br")),
        "lume.svg" => ("image/svg+xml", include_bytes!("../../packed/lume.svg.br")),
        _ => return None,
    };
    Some((mime, inflate(bytes).ok()?))
}
pub unsafe fn start(
    hwnd: HWND,
    data: &Path,
    tx: mpsc::Sender<Event>,
) -> AppResult<(ICoreWebView2Environment, ICoreWebView2Controller)> {
    let (send, receive) = mpsc::channel();
    let folder = HSTRING::from(data.as_os_str());
    CreateCoreWebView2EnvironmentCompletedHandler::wait_for_async_operation(
        Box::new(move |cb| {
            Ok(CreateCoreWebView2EnvironmentWithOptions(
                PCWSTR::null(),
                &folder,
                None,
                &cb,
            )?)
        }),
        Box::new(move |result, env| {
            result?;
            let _ = send.send(env);
            Ok(())
        }),
    )?;
    let env = receive.recv()?.ok_or("WebView2 não está instalado.")?;
    let parent = env.clone();
    let (send, receive) = mpsc::channel();
    CreateCoreWebView2ControllerCompletedHandler::wait_for_async_operation(
        Box::new(move |cb| Ok(parent.CreateCoreWebView2Controller(hwnd, &cb)?)),
        Box::new(move |result, controller| {
            result?;
            let _ = send.send(controller);
            Ok(())
        }),
    )?;
    let ctrl = receive.recv()?.ok_or("O WebView2 não pôde iniciar.")?;
    ctrl.cast::<ICoreWebView2Controller4>()?
        .SetAllowExternalDrop(false)?;
    let view = ctrl.CoreWebView2()?;
    let pref = view.Settings()?.cast::<ICoreWebView2Settings4>()?;
    pref.SetAreHostObjectsAllowed(false)?;
    pref.SetAreDefaultContextMenusEnabled(false)?;
    pref.SetAreBrowserAcceleratorKeysEnabled(false)?;
    pref.SetAreDevToolsEnabled(false)?;
    pref.SetIsGeneralAutofillEnabled(false)?;
    pref.SetIsPasswordAutosaveEnabled(false)?;
    pref.SetIsBuiltInErrorPageEnabled(false)?;
    let mut token = 0;
    let failures = tx.clone();
    view.add_ProcessFailed(
        &ProcessFailedEventHandler::create(Box::new(move |_, args| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED;
            if let Some(e) = args {
                let _ = e.ProcessFailedKind(&mut kind);
            }
            if let Some(reason) = observed_failure(kind) {
                deliver(hwnd, &failures, Event::Failed(reason))
            }
            Ok(())
        })),
        &mut token,
    )?;
    let navigated = Cell::new(false);
    view.add_NavigationStarting(
        &NavigationStartingEventHandler::create(Box::new(move |_, args| {
            if let Some(e) = args {
                let mut uri = PWSTR::null();
                e.Uri(&mut uri)?;
                if CoTaskMemPWSTR::from(uri).to_string() != HOME || navigated.replace(true) {
                    e.SetCancel(true)?
                }
            }
            Ok(())
        })),
        &mut token,
    )?;
    view.add_NewWindowRequested(
        &NewWindowRequestedEventHandler::create(Box::new(|_, args| {
            if let Some(e) = args {
                e.SetHandled(true)?
            }
            Ok(())
        })),
        &mut token,
    )?;
    view.add_PermissionRequested(
        &PermissionRequestedEventHandler::create(Box::new(|_, args| {
            if let Some(e) = args {
                e.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?
            }
            Ok(())
        })),
        &mut token,
    )?;
    view.cast::<ICoreWebView2_4>()?.add_DownloadStarting(
        &DownloadStartingEventHandler::create(Box::new(|_, args| {
            if let Some(e) = args {
                e.SetCancel(true)?
            }
            Ok(())
        })),
        &mut token,
    )?;
    view.cast::<ICoreWebView2_22>()?
        .AddWebResourceRequestedFilterWithRequestSourceKinds(
            w!("*"),
            COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
            COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
        )?;
    let source = env.clone();
    view.add_WebResourceRequested(
        &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
            if let Some(e) = args {
                let mut uri = PWSTR::null();
                e.Request()?.Uri(&mut uri)?;
                let url = CoTaskMemPWSTR::from(uri).to_string();
                let response = if let Some((mime, bytes)) = resource(&url) {
                    let stream = SHCreateMemStream(Some(&bytes));
                    let headers =
                        HSTRING::from(format!("Content-Type: {mime}; charset=utf-8\r\n{POLICY}"));
                    source.CreateWebResourceResponse(stream.as_ref(), 200, w!("OK"), &headers)?
                } else {
                    source.CreateWebResourceResponse(
                        None,
                        404,
                        w!("Not Found"),
                        &HSTRING::from(POLICY),
                    )?
                };
                e.SetResponse(&response)?;
            }
            Ok(())
        })),
        &mut token,
    )?;
    view.add_WebMessageReceived(
        &WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            if let Some(e) = args {
                let mut origin = PWSTR::null();
                e.Source(&mut origin)?;
                if CoTaskMemPWSTR::from(origin).to_string() == HOME {
                    let mut raw = PWSTR::null();
                    e.WebMessageAsJson(&mut raw)?;
                    deliver(
                        hwnd,
                        &tx,
                        Event::Message(CoTaskMemPWSTR::from(raw).to_string()),
                    );
                }
            }
            Ok(())
        })),
        &mut token,
    )?;
    ctrl.SetIsVisible(true)?;
    view.Navigate(&HSTRING::from(HOME))?;
    Ok((env, ctrl))
}

pub unsafe fn print(
    hwnd: HWND,
    view: &ICoreWebView2,
    env: &ICoreWebView2Environment,
    temp: &Path,
    tx: mpsc::Sender<Event>,
) -> AppResult<()> {
    let temp = HSTRING::from(temp.as_os_str());
    let settings = env
        .cast::<ICoreWebView2Environment6>()?
        .CreatePrintSettings()?;
    settings.SetShouldPrintBackgrounds(true)?;
    settings.SetShouldPrintHeaderAndFooter(false)?;
    settings.SetPageWidth(210. / 25.4)?;
    settings.SetPageHeight(297. / 25.4)?;
    let pdf = view.cast::<ICoreWebView2_7>()?;
    // Never wait inside a nested message loop. The main loop must be able to
    // handle WM_CLOSE even when a renderer stops during print preparation.
    pdf.PrintToPdf(
        &temp,
        &settings,
        &PrintToPdfCompletedHandler::create(Box::new(move |status, ok| {
            deliver(hwnd, &tx, Event::Printed(status.is_ok() && ok));
            Ok(())
        })),
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn distinguish_renderer_failure_from_auxiliary_restarts() {
        assert_eq!(
            observed_failure(COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED),
            Some(Failure::Exited)
        );
        assert_eq!(
            observed_failure(COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED),
            Some(Failure::Exited)
        );
        assert_eq!(
            observed_failure(COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE),
            Some(Failure::Unresponsive)
        );
        assert_eq!(
            observed_failure(COREWEBVIEW2_PROCESS_FAILED_KIND_GPU_PROCESS_EXITED),
            None
        );
    }
}
