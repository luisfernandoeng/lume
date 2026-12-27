// Keep the native non-client area, including snap layouts and system buttons.
use serde_json::Value;
use std::cell::Cell;
use windows::Win32::{Foundation::HWND, Graphics::Dwm::*};

#[derive(Clone, Copy, PartialEq, Eq)]
struct Palette {
    dark: bool,
    caption: u32,
    text: u32,
    border: u32,
}

thread_local! {
    static PALETTE: Cell<Option<Palette>> = const { Cell::new(None) };
    static APPLYING: Cell<bool> = const { Cell::new(false) };
}

// CSS #RRGGBB -> Win32 COLORREF (0x00BBGGRR). Unspecified channels use Windows defaults.
fn color(field: &Value) -> u32 {
    let Some(hex) = field.as_str().and_then(|s| s.strip_prefix('#')) else {
        return DWMWA_COLOR_DEFAULT;
    };
    if hex.len() != 6 || !hex.bytes().all(|c| c.is_ascii_hexdigit()) {
        return DWMWA_COLOR_DEFAULT;
    }
    u32::from_str_radix(hex, 16)
        .map(|v| v.swap_bytes() >> 8)
        .unwrap_or(DWMWA_COLOR_DEFAULT)
}

pub unsafe fn update(hwnd: HWND, status: &Value) {
    let next = Palette {
        dark: status["dark"] == true,
        caption: color(&status["caption"]),
        text: color(&status["captionText"]),
        border: color(&status["border"]),
    };
    if PALETTE.replace(Some(next)) != Some(next) {
        refresh(hwnd)
    }
}

pub unsafe fn refresh(hwnd: HWND) {
    let Some(p) = PALETTE.get() else { return };
    if APPLYING.replace(true) {
        return;
    }
    // Apply dark mode first as a fallback for systems with no per-color support.
    // Each attribute is independent; failure on older Windows is non-fatal.
    for (attribute, value) in [
        (DWMWA_USE_IMMERSIVE_DARK_MODE, u32::from(p.dark)),
        (DWMWA_CAPTION_COLOR, p.caption),
        (DWMWA_TEXT_COLOR, p.text),
        (DWMWA_BORDER_COLOR, p.border),
    ] {
        let _ = DwmSetWindowAttribute(
            hwnd,
            attribute,
            (&value as *const u32).cast(),
            size_of::<u32>() as u32,
        );
    }
    APPLYING.set(false);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use windows::{core::w, Win32::UI::WindowsAndMessaging::*};

    #[test]
    fn css_colors_have_win32_channel_order() {
        assert_eq!(color(&json!("#2d5A8b")), 0x008b5a2d);
        assert_eq!(color(&json!("#000000")), 0);
        assert_eq!(color(&json!("#ffffff")), 0x00ff_ffff);
        for field in [
            json!(null),
            json!(12),
            json!("#fff"),
            json!("123456"),
            json!("#+abcde"),
            json!("#ábcde"),
            json!("#ab345677"),
        ] {
            assert_eq!(color(&field), DWMWA_COLOR_DEFAULT);
        }
    }

    #[test]
    fn native_window_tracks_theme_changes_where_supported() {
        unsafe {
            // No WS_VISIBLE flag: this test does not display a window.
            let hwnd = CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                w!("STATIC"),
                w!("Lume"),
                WS_OVERLAPPEDWINDOW,
                0,
                0,
                480,
                280,
                None,
                None,
                None,
                None,
            )
            .unwrap();
            for (status, expected) in [
                (
                    json!({"dark":true,"caption":"#102538","captionText":"#f6f7f9","border":"#365b65"}),
                    [0x382510, 0xf9f7f6, 0x655b36],
                ),
                (
                    json!({"dark":false,"caption":"#fefffc","captionText":"#163723","border":"#b6c5bd"}),
                    [0xfcfffe, 0x233716, 0xbdc5b6],
                ),
            ] {
                update(hwnd, &status);
                for (attr, wanted) in [DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR, DWMWA_BORDER_COLOR]
                    .into_iter()
                    .zip(expected)
                {
                    let mut actual = 0u32;
                    if DwmGetWindowAttribute(hwnd, attr, (&mut actual as *mut u32).cast(), 4)
                        .is_ok()
                    {
                        assert_eq!(actual, wanted);
                    }
                }
            }
            DestroyWindow(hwnd).unwrap();
        }
    }
}
