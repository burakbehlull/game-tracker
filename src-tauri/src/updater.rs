use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;
use tokio::sync::Mutex;

const GITHUB_LATEST_RELEASE_URL: &str =
    "https://api.github.com/repos/burakbehlull/game-tracker/releases/latest";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStatus {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub is_up_to_date: bool,
    pub update_available: bool,
    pub release_url: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct UpdateStatusEvent<T: Serialize> {
    status: String,
    data: Option<T>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateAvailablePayload {
    version: String,
    release_notes: Option<String>,
    url: String,
}

#[derive(Debug, Clone, Serialize)]
struct DownloadProgressPayload {
    percent: f64,
}

#[derive(Debug, Clone, Serialize)]
struct UpdateDownloadedPayload {
    version: String,
}

#[derive(Debug, Clone, Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
    size: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    body: Option<String>,
    html_url: String,
    assets: Vec<GithubAsset>,
}

#[derive(Clone)]
pub struct UpdateService {
    latest_release: Arc<Mutex<Option<(String, Option<GithubAsset>, String)>>>,
    downloaded_installer: Arc<Mutex<Option<PathBuf>>>,
}

impl UpdateService {
    pub fn new() -> Self {
        Self {
            latest_release: Arc::new(Mutex::new(None)),
            downloaded_installer: Arc::new(Mutex::new(None)),
        }
    }

    fn emit_status<T: Serialize + Clone>(app: &AppHandle, status: &str, data: Option<T>) {
        let _ = app.emit(
            "update-status",
            UpdateStatusEvent {
                status: status.to_string(),
                data,
            },
        );
    }

    fn parse_version(v: &str) -> Vec<u64> {
        v.trim_start_matches('v')
            .split(|c: char| !c.is_ascii_digit())
            .filter(|s| !s.is_empty())
            .filter_map(|s| s.parse::<u64>().ok())
            .collect()
    }

    fn is_newer(remote: &str, current: &str) -> bool {
        let r = Self::parse_version(remote);
        let c = Self::parse_version(current);
        let len = r.len().max(c.len());
        for i in 0..len {
            let rv = *r.get(i).unwrap_or(&0);
            let cv = *c.get(i).unwrap_or(&0);
            if rv > cv {
                return true;
            }
            if rv < cv {
                return false;
            }
        }
        false
    }

    pub async fn get_app_status(&self, app: &AppHandle) -> AppStatus {
        let current_version = app.package_info().version.to_string();
        let client = reqwest::Client::builder()
            .user_agent("GameTracker-Updater")
            .timeout(std::time::Duration::from_secs(10))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        match client
            .get(GITHUB_LATEST_RELEASE_URL)
            .header("Cache-Control", "no-cache")
            .send()
            .await
        {
            Ok(res) if res.status().is_success() => {
                if let Ok(release) = res.json::<GithubRelease>().await {
                    let remote_version = release.tag_name.trim_start_matches('v').to_string();
                    let update_available = Self::is_newer(&remote_version, &current_version);
                    if update_available {
                        let asset = release
                            .assets
                            .iter()
                            .find(|a| a.name.ends_with("-setup.exe"))
                            .or_else(|| release.assets.iter().find(|a| a.name.ends_with(".msi")))
                            .or_else(|| release.assets.iter().find(|a| a.name.ends_with(".exe")))
                            .cloned();
                        *self.latest_release.lock().await =
                            Some((remote_version.clone(), asset, release.html_url.clone()));
                    }
                    return AppStatus {
                        current_version,
                        latest_version: Some(remote_version),
                        is_up_to_date: !update_available,
                        update_available,
                        release_url: Some(release.html_url),
                        error: None,
                    };
                }
                AppStatus {
                    current_version,
                    latest_version: None,
                    is_up_to_date: true,
                    update_available: false,
                    release_url: None,
                    error: Some("Sürüm bilgisi okunamadı.".to_string()),
                }
            }
            Ok(res) => AppStatus {
                current_version,
                latest_version: None,
                is_up_to_date: true,
                update_available: false,
                release_url: None,
                error: Some(format!("GitHub API HTTP {}", res.status())),
            },
            Err(e) => AppStatus {
                current_version,
                latest_version: None,
                is_up_to_date: true,
                update_available: false,
                release_url: None,
                error: Some(e.to_string()),
            },
        }
    }

    pub async fn check_for_updates(&self, app: AppHandle) {
        Self::emit_status::<serde_json::Value>(&app, "CHECKING_FOR_UPDATE", None);

        let client = reqwest::Client::builder()
            .user_agent("GameTracker-Updater")
            .timeout(std::time::Duration::from_secs(10))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        match client
            .get(GITHUB_LATEST_RELEASE_URL)
            .header("Cache-Control", "no-cache")
            .send()
            .await
        {
            Ok(res) if res.status().is_success() => {
                if let Ok(release) = res.json::<GithubRelease>().await {
                    let current_version = app.package_info().version.to_string();
                    let remote_version = release.tag_name.trim_start_matches('v').to_string();

                    if Self::is_newer(&remote_version, &current_version) {
                        let asset = release
                            .assets
                            .iter()
                            .find(|a| a.name.ends_with("-setup.exe"))
                            .or_else(|| release.assets.iter().find(|a| a.name.ends_with(".msi")))
                            .or_else(|| release.assets.iter().find(|a| a.name.ends_with(".exe")))
                            .cloned();

                        *self.latest_release.lock().await =
                            Some((remote_version.clone(), asset, release.html_url.clone()));

                        Self::emit_status(
                            &app,
                            "UPDATE_AVAILABLE",
                            Some(UpdateAvailablePayload {
                                version: remote_version,
                                release_notes: release.body,
                                url: release.html_url,
                            }),
                        );
                    } else {
                        Self::emit_status::<serde_json::Value>(&app, "UPDATE_NOT_AVAILABLE", None);
                    }
                }
            }
            Ok(res) => {
                Self::emit_status(
                    &app,
                    "UPDATE_ERROR",
                    Some(format!("GitHub API HTTP {}", res.status())),
                );
            }
            Err(e) => {
                Self::emit_status(&app, "UPDATE_ERROR", Some(e.to_string()));
            }
        }
    }

    pub async fn download_update(&self, app: AppHandle) {
        let release_info = self.latest_release.lock().await.clone();
        let Some((version, maybe_asset, _html_url)) = release_info else {
            Self::emit_status(&app, "UPDATE_ERROR", Some("Güncelleme bilgisi bulunamadı."));
            return;
        };

        let Some(asset) = maybe_asset else {
            Self::emit_status(
                &app,
                "UPDATE_ERROR",
                Some("Kurulum dosyası (.exe) bulunamadı."),
            );
            return;
        };

        let client = reqwest::Client::builder()
            .user_agent("GameTracker-Updater")
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        let Ok(mut res) = client.get(&asset.browser_download_url).send().await else {
            Self::emit_status(&app, "UPDATE_ERROR", Some("İndirme başlatılamadı."));
            return;
        };

        let total_size = res.content_length().or(asset.size).unwrap_or(0);
        let target_path = std::env::temp_dir().join(&asset.name);

        let Ok(mut file) = tokio::fs::File::create(&target_path).await else {
            Self::emit_status(&app, "UPDATE_ERROR", Some("Geçici dosya oluşturulamadı."));
            return;
        };

        let mut downloaded: u64 = 0;
        let mut last_percent: i64 = -1;

        while let Ok(Some(chunk)) = res.chunk().await {
            if file.write_all(&chunk).await.is_err() {
                Self::emit_status(&app, "UPDATE_ERROR", Some("Dosya yazma hatası."));
                return;
            }
            downloaded += chunk.len() as u64;
            if total_size > 0 {
                let pct = ((downloaded as f64 / total_size as f64) * 100.0).min(100.0);
                let pct_int = pct.round() as i64;
                if pct_int != last_percent {
                    last_percent = pct_int;
                    Self::emit_status(
                        &app,
                        "DOWNLOAD_PROGRESS",
                        Some(DownloadProgressPayload { percent: pct }),
                    );
                }
            }
        }

        let _ = file.flush().await;
        *self.downloaded_installer.lock().await = Some(target_path);

        Self::emit_status(
            &app,
            "UPDATE_DOWNLOADED",
            Some(UpdateDownloadedPayload { version }),
        );
    }

    pub async fn install_update(&self, app: AppHandle) {
        if let Some(path) = self.downloaded_installer.lock().await.clone() {
            let is_msi = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("msi"))
                .unwrap_or(false);

            let spawned = if is_msi {
                std::process::Command::new("msiexec")
                    .arg("/i")
                    .arg(&path)
                    .spawn()
                    .is_ok()
            } else {
                std::process::Command::new(&path).spawn().is_ok()
            };

            if spawned {
                app.exit(0);
            }
        }
    }
}
