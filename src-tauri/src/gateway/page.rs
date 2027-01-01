//! Where the page may go (m1-page-limits, THINK decision 1): the window shows the app and nothing
//! else. Navigation to another address, new windows and downloads are refused; links open in the
//! system browser through `open_url`. The log never holds the address.

use semola_core::logging;
use tauri::webview::NewWindowResponse;
use tauri::{Manager, Runtime, Url, WebviewWindowBuilder};

/// Whether `url` is a page of the app: its own scheme, or the development server when there is one.
/// Windows serves the app's scheme as `http://tauri.localhost`.
pub fn is_app_page(url: &Url, windows: bool, dev_server: Option<&Url>) -> bool {
    let (scheme, host) = if windows {
        ("http", "tauri.localhost")
    } else {
        ("tauri", "localhost")
    };
    let own = url.scheme() == scheme && url.host_str() == Some(host) && url.port().is_none();
    let dev = dev_server.is_some_and(|dev| {
        (url.scheme(), url.host_str(), url.port_or_known_default())
            == (dev.scheme(), dev.host_str(), dev.port_or_known_default())
    });
    (own || dev) && url.username().is_empty() && url.password().is_none()
}

fn refused(what: &str) {
    log::warn!(
        target: logging::EVENT_TARGET,
        "{}",
        logging::event("page.refused", &serde_json::json!({ "what": what }))
    );
}

/// What WebView2 is started with. It sends the request of a navigation before it asks whether to
/// refuse it, so a refused address would still be reached, with what it says: here no name and no
/// address leads anywhere, nor through a proxy. The app's own pages need no network. The first option
/// is the one wry gives when there are no others.
pub fn webview2_args(dev_server: bool) -> String {
    let only = if dev_server {
        " , EXCLUDE localhost"
    } else {
        ""
    };
    format!(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --no-proxy-server \
         --host-resolver-rules=\"MAP * ~NOTFOUND{only}\""
    )
}

/// The folder of WebView2's data, in the local data of the app. Two programs with other options
/// cannot share it, and the second would have no window: to be changed when the options change.
#[cfg(any(windows, test))]
pub fn webview2_folder(dev_server: bool) -> &'static str {
    if dev_server {
        "webview2-1-dev"
    } else {
        "webview2-1"
    }
}

/// Keeps the window of `builder` on the app.
pub fn keep_on_app<'a, R: Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    dev_server: Option<Url>,
) -> WebviewWindowBuilder<'a, R, M> {
    builder
        .additional_browser_args(&webview2_args(dev_server.is_some()))
        .on_navigation(move |url| {
            let allowed = is_app_page(url, cfg!(windows), dev_server.as_ref());
            if !allowed {
                refused("navigation");
            }
            allowed
        })
        .on_new_window(|_, _| {
            refused("window");
            NewWindowResponse::Deny
        })
        .on_download(|_, event| {
            if matches!(event, tauri::webview::DownloadEvent::Requested { .. }) {
                refused("download");
            }
            false
        })
}

/// Debug builds only, for `scripts/e2e/page_limits.py`: the address of its local server. The page then
/// tries what it must not be able to do (`page_probe.js`) and logs each result.
#[cfg(debug_assertions)]
pub const E2E_PAGE_LIMITS: &str = "SEMOLA_E2E_PAGE_LIMITS";

#[cfg(debug_assertions)]
pub fn try_the_doors<'a, R: Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    server: Option<String>,
) -> WebviewWindowBuilder<'a, R, M> {
    let port = server.as_deref().and_then(local_port);
    let Some(port) = port else {
        return builder;
    };
    let script = include_str!("page_probe.js").replace("__SERVER__", &local_server(port));
    // Windows says it again for the frame that is refused.
    let tried = std::sync::atomic::AtomicBool::new(false);
    builder.on_page_load(move |window, payload| {
        let finished = payload.event() == tauri::webview::PageLoadEvent::Finished;
        if finished && !tried.swap(true, std::sync::atomic::Ordering::SeqCst) {
            let _ = window.eval(&script);
        }
    })
}

#[cfg(debug_assertions)]
fn local_server(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

/// The port of a server of this computer; nothing else is put in the script.
#[cfg(debug_assertions)]
fn local_port(server: &str) -> Option<u16> {
    server.strip_prefix("http://127.0.0.1:")?.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use std::collections::BTreeMap;

    fn url(text: &str) -> Url {
        text.parse().unwrap()
    }

    #[test]
    fn only_the_pages_of_the_app_are_shown() {
        for (text, windows) in [
            ("tauri://localhost", false),
            ("tauri://localhost/index.html?a#b", false),
            ("http://tauri.localhost/", true),
        ] {
            assert!(is_app_page(&url(text), windows, None), "{text}");
            assert!(!is_app_page(&url(text), !windows, None), "{text}");
        }
        for text in [
            "https://example.com/",
            "http://localhost:1420/",
            "http://localhost/",
            "https://tauri.localhost/",
            "http://tauri.localhost:8080/",
            "http://tauri.localhost.example.com/",
            "http://tauri.localhost@example.com/",
            "http://user@tauri.localhost/",
            "tauri://example.com/",
            "tauri://localhost:1/",
            "file:///etc/hosts",
            "data:text/html,x",
            "blob:tauri://localhost/x",
            "javascript:void(0)",
            "about:blank",
        ] {
            assert!(!is_app_page(&url(text), true, None), "{text}");
            assert!(!is_app_page(&url(text), false, None), "{text}");
        }
    }

    #[test]
    fn the_development_server_is_a_page_of_the_app_only_when_there_is_one() {
        let dev = url("http://localhost:1420/");
        let shown = |text: &str| is_app_page(&url(text), false, Some(&dev));
        assert!(shown("http://localhost:1420/src/main.ts"));
        assert!(shown("tauri://localhost/"));
        for other in [
            "http://localhost:1421/",
            "https://localhost:1420/",
            "http://example.com:1420/",
            "http://user:secret@localhost:1420/",
        ] {
            assert!(!shown(other), "{other}");
        }
    }

    #[test]
    fn windows_has_no_network_but_the_development_server() {
        let (release, dev) = (webview2_args(false), webview2_args(true));
        assert!(release.ends_with("--host-resolver-rules=\"MAP * ~NOTFOUND\""));
        assert!(dev.ends_with("\"MAP * ~NOTFOUND , EXCLUDE localhost\""));
        // Options that differ need a folder each.
        assert_ne!(webview2_folder(false), webview2_folder(true));
    }

    #[test]
    fn the_probe_takes_only_a_server_of_this_computer() {
        assert_eq!(local_port("http://127.0.0.1:8123"), Some(8123));
        for other in [
            "",
            "http://127.0.0.1",
            "http://127.0.0.1:8123/",
            "http://127.0.0.1:1\";x",
            "http://example.com:80",
        ] {
            assert_eq!(local_port(other), None, "{other}");
        }
    }

    /// Every directive is written here: loosening one is a choice made in two places.
    #[test]
    fn the_content_policy_is_this_one() {
        let conf: Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        let security = &conf["app"]["security"];
        assert_eq!(security.as_object().unwrap().len(), 1, "{security}");
        let policy: BTreeMap<&str, &str> = security["csp"]
            .as_str()
            .unwrap()
            .split(';')
            .map(|directive| directive.trim().split_once(' ').unwrap())
            .collect();
        let expected = BTreeMap::from([
            ("default-src", "'self'"),
            ("script-src", "'self'"),
            // CodeMirror, xterm and the palettes write styles while the app runs.
            ("style-src", "'self' 'unsafe-inline'"),
            ("img-src", "'self' data:"),
            ("font-src", "'self' data:"),
            ("connect-src", "'self' ipc: http://ipc.localhost"),
            ("object-src", "'none'"),
            ("frame-src", "'none'"),
            ("worker-src", "'none'"),
            ("base-uri", "'none'"),
            ("form-action", "'none'"),
            ("frame-ancestors", "'none'"),
            ("require-trusted-types-for", "'script'"),
            ("trusted-types", "svelte-trusted-html"),
        ]);
        assert_eq!(policy, expected);
        for file in [
            include_str!("../../tauri.macos.conf.json"),
            include_str!("../../tauri.release.conf.json"),
        ] {
            let other: Value = serde_json::from_str(file).unwrap();
            assert_eq!(other["app"]["security"], json!(null));
        }
    }
}
