//! The current song on the Windows taskbar. Windows 11 has no API for adding
//! to the taskbar, so this is a small window of ours kept right above it: it
//! follows the taskbar's place and size, never takes the focus, and hides for
//! full-screen apps, an auto-hidden taskbar, or when nothing plays.

use crate::AppState;
use std::ffi::c_void;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};
use windows::core::w;
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::WindowsAndMessaging::{
    FindWindowExW, FindWindowW, GetClassNameW, GetForegroundWindow, GetWindowLongPtrW, GetWindowRect, IsWindow, SetWindowLongPtrW, SetWindowPos,
    ShowWindow, GWL_EXSTYLE, HWND_TOPMOST, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE, WS_EX_NOACTIVATE,
    WS_EX_TOOLWINDOW,
};

const LABEL: &str = "taskbar";
const WIDTH: f64 = 232.0;
/// With the lyrics; less on a narrow taskbar.
const WIDTH_LYRICS: f64 = 380.0;

/// Bumped to end the loop that follows the taskbar.
static RUN: AtomicU64 = AtomicU64::new(0);

pub fn place(app: &AppHandle) -> String {
    app.state::<AppState>()
        .config
        .lock()
        .map(|c| c.taskbar_player.clone())
        .unwrap_or_default()
}

/// Open, move to the current server, or close, as the setting says.
/// Not on the main thread: building a window there from a command deadlocks.
pub fn sync(app: &AppHandle) {
    let port = app.state::<AppState>().sidecar.current_port();
    let on = matches!(place(app).as_str(), "left" | "right");
    let (Some(port), true) = (port, on) else {
        close(app);
        return;
    };
    let Ok(url) = Url::parse(&format!("http://127.0.0.1:{port}/mini?bar=1")) else {
        return;
    };
    if let Some(win) = app.get_webview_window(LABEL) {
        if win.url().map(|u| u.port() != url.port()).unwrap_or(true) {
            let _ = win.navigate(url);
        }
        return;
    }
    let win = match WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(url))
        .title("RiiMusic taskbar")
        .inner_size(WIDTH, 40.0)
        .decorations(false)
        .shadow(false)
        .transparent(true)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .focused(false)
        .visible(false)
        .build()
    {
        Ok(w) => w,
        Err(e) => {
            dlog!("taskbar player: {e}");
            return;
        }
    };
    let Ok(hwnd) = win.hwnd() else { return };
    let raw = hwnd.0 as usize;
    unsafe {
        let h = HWND(raw as *mut c_void);
        let ex = GetWindowLongPtrW(h, GWL_EXSTYLE);
        SetWindowLongPtrW(h, GWL_EXSTYLE, ex | (WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0) as isize);
    }
    let run = RUN.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    std::thread::spawn(move || follow(app, raw, run));
    dlog!("taskbar player opened");
}

pub fn close(app: &AppHandle) {
    RUN.fetch_add(1, Ordering::SeqCst);
    if let Some(win) = app.get_webview_window(LABEL) {
        let _ = win.destroy();
    }
}

fn follow(app: AppHandle, raw: usize, run: u64) {
    let hwnd = HWND(raw as *mut c_void);
    let mut last: Option<(i32, i32, i32, i32)> = None;
    let mut tick = 0u32;
    while RUN.load(Ordering::SeqCst) == run && unsafe { IsWindow(Some(hwnd)) }.as_bool() {
        let playing = app
            .state::<AppState>()
            .now_playing
            .lock()
            .map(|n| !n.title.is_empty())
            .unwrap_or(false);
        let lyrics = app.state::<AppState>().config.lock().map(|c| c.taskbar_lyrics).unwrap_or(false);
        let spot = if playing { unsafe { spot(place(&app) == "left", lyrics) } } else { None };
        unsafe {
            match spot {
                // Again each time: the taskbar puts itself on top when it is used.
                Some(r) if last == Some(r) => {
                    let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_ASYNCWINDOWPOS);
                }
                Some((x, y, w, h)) => {
                    let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS);
                }
                None if last.is_some() => {
                    let _ = ShowWindow(hwnd, SW_HIDE);
                }
                None => {}
            }
        }
        // The card has no background: its text must suit the taskbar's colour.
        // Sent again now and then, for a page that has just loaded.
        if tick % 8 == 0 {
            if let Some(win) = app.get_webview_window(LABEL) {
                let shade = if unsafe { light_taskbar() } { "light" } else { "dark" };
                let _ = win.eval(format!("document.documentElement.dataset.bar='{shade}'"));
            }
        }
        tick = tick.wrapping_add(1);
        last = spot;
        std::thread::sleep(Duration::from_millis(250));
    }
}

/// Where the card goes (x, y, width, height in pixels), or None when it must hide.
unsafe fn spot(left: bool, lyrics: bool) -> Option<(i32, i32, i32, i32)> {
    let bar = FindWindowW(w!("Shell_TrayWnd"), None).ok()?;
    let mut b = RECT::default();
    GetWindowRect(bar, &mut b).ok()?;
    let mut mi = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if !GetMonitorInfoW(MonitorFromWindow(bar, MONITOR_DEFAULTTONEAREST), &mut mi).as_bool() {
        return None;
    }
    let m = mi.rcMonitor;
    let (bw, bh) = (b.right - b.left, b.bottom - b.top);
    // A vertical taskbar has no room; an auto-hidden one is almost off the screen.
    if bw < bh || b.bottom.min(m.bottom) - b.top.max(m.top) < bh / 2 || full_screen(m) {
        return None;
    }
    let scale = GetDpiForWindow(bar).max(96) as f64 / 96.0;
    let px = |v: f64| (v * scale).round() as i32;
    let w = if lyrics { px(WIDTH_LYRICS).min(bw / 4).max(px(WIDTH)) } else { px(WIDTH) };
    let h = bh - px(8.0);
    let x = if left {
        b.left + px(8.0)
    } else {
        // Left of the clock and tray icons.
        let edge = FindWindowExW(Some(bar), None, w!("TrayNotifyWnd"), None)
            .ok()
            .and_then(|tray| {
                let mut t = RECT::default();
                GetWindowRect(tray, &mut t).ok().map(|_| t.left)
            })
            .unwrap_or(b.right - px(220.0));
        edge - w - px(6.0)
    };
    Some((x, b.top + px(4.0), w, h))
}

/// Windows' own setting for the taskbar, which can differ from the one for apps.
unsafe fn light_taskbar() -> bool {
    let mut v = 0u32;
    let mut n = std::mem::size_of::<u32>() as u32;
    let ok = RegGetValueW(
        HKEY_CURRENT_USER,
        w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"),
        w!("SystemUsesLightTheme"),
        RRF_RT_REG_DWORD,
        None,
        Some(&mut v as *mut u32 as *mut c_void),
        Some(&mut n),
    );
    ok.is_ok() && v == 1
}

/// Does the window in front cover the whole monitor (a game, a video)?
unsafe fn full_screen(m: RECT) -> bool {
    let front = GetForegroundWindow();
    if front.0.is_null() {
        return false;
    }
    let mut name = [0u16; 64];
    let n = GetClassNameW(front, &mut name) as usize;
    let class = String::from_utf16_lossy(&name[..n]);
    // The desktop itself, and the shell's own full-size surfaces (Start, task view).
    if matches!(class.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "XamlExplorerHostIslandWindow" | "Windows.UI.Core.CoreWindow") {
        return false;
    }
    let mut r = RECT::default();
    GetWindowRect(front, &mut r).is_ok() && r.left <= m.left && r.top <= m.top && r.right >= m.right && r.bottom >= m.bottom
}
