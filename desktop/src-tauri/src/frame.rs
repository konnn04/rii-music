//! The window's frame. On Windows the page draws the title bar itself, so the
//! system one is off, but only while the page says it does: it asks for
//! `frame_state` when it loads. A page that doesn't (an older server's web app,
//! an error page) gets the system frame back, so the window can always be
//! moved and closed.

use serde::Serialize;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewWindow};

const CUSTOM: bool = cfg!(windows);

/// Page loads so far, and the last one whose page draws the frame.
static LOADS: AtomicU64 = AtomicU64::new(0);
static CLAIMED: AtomicU64 = AtomicU64::new(0);

#[derive(Serialize)]
pub struct FrameState {
    custom: bool,
    maximized: bool,
}

pub fn init(app: &AppHandle) {
    if CUSTOM {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.set_decorations(false);
        }
    }
}

/// A page finished loading in the main window: give it a moment to claim the frame.
pub fn page_loaded(app: &AppHandle) {
    if !CUSTOM {
        return;
    }
    let load = LOADS.load(Ordering::SeqCst);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(4)).await;
        if LOADS.load(Ordering::SeqCst) != load || CLAIMED.load(Ordering::SeqCst) == load {
            return;
        }
        if let Some(w) = app.get_webview_window("main") {
            dlog!("frame: page draws no title bar, using the system one");
            let _ = w.set_decorations(true);
        }
    });
}

pub fn page_started() {
    LOADS.fetch_add(1, Ordering::SeqCst);
}

#[tauri::command]
pub async fn frame_state(window: WebviewWindow) -> FrameState {
    let custom = CUSTOM && window.label() == "main";
    if custom {
        CLAIMED.store(LOADS.load(Ordering::SeqCst), Ordering::SeqCst);
        if window.is_decorated().unwrap_or(false) {
            let _ = window.set_decorations(false);
        }
    }
    FrameState {
        custom,
        maximized: window.is_maximized().unwrap_or(false),
    }
}

#[tauri::command]
pub async fn frame_cmd(window: WebviewWindow, cmd: String) {
    if window.label() != "main" {
        return;
    }
    let _ = match cmd.as_str() {
        "minimize" => window.minimize(),
        "maximize" if window.is_maximized().unwrap_or(false) => window.unmaximize(),
        "maximize" => window.maximize(),
        // Same as the system's button: hides to the tray when that is on.
        "close" => window.close(),
        "drag" => window.start_dragging(),
        _ => Ok(()),
    };
}
