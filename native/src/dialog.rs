use crate::AppResult;
use std::path::{Path, PathBuf};
use webview2_com::CoTaskMemPWSTR;
use windows::{
    core::{w, HRESULT, HSTRING},
    Win32::{
        Foundation::HWND,
        System::Com::*,
        UI::Shell::{Common::COMDLG_FILTERSPEC, *},
    },
};

pub unsafe fn pick(hwnd: HWND, kind: &str, name: Option<&str>) -> AppResult<Option<PathBuf>> {
    let class = if name.is_some() {
        FileSaveDialog
    } else {
        FileOpenDialog
    };
    let dialog: IFileDialog = CoCreateInstance(&class, None, CLSCTX_INPROC_SERVER)?;
    let mut flags =
        dialog.GetOptions()? | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR | FOS_PATHMUSTEXIST;
    if kind == "folder" {
        flags |= FOS_PICKFOLDERS;
        dialog.SetTitle(w!("Abrir pasta"))?;
    } else {
        let (label, spec) = match kind {
            "html" => (w!("HTML"), w!("*.html")),
            "pdf" => (w!("PDF"), w!("*.pdf")),
            _ => (
                w!("Markdown e texto"),
                w!("*.md;*.markdown;*.txt;*.mdown;*.mkd"),
            ),
        };
        dialog.SetFileTypes(&[COMDLG_FILTERSPEC {
            pszName: label,
            pszSpec: spec,
        }])?;
        if let Some(suggestion) = name {
            flags |= FOS_OVERWRITEPROMPT;
            let mut path = PathBuf::from(Path::new(suggestion).file_name().unwrap_or_default());
            if kind != "md" || path.extension().is_none() {
                path.set_extension(kind);
            }
            dialog.SetFileName(&HSTRING::from(path.as_os_str()))?;
            dialog.SetDefaultExtension(&HSTRING::from(kind))?;
        } else {
            flags |= FOS_FILEMUSTEXIST;
        }
    }
    dialog.SetOptions(flags)?;
    match dialog.Show(Some(hwnd)) {
        Err(e) if e.code() == HRESULT(0x800704c7u32 as i32) => return Ok(None),
        other => other?,
    }
    let target = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
    let path = PathBuf::from(CoTaskMemPWSTR::from(target).to_string());
    if matches!(kind, "pdf" | "html")
        && !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case(kind))
    {
        return Err(format!("Use a extensão .{kind}.").into());
    }
    Ok(Some(path))
}
