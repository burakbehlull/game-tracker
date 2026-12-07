use crate::discord::DiscordService;
use crate::process_monitor::{GameEntry, ProcessMonitor, RunningGame};
use chrono::{DateTime, Local, Timelike, Utc};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;
use tokio::sync::Mutex;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

const REMOTE_GAMES_API_URL: &str = "https://game-tracker-4axf.onrender.com/api";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameSession {
    pub id: String,
    pub game_name: String,
    pub process_name: String,
    pub start_time: DateTime<Utc>,
    pub limit_minutes: Option<u64>,
    #[serde(skip_serializing)]
    pub warned_10: bool,
    #[serde(skip_serializing)]
    pub warned_2: bool,
    #[serde(skip_serializing)]
    pub health_warned_2h: bool,
    #[serde(skip_serializing)]
    pub health_warned_6h_total: bool,
    #[serde(skip_serializing)]
    pub health_warned_sleep: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartSessionResponse {
    session_id: String,
    start_time: Option<String>,
}

#[derive(Debug, Deserialize)]
struct HeartbeatResponse {
    duration: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TodayPlaytimeResponse {
    total_time: Option<u64>,
}

pub struct GameTrackerInner {
    pub process_monitor: ProcessMonitor,
    pub discord: DiscordService,
    pub current_session: Option<GameSession>,
    pub auth_token: Option<String>,
    pub is_tracking: bool,
    pub discord_rpc_enabled: bool,
    pub health_notifications_enabled: bool,
    pub disabled_tracking_games: Vec<String>,
    pub api_url: String,
    pub games_api_url: String,
    pub last_heartbeat: Option<Instant>,
    http: reqwest::Client,
}

#[derive(Clone)]
pub struct GameTracker {
    pub inner: Arc<Mutex<GameTrackerInner>>,
}

impl GameTracker {
    pub fn new() -> Self {
        let api_url = std::env::var("VITE_API_URL")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| option_env!("VITE_API_URL").map(|s| s.to_string()))
            .unwrap_or_else(|| REMOTE_GAMES_API_URL.to_string());
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        log::info!(
            "[GameTracker] Initialized. apiUrl: {} | gamesApiUrl: {}",
            api_url,
            REMOTE_GAMES_API_URL
        );

        Self {
            inner: Arc::new(Mutex::new(GameTrackerInner {
                process_monitor: ProcessMonitor::new(),
                discord: DiscordService::new(),
                current_session: None,
                auth_token: None,
                is_tracking: false,
                discord_rpc_enabled: true,
                health_notifications_enabled: true,
                disabled_tracking_games: Vec::new(),
                api_url,
                games_api_url: REMOTE_GAMES_API_URL.to_string(),
                last_heartbeat: None,
                http,
            })),
        }
    }

    pub fn spawn_loops(&self, app: AppHandle) {
        let tracker_sync = self.clone();
        tauri::async_runtime::spawn(async move {
            tracker_sync.sync_games_from_db().await;
            let mut interval = tokio::time::interval(Duration::from_secs(300));
            interval.tick().await; // skip immediate first tick
            loop {
                interval.tick().await;
                let tracking = tracker_sync.inner.lock().await.is_tracking;
                if tracking {
                    tracker_sync.sync_games_from_db().await;
                }
            }
        });

        let tracker_loop = self.clone();
        let app_clone = app.clone();
        tauri::async_runtime::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(2));
            loop {
                interval.tick().await;
                let tracking = tracker_loop.inner.lock().await.is_tracking;
                if tracking {
                    tracker_loop.check_game_status(&app_clone).await;
                }
            }
        });
    }

    pub async fn start(&self) {
        let mut guard = self.inner.lock().await;
        if guard.is_tracking {
            return;
        }
        guard.is_tracking = true;
        let discord = guard.discord.clone();
        let rpc_enabled = guard.discord_rpc_enabled;
        drop(guard);

        if rpc_enabled {
            tokio::task::spawn_blocking(move || {
                discord.connect();
            });
        }
        log::info!("[GameTracker] Service started.");
    }

    pub async fn stop(&self) {
        {
            let mut guard = self.inner.lock().await;
            guard.is_tracking = false;
            let discord = guard.discord.clone();
            tokio::task::spawn_blocking(move || {
                discord.destroy();
            });
        }
        self.end_session().await;
        log::info!("[GameTracker] Service stopped.");
    }

    pub async fn sync_games_from_db(&self) {
        let (games_api_url, api_url, http) = {
            let guard = self.inner.lock().await;
            (
                guard.games_api_url.clone(),
                guard.api_url.clone(),
                guard.http.clone(),
            )
        };

        let mut urls = vec![games_api_url];
        if !urls.contains(&api_url) {
            urls.push(api_url);
        }

        for base_url in urls {
            let url = format!("{}/games", base_url);
            log::info!("[GameTracker] Syncing games from: {}", url);
            match http.get(&url).timeout(Duration::from_secs(8)).send().await {
                Ok(res) if res.status().is_success() => {
                    if let Ok(games) = res.json::<Vec<GameEntry>>().await {
                        let count = games.len();
                        self.inner
                            .lock()
                            .await
                            .process_monitor
                            .update_game_processes(games);
                        log::info!("[GameTracker] Synced {} games from {}", count, base_url);
                        return;
                    }
                }
                Ok(res) => {
                    log::warn!("[GameTracker] {} returned {}", url, res.status());
                }
                Err(e) => {
                    log::warn!("[GameTracker] Could not reach {}: {}", url, e);
                }
            }
        }
    }

    async fn check_game_status(&self, app: &AppHandle) {
        let (running_game, current_session, disabled_games, auth_token) = {
            let mut guard = self.inner.lock().await;
            let running = guard.process_monitor.get_running_game_process();
            (
                running,
                guard.current_session.clone(),
                guard.disabled_tracking_games.clone(),
                guard.auth_token.clone(),
            )
        };

        if let Some(session) = current_session {
            let same_game = running_game
                .as_ref()
                .map(|g| g.game_name == session.game_name)
                .unwrap_or(false);

            if !same_game {
                log::info!(
                    "[GameTracker] Game stopped or changed: {} -> {:?}",
                    session.game_name,
                    running_game.as_ref().map(|g| &g.game_name)
                );
                self.end_session().await;

                if let Some(game) = running_game {
                    if !disabled_games.contains(&game.game_name) {
                        self.start_session(game).await;
                    }
                }
            } else {
                self.check_session_limits(app).await;
                if auth_token.is_some() {
                    self.send_heartbeat(app).await;
                }
            }
        } else if let Some(game) = running_game {
            if !disabled_games.contains(&game.game_name) {
                self.start_session(game).await;
            }
        }
    }

    async fn start_session(&self, game: RunningGame) {
        let now = Utc::now();
        let local_id = format!("local-{}", now.timestamp_millis());

        let (auth_token, api_url, http, discord, rpc_enabled) = {
            let mut guard = self.inner.lock().await;
            if guard.current_session.is_some() {
                return;
            }
            guard.current_session = Some(GameSession {
                id: local_id,
                game_name: game.game_name.clone(),
                process_name: game.process_name.clone(),
                start_time: now,
                limit_minutes: None,
                warned_10: false,
                warned_2: false,
                health_warned_2h: false,
                health_warned_6h_total: false,
                health_warned_sleep: false,
            });
            (
                guard.auth_token.clone(),
                guard.api_url.clone(),
                guard.http.clone(),
                guard.discord.clone(),
                guard.discord_rpc_enabled,
            )
        };

        log::info!(
            "[GameTracker] Starting NEW session for: {} ({})",
            game.game_name,
            game.process_name
        );

        if rpc_enabled {
            let name_clone = game.game_name.clone();
            let ts = now.timestamp();
            tokio::task::spawn_blocking(move || {
                discord.update_activity(&name_clone, ts);
            });
        }

        if let Some(token) = auth_token {
            let url = format!("{}/games/start", api_url);
            let body = serde_json::json!({
                "gameName": game.game_name,
                "processName": game.process_name
            });

            match http
                .post(&url)
                .bearer_auth(&token)
                .json(&body)
                .send()
                .await
            {
                Ok(res) if res.status().is_success() => {
                    if let Ok(data) = res.json::<StartSessionResponse>().await {
                        let mut guard = self.inner.lock().await;
                        if let Some(ref mut sess) = guard.current_session {
                            sess.id = data.session_id;
                            if let Some(st) = data.start_time {
                                if let Ok(parsed) = DateTime::parse_from_rfc3339(&st) {
                                    sess.start_time = parsed.with_timezone(&Utc);
                                }
                            }
                        }
                        log::info!("[GameTracker] Remote session established");
                    }
                }
                Ok(res) => {
                    log::error!("[GameTracker] Remote session start failed: {}", res.status());
                }
                Err(e) => {
                    log::error!("[GameTracker] Backend sync failed: {}", e);
                }
            }

            self.sync_presence(true, Some(game.game_name)).await;
        }
    }

    async fn send_heartbeat(&self, app: &AppHandle) {
        let (session_id, auth_token, api_url, http) = {
            let guard = self.inner.lock().await;
            if let Some(last) = guard.last_heartbeat {
                if last.elapsed() < Duration::from_secs(10) {
                    return;
                }
            }
            let Some(ref sess) = guard.current_session else {
                return;
            };
            let Some(ref token) = guard.auth_token else {
                return;
            };
            if sess.id.starts_with("local-") {
                return;
            }
            (
                sess.id.clone(),
                token.clone(),
                guard.api_url.clone(),
                guard.http.clone(),
            )
        };

        self.check_health_notifications(app).await;

        let url = format!("{}/games/{}/heartbeat", api_url, session_id);
        match http
            .put(&url)
            .bearer_auth(&auth_token)
            .timeout(Duration::from_secs(5))
            .send()
            .await
        {
            Ok(res) if res.status().is_success() => {
                self.inner.lock().await.last_heartbeat = Some(Instant::now());
                if let Ok(data) = res.json::<HeartbeatResponse>().await {
                    if let Some(d) = data.duration {
                        log::info!("[GameTracker] Heartbeat OK. Duration: {}s", d);
                    }
                }
            }
            Ok(res) => {
                log::error!("[GameTracker] Heartbeat failed: {}", res.status());
            }
            Err(e) => {
                log::error!("[GameTracker] Heartbeat error: {}", e);
            }
        }
    }

    async fn sync_presence(&self, is_playing: bool, current_game: Option<String>) {
        let (auth_token, api_url, http) = {
            let guard = self.inner.lock().await;
            (
                guard.auth_token.clone(),
                guard.api_url.clone(),
                guard.http.clone(),
            )
        };

        let Some(token) = auth_token else {
            return;
        };

        let url = format!("{}/presence/me", api_url);
        let body = serde_json::json!({
            "isPlaying": is_playing,
            "currentGame": current_game
        });

        if let Err(e) = http.put(&url).bearer_auth(&token).json(&body).send().await {
            log::warn!("[GameTracker] Presence sync failed: {}", e);
        }
    }

    pub async fn end_session(&self) {
        let (session, auth_token, api_url, http, discord) = {
            let mut guard = self.inner.lock().await;
            let sess = guard.current_session.take();
            (
                sess,
                guard.auth_token.clone(),
                guard.api_url.clone(),
                guard.http.clone(),
                guard.discord.clone(),
            )
        };

        let Some(sess) = session else {
            return;
        };

        tokio::task::spawn_blocking(move || {
            discord.clear_activity();
        });

        if let Some(token) = auth_token {
            if !sess.id.starts_with("local-") {
                let url = format!("{}/games/end", api_url);
                let body = serde_json::json!({ "sessionId": sess.id });
                if let Err(e) = http.post(&url).bearer_auth(&token).json(&body).send().await {
                    log::error!("[GameTracker] Failed to end remote session: {}", e);
                }
            }
            self.sync_presence(false, None).await;
        }
    }

    async fn check_session_limits(&self, app: &AppHandle) {
        let mut action_quit = false;
        {
            let mut guard = self.inner.lock().await;
            let Some(ref mut sess) = guard.current_session else {
                return;
            };
            let Some(limit_minutes) = sess.limit_minutes else {
                return;
            };

            let elapsed_minutes = (Utc::now() - sess.start_time).num_minutes().max(0) as u64;
            let remaining = limit_minutes as i64 - elapsed_minutes as i64;

            if remaining == 10 && !sess.warned_10 {
                Self::send_warning(
                    app,
                    "10 Dakika Kaldı",
                    "Oyunun kapanmasına 10 dakika kaldı. Kaydetmeyi unutma!",
                );
                sess.warned_10 = true;
            }
            if remaining == 2 && !sess.warned_2 {
                Self::send_warning(
                    app,
                    "Son 2 Dakika!",
                    "Süre dolmak üzere, oyun otomatik olarak kapatılacak!",
                );
                sess.warned_2 = true;
            }
            if remaining <= 0 {
                action_quit = true;
            }
        }

        if action_quit {
            self.force_quit_game(app).await;
        }
    }

    async fn check_health_notifications(&self, app: &AppHandle) {
        let (enabled, elapsed_minutes, warned_2h, warned_6h, warned_sleep, auth_token, api_url, http) = {
            let guard = self.inner.lock().await;
            if !guard.health_notifications_enabled {
                return;
            }
            let Some(ref sess) = guard.current_session else {
                return;
            };
            let elapsed = (Utc::now() - sess.start_time).num_minutes().max(0) as u64;
            (
                guard.health_notifications_enabled,
                elapsed,
                sess.health_warned_2h,
                sess.health_warned_6h_total,
                sess.health_warned_sleep,
                guard.auth_token.clone(),
                guard.api_url.clone(),
                guard.http.clone(),
            )
        };

        if !enabled {
            return;
        }

        if elapsed_minutes >= 120 && !warned_2h {
            Self::send_warning(app, "Sağlık Sistemi", "2 saattir ara vermedin");
            if let Some(ref mut sess) = self.inner.lock().await.current_session {
                sess.health_warned_2h = true;
            }
        }

        if !warned_6h {
            if let Some(token) = auth_token {
                let url = format!("{}/games/today", api_url);
                if let Ok(res) = http.get(&url).bearer_auth(&token).send().await {
                    if res.status().is_success() {
                        if let Ok(data) = res.json::<TodayPlaytimeResponse>().await {
                            let total_minutes = data.total_time.unwrap_or(0) / 60;
                            if total_minutes >= 360 {
                                Self::send_warning(
                                    app,
                                    "Sağlık Sistemi",
                                    "Bugün 6 saat oynadın, mola önerilir",
                                );
                                if let Some(ref mut sess) = self.inner.lock().await.current_session {
                                    sess.health_warned_6h_total = true;
                                }
                            }
                        }
                    }
                }
            }
        }

        let current_hour = Local::now().hour();
        if current_hour == 3 && !warned_sleep {
            Self::send_warning(app, "Sağlık Sistemi", "Gece 03:00 – uyku zamanı");
            if let Some(ref mut sess) = self.inner.lock().await.current_session {
                sess.health_warned_sleep = true;
            }
        }
    }

    async fn force_quit_game(&self, app: &AppHandle) {
        let session = self.inner.lock().await.current_session.clone();
        let Some(sess) = session else {
            return;
        };

        let proc_name = sess.process_name.clone();
        let game_name = sess.game_name.clone();

        let is_safe = !proc_name.is_empty()
            && proc_name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' '));

        if !is_safe {
            log::error!("[GameTracker] Invalid process name: {}", proc_name);
            return;
        }

        #[cfg(target_os = "windows")]
        {
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            let res = std::process::Command::new("taskkill")
                .args(["/F", "/IM", &proc_name])
                .creation_flags(CREATE_NO_WINDOW)
                .output();

            if let Ok(output) = res {
                if output.status.success() {
                    Self::send_warning(
                        app,
                        "Süre Doldu",
                        &format!("{} tanımlanan süre dolduğu için kapatıldı.", game_name),
                    );
                }
            }
        }

        self.end_session().await;
    }

    pub fn send_warning(app: &AppHandle, title: &str, body: &str) {
        log::info!("[GameTracker Notification] {}: {}", title, body);
        let _ = app.notification().builder().title(title).body(body).show();
    }
}
