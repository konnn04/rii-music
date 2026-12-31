#[macro_use]
mod logfile;
mod lang;
mod config;
mod frame;
mod sidecar;
#[cfg(windows)]
mod taskbar;
#[cfg(windows)]
mod thumbbar;
mod tray;

use config::DesktopConfig;
use serde::Serialize;
use sidecar::SidecarManager;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

#[derive(Debug, Clone, Default, Serialize)]
pub struct NowPlayingState {
    pub title: String,
    pub artist: String,
    pub playing: bool,
    pub cover: String,
}

pub struct AppState {
    pub config: Mutex<DesktopConfig>,
    pub setup_url: Mutex<Option<Url>>,
    pub last_error: Mutex<Option<String>>,
    pub pending_deep_link: Mutex<Option<String>>,
    pub now_playing: Mutex<NowPlayingState>,
    pub sidecar: SidecarManager,
}

impl AppState {
    fn new(cfg: DesktopConfig) -> Self {
        Self {
            config: Mutex::new(cfg),
            setup_url: Mutex::new(None),
            last_error: Mutex::new(None),
            pending_deep_link: Mutex::new(None),
            now_playing: Mutex::new(NowPlayingState::default()),
            sidecar: SidecarManager::new(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SetupState {
    config: DesktopConfig,
    default_music_dir: String,
    last_error: Option<String>,
    starting: bool,
}

#[tauri::command]
fn get_setup_state(app: AppHandle) -> SetupState {
    let state = app.state::<AppState>();
    let cfg = state
        .config
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| config::load_config(&app));
    let last_error = state.last_error.lock().ok().and_then(|g| g.clone());
    SetupState {
        config: cfg,
        default_music_dir: config::default_music_dir(&app),
        last_error,
        starting: state.sidecar.is_starting(),
    }
}

#[tauri::command]
async fn pick_music_dir(
    app: AppHandle,
    default_path: Option<String>,
) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut builder = app.dialog().file();
    if let Some(dir) = default_path {
        if !dir.trim().is_empty() {
            builder = builder.set_directory(dir);
        }
    }
    builder.pick_folder(move |folder| {
        let path = folder
            .and_then(|f| f.into_path().ok())
            .map(|p| p.to_string_lossy().to_string());
        let _ = tx.send(path);
    });
    rx.await.map_err(|_| "Đã hủy chọn thư mục.".to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateInfo {
    current: String,
    version: Option<String>,
    notes: Option<String>,
}

/// Is a newer version published (signed manifest at the updater endpoint)?
#[tauri::command]
async fn check_update(app: AppHandle) -> Result<UpdateInfo, String> {
    use tauri_plugin_updater::UpdaterExt;
    let current = app.package_info().version.to_string();
    let updater = app.updater().map_err(|e| {
        dlog!("update check init failed: {e}");
        e.to_string()
    })?;
    match updater.check().await {
        Ok(Some(u)) => {
            dlog!("update available: {current} -> {}", u.version);
            Ok(UpdateInfo {
                current,
                version: Some(u.version.clone()),
                notes: u.body.clone(),
            })
        }
        Ok(None) => {
            dlog!("update check: up to date ({current})");
            Ok(UpdateInfo {
                current,
                version: None,
                notes: None,
            })
        }
        Err(e) => {
            dlog!("update check failed: {e}");
            Err(e.to_string())
        }
    }
}

/// Download and install the new version, then restart. The sidecar is stopped
/// cleanly first (local mode: the embedded PostgreSQL must not be killed).
#[tauri::command]
async fn install_update(app: AppHandle) -> Result<(), String> {
    use tauri_plugin_updater::UpdaterExt;
    let updater = app.updater().map_err(|e| {
        dlog!("update install init failed: {e}");
        e.to_string()
    })?;
    let Some(update) = updater.check().await.map_err(|e| {
        dlog!("update install check failed: {e}");
        e.to_string()
    })? else {
        return Err("Không có bản mới.".into());
    };
    dlog!("downloading update {}", update.version);
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|e| {
        dlog!("update download failed: {e}");
        e.to_string()
    })?;
    if let Some(state) = app.try_state::<AppState>() {
        state.sidecar.stop();
    }
    update.install(bytes).map_err(|e| {
        dlog!("update install failed: {e}");
        e.to_string()
    })?;
    dlog!("update installed, restarting");
    app.restart();
}

/// The computer's name (shown to the user's other devices: "RiiMusic · DESKTOP-42").
#[tauri::command]
fn device_name() -> String {
    for k in ["COMPUTERNAME", "HOSTNAME"] {
        if let Ok(v) = std::env::var(k) {
            if !v.trim().is_empty() {
                return v.trim().to_string();
            }
        }
    }
    std::fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .ok()
        .filter(|s| !s.is_empty())
        .or_else(|| {
            std::process::Command::new("hostname")
                .output()
                .ok()
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or_else(|| "Máy tính".to_string())
}

#[tauri::command]
async fn check_server(url: String) -> Result<String, String> {
    let trimmed = url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("Vui lòng nhập địa chỉ máy chủ.".to_string());
    }
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err("Địa chỉ phải bắt đầu bằng http:// hoặc https://".to_string());
    }

    let health_url = format!("{trimmed}/api/health");
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Không tạo được HTTP client: {e}"))?;

    let resp = client
        .get(&health_url)
        .send()
        .await
        .map_err(|e| format!("Không kết nối được máy chủ: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Máy chủ trả về mã lỗi HTTP {}", resp.status()));
    }

    let body = resp
        .text()
        .await
        .map_err(|e| format!("Không đọc được phản hồi từ máy chủ: {e}"))?;

    if let Ok(json) = serde_json::from_str::<serde_json::Value>(&body) {
        if let Some(ver) = json.get("version").and_then(|v| v.as_str()) {
            return Ok(ver.to_string());
        }
    }
    // Any other site can answer 200 here.
    Err("Địa chỉ này không phải máy chủ RiiMusic.".to_string())
}

#[tauri::command]
fn save_setup(app: AppHandle, mut config: DesktopConfig) -> Result<(), String> {
    match config.mode.as_deref() {
        Some("local") => {
            if config.music_dir.trim().is_empty() {
                config.music_dir = config::default_music_dir(&app);
            }
        }
        Some("client") => {
            config.server_url = config.server_url.trim().trim_end_matches('/').to_string();
            if config.server_url.is_empty() {
                return Err("Vui lòng nhập địa chỉ máy chủ.".to_string());
            }
        }
        _ => return Err("Chế độ không hợp lệ.".to_string()),
    }

    // Not on the setup screen: keep what Settings chose.
    if let Ok(cur) = app.state::<AppState>().config.lock() {
        config.taskbar_player = cur.taskbar_player.clone();
        config.taskbar_lyrics = cur.taskbar_lyrics;
        config.taskbar_wave = cur.taskbar_wave;
    }
    config::save_config(&app, &config)?;
    apply_autostart(&app, config.autostart);
    dlog!(
        "save_setup mode={}",
        config.mode.as_deref().unwrap_or("unset")
    );

    let is_local = config.mode.as_deref() == Some("local");
    tray::update_local_mode(&app, is_local);

    let state = app.state::<AppState>();
    if let Ok(mut guard) = state.config.lock() {
        *guard = config.clone();
    }
    if let Ok(mut err) = state.last_error.lock() {
        *err = None;
    }

    sidecar::start_async(app, config);
    Ok(())
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    let autolaunch = app.autolaunch();
    if enabled {
        autolaunch
            .enable()
            .map_err(|e| format!("Không bật được tự khởi động: {e}"))?;
    } else {
        autolaunch
            .disable()
            .map_err(|e| format!("Không tắt được tự khởi động: {e}"))?;
    }

    let state = app.state::<AppState>();
    if let Ok(mut cfg) = state.config.lock() {
        cfg.autostart = enabled;
        let _ = config::save_config(&app, &cfg);
    }
    Ok(())
}

// Commands below are async so they run off the main (UI) thread.
#[tauri::command]
async fn now_playing(
    app: AppHandle,
    title: String,
    artist: String,
    playing: bool,
    cover: Option<String>,
) {
    let state = app.state::<AppState>();
    let snapshot = NowPlayingState {
        title: title.clone(),
        artist: artist.clone(),
        playing,
        cover: cover.unwrap_or_default(),
    };
    if let Ok(mut np) = state.now_playing.lock() {
        *np = snapshot.clone();
    }
    tray::update_tooltip(&app, &title, &artist, playing);
    #[cfg(windows)]
    thumbbar::update_playing(&app, playing);
    for label in ["mini", "taskbar"] {
        if app.get_webview_window(label).is_some() {
            let _ = app.emit_to(label, "rii:np", snapshot.clone());
        }
    }
}

/// Where the taskbar shows the song (off / left / right); None where it can't.
#[tauri::command]
async fn get_taskbar_player(app: AppHandle) -> Option<String> {
    #[cfg(windows)]
    return Some(taskbar::place(&app));
    #[cfg(not(windows))]
    {
        let _ = app;
        None
    }
}

#[tauri::command]
async fn set_taskbar_player(app: AppHandle, place: String) -> Result<(), String> {
    if !matches!(place.as_str(), "off" | "left" | "right") {
        return Err("Vị trí không hợp lệ.".to_string());
    }
    if let Ok(mut cfg) = app.state::<AppState>().config.lock() {
        cfg.taskbar_player = place;
        config::save_config(&app, &cfg)?;
    }
    #[cfg(windows)]
    taskbar::sync(&app);
    Ok(())
}

/// Does the card on the taskbar show the lyrics?
#[tauri::command]
async fn get_taskbar_lyrics(app: AppHandle) -> bool {
    app.state::<AppState>().config.lock().map(|c| c.taskbar_lyrics).unwrap_or(false)
}

#[tauri::command]
async fn set_taskbar_lyrics(app: AppHandle, on: bool) -> Result<(), String> {
    // taskbar.rs reads it as it follows the taskbar.
    if let Ok(mut cfg) = app.state::<AppState>().config.lock() {
        cfg.taskbar_lyrics = on;
        config::save_config(&app, &cfg)?;
    }
    Ok(())
}

/// Does the card on the taskbar show the little wave?
#[tauri::command]
async fn get_taskbar_wave(app: AppHandle) -> bool {
    app.state::<AppState>().config.lock().map(|c| c.taskbar_wave).unwrap_or(true)
}

#[tauri::command]
async fn set_taskbar_wave(app: AppHandle, on: bool) -> Result<(), String> {
    if let Ok(mut cfg) = app.state::<AppState>().config.lock() {
        cfg.taskbar_wave = on;
        config::save_config(&app, &cfg)?;
    }
    Ok(())
}

/// The web app's language, for the tray menu and taskbar buttons.
#[tauri::command]
async fn set_language(app: AppHandle, lang: String) {
    if crate::lang::set(&lang) {
        tray::relabel(&app);
        #[cfg(windows)]
        {
            let playing = app.state::<AppState>().now_playing.lock().map(|n| n.playing).unwrap_or(false);
            thumbbar::update_playing(&app, playing);
        }
    }
}

#[tauri::command]
async fn mini_state(app: AppHandle) -> NowPlayingState {
    app.state::<AppState>()
        .now_playing
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
async fn mini_cmd(app: AppHandle, cmd: String) {
    match cmd.as_str() {
        "toggle" | "next" | "prev" => tray::dispatch_player_cmd(&app, &cmd),
        "show" => tray::show_main_window(&app),
        _ => {}
    }
}

pub fn toggle_mini(app: &AppHandle) -> Result<bool, String> {
    if let Some(win) = app.get_webview_window("mini") {
        win.close()
            .map_err(|e| format!("Không đóng được trình phát mini: {e}"))?;
        return Ok(false);
    }
    let port = app
        .state::<AppState>()
        .sidecar
        .current_port()
        .ok_or_else(|| "Máy chủ cục bộ chưa sẵn sàng.".to_string())?;
    let url = Url::parse(&format!("http://127.0.0.1:{port}/mini"))
        .map_err(|e| format!("URL trình phát mini không hợp lệ: {e}"))?;
    WebviewWindowBuilder::new(app, "mini", WebviewUrl::External(url))
        .title("RiiMusic mini")
        .inner_size(320.0, 96.0)
        .always_on_top(true)
        .decorations(false)
        .resizable(false)
        .skip_taskbar(true)
        .build()
        .map_err(|e| format!("Không mở được trình phát mini: {e}"))?;
    dlog!("mini player opened at {port}");
    Ok(true)
}

// async on purpose: building a window inside a synchronous command deadlocks
// on Windows (WebView2), leaving a blank, frozen window.
#[tauri::command]
async fn toggle_mini_player(app: AppHandle) -> Result<bool, String> {
    toggle_mini(&app)
}

#[tauri::command]
fn open_log_dir(app: AppHandle) -> Result<(), String> {
    let dir = config::data_dir(&app)?.join("logs");
    let _ = std::fs::create_dir_all(&dir);
    app.opener()
        .open_path(dir.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| format!("Không mở được thư mục nhật ký: {e}"))
}

#[tauri::command]
fn open_music_dir(app: AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let dir = state
        .config
        .lock()
        .map(|c| c.music_dir.clone())
        .unwrap_or_else(|_| config::default_music_dir(&app));
    if dir.trim().is_empty() {
        return Err("Chưa thiết lập thư mục nhạc.".to_string());
    }
    let _ = std::fs::create_dir_all(&dir);
    app.opener()
        .open_path(dir, None::<&str>)
        .map_err(|e| format!("Không mở được thư mục nhạc: {e}"))
}

#[tauri::command]
fn switch_mode(app: AppHandle) {
    tray::handle_switch_mode(&app);
}

fn apply_autostart(app: &AppHandle, enabled: bool) {
    let autolaunch = app.autolaunch();
    if enabled {
        let _ = autolaunch.enable();
    } else {
        let _ = autolaunch.disable();
    }
}

fn parse_deep_link_path(raw: &str) -> Option<String> {
    let parsed = Url::parse(raw).ok()?;
    if parsed.scheme() != "riimusic" {
        return None;
    }
    let host = parsed.host_str()?;
    let id = parsed.path().trim_matches('/');
    if id.is_empty() {
        return None;
    }
    match host {
        "room" => Some(format!("/?room={id}")),
        "track" => Some(format!("/?track={id}")),
        _ => None,
    }
}

fn handle_deep_link(app: &AppHandle, raw: &str) {
    dlog!("deep link received: {raw}");
    let Some(rel_path) = parse_deep_link_path(raw) else {
        return;
    };
    let state = app.state::<AppState>();
    if let Some(port) = state.sidecar.current_port() {
        let target = format!("http://127.0.0.1:{port}{rel_path}");
        if let (Some(window), Ok(url)) = (app.get_webview_window("main"), Url::parse(&target)) {
            let _ = window.navigate(url);
            tray::show_main_window(app);
        }
    } else if let Ok(mut pending) = state.pending_deep_link.lock() {
        *pending = Some(rel_path);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            tray::show_main_window(app);
            for arg in args {
                if arg.starts_with("riimusic://") {
                    handle_deep_link(app, &arg);
                }
            }
        }))
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(
                    StateFlags::SIZE
                        | StateFlags::POSITION
                        | StateFlags::MAXIMIZED
                        | StateFlags::FULLSCREEN,
                )
                .build(),
        )
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        match shortcut.key {
                            Code::MediaPlayPause => tray::dispatch_player_cmd(app, "toggle"),
                            Code::MediaTrackNext => tray::dispatch_player_cmd(app, "next"),
                            Code::MediaTrackPrevious => tray::dispatch_player_cmd(app, "prev"),
                            _ => {}
                        }
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            get_setup_state,
            pick_music_dir,
            check_server,
            save_setup,
            set_autostart,
            now_playing,
            mini_state,
            mini_cmd,
            toggle_mini_player,
            open_music_dir,
            open_log_dir,
            switch_mode,
            check_update,
            install_update,
            device_name,
            set_language,
            get_taskbar_player,
            set_taskbar_player,
            get_taskbar_lyrics,
            set_taskbar_lyrics,
            get_taskbar_wave,
            set_taskbar_wave,
            frame::frame_state,
            frame::frame_cmd
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            if let Ok(dir) = config::data_dir(&handle) {
                logfile::init(&dir);
            }
            let cfg = config::load_config(&handle);
            let is_local = cfg.mode.as_deref() == Some("local");
            dlog!(
                "app start v{} mode={}",
                app.package_info().version,
                cfg.mode.as_deref().unwrap_or("unset")
            );

            app.manage(AppState::new(cfg.clone()));
            app.manage(tray::TrayState::new());

            // Capture initial bundled setup URL before navigating anywhere
            if let Some(window) = app.get_webview_window("main") {
                if let Ok(url) = window.url() {
                    if let Ok(mut guard) = app.state::<AppState>().setup_url.lock() {
                        *guard = Some(url);
                    }
                }
            }

            frame::init(&handle);

            // Initialize system tray
            tray::init_tray(&handle, is_local)?;

            // Initialize Windows taskbar ThumbBar buttons
            #[cfg(windows)]
            thumbbar::init(&handle);

            // Register global media shortcuts (ignore registration errors)
            for code in [
                Code::MediaPlayPause,
                Code::MediaTrackNext,
                Code::MediaTrackPrevious,
            ] {
                let _ = app.global_shortcut().register(Shortcut::new(None, code));
            }

            // Listen for deep links (warm & cold start)
            let dl_handle = handle.clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    handle_deep_link(&dl_handle, url.as_str());
                }
            });
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                for url in urls {
                    handle_deep_link(&handle, url.as_str());
                }
            }
            for arg in std::env::args().skip(1) {
                if arg.starts_with("riimusic://") {
                    handle_deep_link(&handle, &arg);
                }
            }

            // Show window unless launched with --minimized (or startMinimized with mode configured)
            let arg_minimized = std::env::args().any(|a| a == "--minimized");
            let should_hide = arg_minimized || (cfg.start_minimized && cfg.mode.is_some());
            if !should_hide {
                tray::show_main_window(&handle);
            }

            // Start sidecar automatically if mode is already configured
            if cfg.mode.is_some() {
                sidecar::start_async(handle, cfg);
            }

            Ok(())
        })
        .on_page_load(|webview, payload| {
            if webview.label() != "main" {
                return;
            }
            match payload.event() {
                tauri::webview::PageLoadEvent::Started => frame::page_started(),
                tauri::webview::PageLoadEvent::Finished => frame::page_loaded(webview.app_handle()),
            }
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() != "main" {
                    return;
                }
                let close_to_tray = window
                    .app_handle()
                    .try_state::<AppState>()
                    .and_then(|s| s.config.lock().ok().map(|c| c.close_to_tray))
                    .unwrap_or(true);
                if close_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        });

    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building RiiMusic desktop application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<AppState>() {
                state.sidecar.stop();
            }
        }
    });
}
