use crate::AppResult;
use serde_json::Value;
use windows::{
    core::{w, BSTR, HSTRING, PCWSTR},
    Win32::{
        Foundation::HWND,
        System::Com::{
            CreateUri, Uri_CREATE_CANONICALIZE, Uri_CREATE_NO_DECODE_EXTRA_INFO,
            Uri_CREATE_NO_IE_SETTINGS, Uri_CREATE_NO_PRE_PROCESS_HTML_URI,
            Uri_PROPERTY_ABSOLUTE_URI,
        },
        UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    },
};

const INVALID: &str = "Use um endereço HTTP ou HTTPS válido e sem usuário ou senha.";

// The browser sends an absolute WHATWG URL (ASCII, punycode, percent-encoded path).
// Apply the same checks to the input and to the URI returned by Windows.
fn check(url: &str) -> bool {
    if url.len() > 8192
        || !url
            .bytes()
            .all(|b| b.is_ascii_graphic() && !matches!(b, b'"' | b'\\' | b'<' | b'>'))
    {
        return false;
    }
    for (i, _) in url.match_indices('%') {
        let Some(pair) = url.get(i + 1..i + 3) else {
            return false;
        };
        if !pair.bytes().all(|b| b.is_ascii_hexdigit())
            || u8::from_str_radix(pair, 16).map_or(true, |b| b.is_ascii_control())
        {
            return false;
        }
    }
    let Some((scheme, tail)) = url.split_once("://") else {
        return false;
    };
    if !scheme.eq_ignore_ascii_case("https") && !scheme.eq_ignore_ascii_case("http") {
        return false;
    }
    let authority = tail.split(['/', '?', '#']).next().unwrap_or_default();
    if authority.is_empty() || authority.contains(['@', '%']) {
        return false;
    }
    let (host, port) = if let Some(rest) = authority.strip_prefix('[') {
        let Some((literal, end)) = rest.split_once(']') else {
            return false;
        };
        if literal.parse::<std::net::Ipv6Addr>().is_err() {
            return false;
        }
        if end.is_empty() {
            return true;
        }
        let Some(port) = end.strip_prefix(':') else {
            return false;
        };
        (None, Some(port))
    } else {
        match authority.rsplit_once(':') {
            Some((name, port)) => (Some(name), Some(port)),
            None => (Some(authority), None),
        }
    };
    if port.is_some_and(|s| !s.bytes().all(|b| b.is_ascii_digit()) || s.parse::<u16>().is_err()) {
        return false;
    }
    if let Some(host) = host {
        let domain = host.strip_suffix('.').unwrap_or(host);
        if domain.is_empty() || domain.len() > 253 {
            return false;
        }
        if domain.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
            return domain.parse::<std::net::Ipv4Addr>().is_ok();
        }
        if !domain.split('.').all(|part| {
            !part.is_empty()
                && part.len() <= 63
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        }) {
            return false;
        }
    }
    true
}

fn canonical(url: &str) -> AppResult<String> {
    if !check(url) {
        return Err(INVALID.into());
    }
    unsafe {
        let uri = CreateUri(
            &HSTRING::from(url),
            Uri_CREATE_CANONICALIZE
                | Uri_CREATE_NO_DECODE_EXTRA_INFO
                | Uri_CREATE_NO_IE_SETTINGS
                | Uri_CREATE_NO_PRE_PROCESS_HTML_URI,
            None,
        )
        .map_err(|_| INVALID)?;
        let scheme = uri.GetSchemeName()?.to_string();
        if !matches!(scheme.as_str(), "https" | "http")
            || uri.GetHost()?.is_empty()
            || !uri.GetUserInfo()?.is_empty()
        {
            return Err(INVALID.into());
        }
        // GetAbsoluteUri returns Unicode for IDNs. Request the ASCII representation
        // so Windows and the browser use the same host spelling for validation.
        const URI_PUNYCODE_IDN_HOST: u32 = 2;
        let mut canonical = BSTR::default();
        uri.GetPropertyBSTR(
            Uri_PROPERTY_ABSOLUTE_URI,
            &mut canonical,
            URI_PUNYCODE_IDN_HOST,
        )?;
        let target = canonical.to_string();
        if !check(&target) {
            return Err(INVALID.into());
        }
        Ok(target)
    }
}

pub fn open(hwnd: HWND, url: &str, test: bool) -> AppResult<Value> {
    let target = canonical(url)?;
    if test {
        return Ok(Value::Null);
    }
    // Pass a single URI to the registered HTTP handler. No shell command or parameters.
    let result = unsafe {
        ShellExecuteW(
            Some(hwnd),
            w!("open"),
            &HSTRING::from(target),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if result.0 as isize <= 32 {
        return Err("O Windows não conseguiu abrir o navegador padrão.".into());
    }
    Ok(Value::Bool(true))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn canonical_http_links_are_never_opened_in_tests() {
        assert_eq!(
            canonical("HTTPS://ExAmple.org/a/../b?q=s%20t#top").unwrap(),
            "https://example.org/b?q=s%20t#top"
        );
        for url in [
            "https://example.org/",
            "http://localhost:8080/a@b?x=1&y=2",
            "https://[::1]:443/",
            "https://xn--exmple-cua.org/ma%C3%A7%C3%A3",
            "https://127.0.0.1/",
        ] {
            assert_eq!(open(HWND::default(), url, true).unwrap(), Value::Null);
        }
    }
    #[test]
    fn refuse_non_web_ambiguous_and_credential_links() {
        for url in [
            "",
            "file:///C:/x",
            "mailto:x@example.org",
            "javascript:alert(1)",
            "//example.org",
            "http:///host",
            "https://",
            "https://?query",
            "https://@example.org",
            "https://a:b@host/",
            "http://user@host/",
            "https://user%40host/",
            "https://host\\@alt/",
            "https://h%00ost/",
            "https://host/%0A",
            "https://host/%0d%0a",
            "https://host/%",
            "https://host:70000/",
            "http://[broken]/",
            "https://-bad.org/",
            "https://.org",
            "https://host/path\"arg",
            "https://host/ body",
            "https://host/\u{0}suffix",
            "https://host/\n",
        ] {
            assert!(canonical(url).is_err(), "{url:?}");
        }
    }
}
