mod discord;
mod game_tracker;
mod process_monitor;
mod updater;

use game_tracker::{GameSession, GameTracker};
use process_monitor::ProcessMonitor;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as AutostartExt};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use updater::{AppStatus, UpdateService};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundSettings {
    pub run_in_background: bool,
    pub launch_on_startup: bool,
}

impl Default for BackgroundSettings {
    fn default() -> Self {
        Self {
            run_in_background: true,
            launch_on_startup: false,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct CommandResult {
    pub success: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

pub struct AppState {
    pub tracker: GameTracker,
    pub updater: UpdateService,
    pub background_settings: Mutex<BackgroundSettings>,
    pub settings_path: PathBuf,
    pub is_quitting: Arc<AtomicBool>,
}

fn load_settings(path: &PathBuf) -> BackgroundSettings {
    if let Ok(content) = std::fs::read_to_string(path) {
        if let Ok(parsed) = serde_json::from_str::<BackgroundSettings>(&content) {
            return parsed;
        }
    }
    BackgroundSettings::default()
}

fn save_settings(path: &PathBuf, settings: &BackgroundSettings) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(settings) {
        let _ = std::fs::write(path, json);
    }
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn build_tray_menu(
    app: &AppHandle,
    current_game: Option<&str>,
    is_tracking: bool,
) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    let game_status = match current_game {
        Some(name) => format!("🎮 Oynuyor: {}", name),
        None => "💤 Oyun Oynamıyor".to_string(),
    };
    let tracking_status = if is_tracking {
        "🟢 Takip Aktif"
    } else {
        "🔴 Takip Durduruldu"
    };
    let toggle_label = if is_tracking {
        "İzlemeyi Durdur"
    } else {
        "İzlemeyi Başlat"
    };

    let open_item = MenuItemBuilder::with_id("open", "Uygulamayı Aç").build(app)?;
    let game_item = MenuItemBuilder::with_id("game_status", game_status)
        .enabled(false)
        .build(app)?;
    let track_status_item = MenuItemBuilder::with_id("track_status", tracking_status)
        .enabled(false)
        .build(app)?;
    let toggle_item = MenuItemBuilder::with_id("toggle_tracking", toggle_label).build(app)?;
    let logout_item = MenuItemBuilder::with_id("logout", "Çıkış Yap").build(app)?;
    let quit_item = MenuItemBuilder::with_id("quit", "Tamamen Kapat").build(app)?;

    MenuBuilder::new(app)
        .item(&open_item)
        .item(&PredefinedMenuItem::separator(app)?)
        .item(&game_item)
        .item(&track_status_item)
        .item(&toggle_item)
        .item(&PredefinedMenuItem::separator(app)?)
        .item(&logout_item)
        .item(&quit_item)
        .build()
}

async fn refresh_tray(app: &AppHandle) {
    let state = app.state::<AppState>();
    let (game_name, is_tracking) = {
        let guard = state.tracker.inner.lock().await;
        (
            guard.current_session.as_ref().map(|s| s.game_name.clone()),
            guard.is_tracking,
        )
    };

    if let Some(tray) = app.tray_by_id("main-tray") {
        if let Ok(menu) = build_tray_menu(app, game_name.as_deref(), is_tracking) {
            let _ = tray.set_menu(Some(menu));
        }
        let tooltip = match game_name {
            Some(name) => format!("Game Tracker - Oynuyor: {}", name),
            None => "Game Tracker".to_string(),
        };
        let _ = tray.set_tooltip(Some(&tooltip));
    }
}

/* Tauri Commands (matching electron/preload.js) */

#[tauri::command]
async fn set_auth_token(state: State<'_, AppState>, token: Option<String>) -> Result<CommandResult, String> {
    state.tracker.inner.lock().await.auth_token = token;
    Ok(CommandResult { success: true, error: None })
}

#[tauri::command]
async fn logout(state: State<'_, AppState>) -> Result<CommandResult, String> {
    state.tracker.inner.lock().await.auth_token = None;
    Ok(CommandResult { success: true, error: None })
}

#[tauri::command]
async fn get_current_game(state: State<'_, AppState>) -> Result<Option<GameSession>, String> {
    Ok(state.tracker.inner.lock().await.current_session.clone())
}

#[tauri::command]
async fn check_admin_status() -> Result<bool, String> {
    Ok(ProcessMonitor::is_admin())
}

#[tauri::command]
async fn set_session_limit(state: State<'_, AppState>, minutes: Option<u64>) -> Result<CommandResult, String> {
    if let Some(ref mut sess) = state.tracker.inner.lock().await.current_session {
        sess.limit_minutes = minutes;
    }
    Ok(CommandResult { success: true, error: None })
}

#[tauri::command]
async fn set_discord_rpc(state: State<'_, AppState>, enabled: bool) -> Result<CommandResult, String> {
    let (discord, current_session) = {
        let mut guard = state.tracker.inner.lock().await;
        guard.discord_rpc_enabled = enabled;
        (guard.discord.clone(), guard.current_session.clone())
    };

    tokio::task::spawn_blocking(move || {
        if enabled {
            if discord.connect() {
                if let Some(sess) = current_session {
                    discord.update_activity(&sess.game_name, sess.start_time.timestamp());
                }
            }
        } else {
            discord.clear_activity();
        }
    });

    Ok(CommandResult { success: true, error: None })
}

#[tauri::command]
async fn set_health_notifications(state: State<'_, AppState>, enabled: bool) -> Result<CommandResult, String> {
    state.tracker.inner.lock().await.health_notifications_enabled = enabled;
    Ok(CommandResult { success: true, error: None })
}

#[tauri::command]
async fn set_user_settings(state: State<'_, AppState>, settings: serde_json::Value) -> Result<CommandResult, String> {
    if let Some(arr) = settings
        .get("privacy")
        .and_then(|p| p.get("disabledTrackingGames"))
        .and_then(|d| d.as_array())
    {
        let games: Vec<String> = arr
            .iter()
            .filter_map(|v| v.as_str().map(|s| s.to_string()))
            .collect();
        state.tracker.inner.lock().await.disabled_tracking_games = games;
    }
    Ok(CommandResult { success: true, error: None })
}

#[tauri::command]
async fn get_supported_games(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let guard = state.tracker.inner.lock().await;
    Ok(guard.process_monitor.game_processes.keys().cloned().collect())
}

#[tauri::command]
async fn minimize_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    Ok(())
}

#[tauri::command]
async fn maximize_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        if window.is_maximized().unwrap_or(false) {
            let _ = window.unmaximize();
        } else {
            let _ = window.maximize();
        }
    }
    Ok(())
}

#[tauri::command]
async fn close_window(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let run_in_bg = state.background_settings.lock().unwrap().run_in_background;
    if run_in_bg && !state.is_quitting.load(Ordering::SeqCst) {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.hide();
        }
    } else {
        state.is_quitting.store(true, Ordering::SeqCst);
        let tracker = state.tracker.clone();
        tracker.stop().await;
        app.exit(0);
    }
    Ok(())
}

#[tauri::command]
async fn set_background_tracking(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: serde_json::Value,
) -> Result<CommandResult, String> {
    let updated = {
        let mut guard = state.background_settings.lock().unwrap();
        if let Some(v) = settings.get("runInBackground").and_then(|v| v.as_bool()) {
            guard.run_in_background = v;
        }
        if let Some(v) = settings.get("launchOnStartup").and_then(|v| v.as_bool()) {
            guard.launch_on_startup = v;
        }
        save_settings(&state.settings_path, &guard);
        guard.clone()
    };

    if !cfg!(debug_assertions) {
        let autostart = app.autolaunch();
        if updated.launch_on_startup {
            let _ = autostart.enable();
        } else {
            let _ = autostart.disable();
        }
    }

    Ok(CommandResult { success: true, error: None })
}

#[tauri::command]
async fn get_background_tracking(state: State<'_, AppState>) -> Result<BackgroundSettings, String> {
    Ok(state.background_settings.lock().unwrap().clone())
}

#[tauri::command]
async fn get_app_status(app: AppHandle, state: State<'_, AppState>) -> Result<AppStatus, String> {
    Ok(state.updater.get_app_status(&app).await)
}

#[tauri::command]
async fn start_update_download(app: AppHandle, state: State<'_, AppState>) -> Result<CommandResult, String> {
    let updater = state.updater.clone();
    tauri::async_runtime::spawn(async move {
        updater.download_update(app).await;
    });
    Ok(CommandResult { success: true, error: None })
}

#[tauri::command]
async fn install_update(app: AppHandle, state: State<'_, AppState>) -> Result<CommandResult, String> {
    state.updater.install_update(app).await;
    Ok(CommandResult { success: true, error: None })
}

#[tauri::command]
async fn select_game_exe(app: AppHandle) -> Result<Option<String>, String> {
    let file = app
        .dialog()
        .file()
        .add_filter("Oyun Dosyası", &["exe"])
        .blocking_pick_file();
    Ok(file.map(|f| f.to_string()))
}

#[tauri::command]
async fn launch_game(app: AppHandle, exe_path: String) -> Result<CommandResult, String> {
    if exe_path.trim().is_empty() {
        return Ok(CommandResult {
            success: false,
            error: Some("Dosya yolu bulunamadı.".to_string()),
        });
    }

    match app.opener().open_path(&exe_path, None::<&str>) {
        Ok(_) => Ok(CommandResult { success: true, error: None }),
        Err(e) => Ok(CommandResult {
            success: false,
            error: Some(e.to_string()),
        }),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    dotenvy::dotenv().ok();
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).init();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("com.gametracker.app"));
            let settings_path = app_data_dir.join("background-settings.json");
            let bg_settings = load_settings(&settings_path);

            let tracker = GameTracker::new();
            let updater = UpdateService::new();
            let is_quitting = Arc::new(AtomicBool::new(false));

            app.manage(AppState {
                tracker: tracker.clone(),
                updater: updater.clone(),
                background_settings: Mutex::new(bg_settings),
                settings_path,
                is_quitting: is_quitting.clone(),
            });

            // System Tray
            let tray_menu = build_tray_menu(app.handle(), None, true)?;
            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&tray_menu)
                .tooltip("Game Tracker")
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => show_main_window(app),
                    "toggle_tracking" => {
                        let app_handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let state = app_handle.state::<AppState>();
                            let is_tracking = state.tracker.inner.lock().await.is_tracking;
                            if is_tracking {
                                state.tracker.stop().await;
                            } else {
                                state.tracker.start().await;
                            }
                            refresh_tray(&app_handle).await;
                        });
                    }
                    "logout" => {
                        let app_handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let state = app_handle.state::<AppState>();
                            state.tracker.inner.lock().await.auth_token = None;
                            let _ = app_handle.emit("force-logout", ());
                            show_main_window(&app_handle);
                            refresh_tray(&app_handle).await;
                        });
                    }
                    "quit" => {
                        let app_handle = app.clone();
                        let state = app_handle.state::<AppState>();
                        state.is_quitting.store(true, Ordering::SeqCst);
                        tauri::async_runtime::spawn(async move {
                            let st = app_handle.state::<AppState>();
                            st.tracker.stop().await;
                            app_handle.exit(0);
                        });
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _tray = tray_builder.build(app)?;

            // Start tracker & background loops
            let handle = app.handle().clone();
            let tracker_start = tracker.clone();
            tauri::async_runtime::spawn(async move {
                tracker_start.start().await;
                tracker_start.spawn_loops(handle.clone());

                // Refresh tray every 5 seconds
                let mut tray_interval = tokio::time::interval(std::time::Duration::from_secs(5));
                loop {
                    tray_interval.tick().await;
                    refresh_tray(&handle).await;
                }
            });

            // Check for updates 5 seconds after startup, then every 4 hours
            let handle_upd = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                updater.check_for_updates(handle_upd.clone()).await;

                let mut update_interval =
                    tokio::time::interval(std::time::Duration::from_secs(4 * 60 * 60));
                update_interval.tick().await; // skip immediate tick
                loop {
                    update_interval.tick().await;
                    updater.check_for_updates(handle_upd.clone()).await;
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<AppState>();
                let run_in_bg = state.background_settings.lock().unwrap().run_in_background;
                if run_in_bg && !state.is_quitting.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            set_auth_token,
            logout,
            get_current_game,
            check_admin_status,
            set_session_limit,
            set_discord_rpc,
            set_health_notifications,
            set_user_settings,
            get_supported_games,
            minimize_window,
            maximize_window,
            close_window,
            set_background_tracking,
            get_background_tracking,
            get_app_status,
            start_update_download,
            install_update,
            select_game_exe,
            launch_game
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
