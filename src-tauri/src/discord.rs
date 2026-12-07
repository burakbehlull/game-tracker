use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};
use std::sync::{Arc, Mutex};

const DEFAULT_CLIENT_ID: &str = "1485085349125427231";

#[derive(Clone)]
pub struct DiscordService {
    client_id: String,
    client: Arc<Mutex<Option<DiscordIpcClient>>>,
    is_connected: Arc<Mutex<bool>>,
}

impl DiscordService {
    pub fn new() -> Self {
        let client_id = std::env::var("DISCORD_CLIENT_ID")
            .unwrap_or_else(|_| DEFAULT_CLIENT_ID.to_string());
        Self {
            client_id,
            client: Arc::new(Mutex::new(None)),
            is_connected: Arc::new(Mutex::new(false)),
        }
    }

    pub fn connect(&self) -> bool {
        if *self.is_connected.lock().unwrap() {
            return true;
        }

        let mut client = match DiscordIpcClient::new(&self.client_id) {
            Ok(c) => c,
            Err(e) => {
                log::warn!("[DiscordService] Failed to create IPC client: {}", e);
                return false;
            }
        };

        match client.connect() {
            Ok(_) => {
                log::info!("[DiscordService] Connected to Discord RPC");
                *self.client.lock().unwrap() = Some(client);
                *self.is_connected.lock().unwrap() = true;
                self.update_idle_activity();
                true
            }
            Err(e) => {
                log::warn!("[DiscordService] Discord not running or connection failed: {}", e);
                *self.is_connected.lock().unwrap() = false;
                false
            }
        }
    }

    pub fn update_activity(&self, game_name: &str, start_timestamp_secs: i64) {
        if !*self.is_connected.lock().unwrap() && !self.connect() {
            return;
        }

        let details = format!("Oynuyor: {}", game_name);
        let payload = activity::Activity::new()
            .details(&details)
            .state("Oyun Süresi Takibi Aktif")
            .timestamps(activity::Timestamps::new().start(start_timestamp_secs))
            .assets(
                activity::Assets::new()
                    .large_image("logo")
                    .large_text("Game Tracker"),
            );

        let mut guard = self.client.lock().unwrap();
        if let Some(ref mut client) = *guard {
            if let Err(e) = client.set_activity(payload) {
                log::warn!("[DiscordService] set_activity failed: {}", e);
                *self.is_connected.lock().unwrap() = false;
                *guard = None;
            }
        }
    }

    pub fn update_idle_activity(&self) {
        if !*self.is_connected.lock().unwrap() {
            return;
        }

        let payload = activity::Activity::new()
            .details("Uygulamada Geziniyor")
            .state("Oyun Bekleniyor...")
            .assets(
                activity::Assets::new()
                    .large_image("logo")
                    .large_text("Game Tracker"),
            );

        let mut guard = self.client.lock().unwrap();
        if let Some(ref mut client) = *guard {
            if let Err(e) = client.set_activity(payload) {
                log::warn!("[DiscordService] update_idle_activity failed: {}", e);
                *self.is_connected.lock().unwrap() = false;
                *guard = None;
            }
        }
    }

    pub fn clear_activity(&self) {
        let mut guard = self.client.lock().unwrap();
        if let Some(ref mut client) = *guard {
            if let Err(e) = client.clear_activity() {
                log::warn!("[DiscordService] clear_activity failed: {}", e);
            }
        }
    }

    pub fn destroy(&self) {
        let mut guard = self.client.lock().unwrap();
        if let Some(ref mut client) = *guard {
            let _ = client.clear_activity();
            let _ = client.close();
        }
        *guard = None;
        *self.is_connected.lock().unwrap() = false;
    }
}
