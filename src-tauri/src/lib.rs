use std::process::Command;
use std::sync::mpsc;
use std::str::FromStr;

use serde::Serialize;
use tauri::{Emitter, Manager, WebviewWindow};
use tauri::window::{Effect, EffectsBuilder};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{TrayIconBuilder, TrayIconEvent, MouseButton, MouseButtonState};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_autostart::ManagerExt;

#[derive(Serialize)]
struct ChromeProfile {
    dir: String,
    name: String,
}

fn main_window(app: &tauri::AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

fn toggle_window(app: &tauri::AppHandle) {
    if let Some(win) = main_window(app) {
        match win.is_visible() {
            Ok(true) => {
                let _ = win.hide();
            }
            _ => {
                let _ = win.show();
                let _ = win.set_focus();
            }
        }
    }
}

// ---------- State persistence ----------

fn state_path(app: &tauri::AppHandle) -> std::path::PathBuf {
    let dir = app
        .path()
        .app_config_dir()
        .unwrap_or_else(|_| std::path::PathBuf::from("."));
    dir.join("state.json")
}

#[tauri::command]
fn load_state(app: tauri::AppHandle) -> String {
    let path = state_path(&app);
    std::fs::read_to_string(path).unwrap_or_default()
}

#[tauri::command]
fn save_state(app: tauri::AppHandle, data: String) -> Result<(), String> {
    let path = state_path(&app);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, data).map_err(|e| e.to_string())
}

// ---------- Launching ----------

#[tauri::command]
fn launch_path(app: tauri::AppHandle, path: String) -> Result<(), String> {
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn open_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn launch_chrome(
    chrome_path: String,
    profile_dir: String,
    url: Option<String>,
) -> Result<(), String> {
    let mut cmd = Command::new(&chrome_path);
    cmd.arg(format!("--profile-directory={}", profile_dir));
    if let Some(u) = url {
        if !u.trim().is_empty() {
            cmd.arg(u);
        }
    }
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

// ---------- Chrome detection ----------

#[tauri::command]
fn detect_chrome() -> Option<String> {
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(pf) = std::env::var("ProgramFiles") {
        candidates.push(std::path::Path::new(&pf).join("Google/Chrome/Application/chrome.exe"));
    }
    if let Ok(pf) = std::env::var("ProgramFiles(x86)") {
        candidates.push(std::path::Path::new(&pf).join("Google/Chrome/Application/chrome.exe"));
    }
    if let Some(local) = dirs::data_local_dir() {
        candidates.push(local.join("Google/Chrome/Application/chrome.exe"));
    }
    candidates
        .into_iter()
        .find(|p| p.exists())
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn list_chrome_profiles() -> Vec<ChromeProfile> {
    let mut out = Vec::new();
    let local = match dirs::data_local_dir() {
        Some(p) => p,
        None => return out,
    };
    let local_state = local.join("Google/Chrome/User Data/Local State");
    let content = match std::fs::read_to_string(&local_state) {
        Ok(c) => c,
        Err(_) => return out,
    };
    let json: serde_json::Value = match serde_json::from_str(&content) {
        Ok(v) => v,
        Err(_) => return out,
    };
    if let Some(cache) = json
        .get("profile")
        .and_then(|p| p.get("info_cache"))
        .and_then(|c| c.as_object())
    {
        for (dir, info) in cache {
            let name = info
                .get("name")
                .and_then(|n| n.as_str())
                .unwrap_or(dir)
                .to_string();
            out.push(ChromeProfile {
                dir: dir.clone(),
                name,
            });
        }
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}

// ---------- File picker ----------

#[tauri::command]
fn pick_file(app: tauri::AppHandle, executable: bool) -> Option<String> {
    let (tx, rx) = mpsc::channel();
    let mut builder = app.dialog().file();
    if executable {
        builder = builder.add_filter("Programs", &["exe", "lnk", "bat", "cmd"]);
    }
    builder.pick_file(move |path| {
        let _ = tx.send(path.map(|p| p.to_string()));
    });
    rx.recv().ok().flatten()
}

#[tauri::command]
fn pick_folder(app: tauri::AppHandle) -> Option<String> {
    let (tx, rx) = mpsc::channel();
    app.dialog().file().pick_folder(move |path| {
        let _ = tx.send(path.map(|p| p.to_string()));
    });
    rx.recv().ok().flatten()
}

#[tauri::command]
fn pick_image(app: tauri::AppHandle) -> Option<String> {
    use base64::Engine;
    let (tx, rx) = mpsc::channel();
    app.dialog()
        .file()
        .add_filter("Images", &["png", "jpg", "jpeg", "ico", "svg", "webp", "gif"])
        .pick_file(move |path| {
            let _ = tx.send(path.map(|p| p.to_string()));
        });
    let path = rx.recv().ok().flatten()?;
    let bytes = std::fs::read(&path).ok()?;
    let ext = std::path::Path::new(&path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png")
        .to_lowercase();
    let mime = match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => "image/png",
    };
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Some(format!("data:{};base64,{}", mime, b64))
}

#[tauri::command]
fn extract_icon(path: String) -> Option<String> {
    use base64::Engine;
    let bytes = systemicons::get_icon(&path, 64).ok()?;
    if bytes.is_empty() {
        return None;
    }
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Some(format!("data:image/png;base64,{}", b64))
}

#[tauri::command]
fn export_state(app: tauri::AppHandle, data: String) -> Result<bool, String> {
    let (tx, rx) = mpsc::channel();
    app.dialog()
        .file()
        .set_file_name("dashboard-backup.json")
        .add_filter("JSON", &["json"])
        .save_file(move |path| {
            let _ = tx.send(path.map(|p| p.to_string()));
        });
    match rx.recv().ok().flatten() {
        Some(path) => {
            std::fs::write(path, data).map_err(|e| e.to_string())?;
            Ok(true)
        }
        None => Ok(false),
    }
}

#[tauri::command]
fn import_state(app: tauri::AppHandle) -> Option<String> {
    let (tx, rx) = mpsc::channel();
    app.dialog()
        .file()
        .add_filter("JSON", &["json"])
        .pick_file(move |path| {
            let _ = tx.send(path.map(|p| p.to_string()));
        });
    let path = rx.recv().ok().flatten()?;
    std::fs::read_to_string(path).ok()
}

// ---------- Window / settings control ----------

#[tauri::command]
fn set_always_on_top(app: tauri::AppHandle, value: bool) {
    if let Some(win) = main_window(&app) {
        let _ = win.set_always_on_top(value);
    }
}

#[tauri::command]
fn set_skip_taskbar(app: tauri::AppHandle, value: bool) {
    if let Some(win) = main_window(&app) {
        let _ = win.set_skip_taskbar(value);
    }
}

#[tauri::command]
fn set_always_on_bottom(app: tauri::AppHandle, value: bool) {
    if let Some(win) = main_window(&app) {
        let _ = win.set_always_on_bottom(value);
    }
}

// True "desktop layer" behaviour on Windows: give the window WS_EX_NOACTIVATE so
// it never steals focus / jumps to the foreground, and push it to the very bottom
// of the z-order. Combined with non-topmost, every other window stays above it
// while its tiles remain clickable.
#[cfg(target_os = "windows")]
mod deskbottom {
    use std::ffi::c_void;
    pub type HWnd = *mut c_void;
    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_NOACTIVATE: isize = 0x0800_0000;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOACTIVATE: u32 = 0x0010;

    #[link(name = "user32")]
    extern "system" {
        fn GetWindowLongPtrW(hwnd: HWnd, index: i32) -> isize;
        fn SetWindowLongPtrW(hwnd: HWnd, index: i32, new: isize) -> isize;
        fn SetWindowPos(hwnd: HWnd, after: HWnd, x: i32, y: i32, cx: i32, cy: i32, flags: u32) -> i32;
    }

    pub unsafe fn apply(hwnd: HWnd, value: bool) {
        let mut ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        if value {
            ex |= WS_EX_NOACTIVATE;
        } else {
            ex &= !WS_EX_NOACTIVATE;
        }
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex);
        if value {
            let hwnd_bottom: HWnd = 1isize as HWnd; // HWND_BOTTOM
            SetWindowPos(hwnd, hwnd_bottom, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
    }
}

#[tauri::command]
fn set_desktop_bottom(app: tauri::AppHandle, value: bool) {
    if let Some(win) = main_window(&app) {
        let _ = win.set_always_on_top(false);
        let _ = win.set_always_on_bottom(value);
        #[cfg(target_os = "windows")]
        {
            if let Ok(h) = win.hwnd() {
                unsafe { deskbottom::apply(h.0 as deskbottom::HWnd, value); }
            }
        }
    }
}

#[tauri::command]
fn set_window_effect(app: tauri::AppHandle, acrylic: bool) {
    if let Some(win) = main_window(&app) {
        if acrylic {
            let _ = win.set_effects(EffectsBuilder::new().effect(Effect::Acrylic).build());
        } else {
            let _ = win.set_effects(None);
        }
    }
}

#[tauri::command]
fn set_hotkey(app: tauri::AppHandle, accelerator: Option<String>) -> Result<(), String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    if let Some(acc) = accelerator {
        if !acc.trim().is_empty() {
            let shortcut = Shortcut::from_str(&acc).map_err(|e| e.to_string())?;
            gs.register(shortcut).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
fn set_autostart(app: tauri::AppHandle, value: bool) -> Result<(), String> {
    let m = app.autolaunch();
    if value {
        m.enable().map_err(|e| e.to_string())
    } else {
        m.disable().map_err(|e| e.to_string())
    }
}

#[tauri::command]
fn show_window(app: tauri::AppHandle) {
    if let Some(win) = main_window(&app) {
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[tauri::command]
fn hide_window(app: tauri::AppHandle) {
    if let Some(win) = main_window(&app) {
        let _ = win.hide();
    }
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Single-instance guard MUST be the first plugin: a second launch
        // surfaces the existing window instead of spawning a racing process.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(win) = main_window(app) {
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        toggle_window(app);
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            launch_path,
            open_url,
            launch_chrome,
            detect_chrome,
            list_chrome_profiles,
            pick_file,
            pick_folder,
            pick_image,
            extract_icon,
            export_state,
            import_state,
            set_always_on_top,
            set_skip_taskbar,
            set_always_on_bottom,
            set_desktop_bottom,
            set_window_effect,
            set_hotkey,
            set_autostart,
            show_window,
            hide_window,
            quit_app
        ])
        .setup(|app| {
            let handle = app.handle().clone();

            // System tray
            let show_i = MenuItem::with_id(app, "show", "إظهار / إخفاء", true, None::<&str>)?;
            let settings_i = MenuItem::with_id(app, "settings", "الإعدادات", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "خروج", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &settings_i, &quit_i])?;

            let _tray = TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Quick Dashboard")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "show" => toggle_window(app),
                    "settings" => {
                        if let Some(win) = main_window(app) {
                            let _ = win.show();
                            let _ = win.set_focus();
                            let _ = win.emit("open-settings", ());
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_window(tray.app_handle());
                    }
                })
                .build(app)?;

            // Hide window on close instead of quitting (stay in tray)
            if let Some(win) = main_window(&handle) {
                let w = win.clone();
                win.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = w.hide();
                    }
                });
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
