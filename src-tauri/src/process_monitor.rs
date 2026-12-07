use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameEntry {
    pub name: Option<String>,
    pub process_name: Option<String>,
}

#[derive(Debug, Clone)]
pub struct RunningGame {
    pub game_name: String,
    pub process_name: String,
}

pub struct ProcessMonitor {
    system: System,
    pub game_processes: HashMap<String, Vec<String>>,
}

impl ProcessMonitor {
    pub fn new() -> Self {
        Self {
            system: System::new(),
            game_processes: HashMap::new(),
        }
    }

    pub fn update_game_processes(&mut self, db_games: Vec<GameEntry>) {
        for game in &db_games {
            if let (Some(name), Some(proc_name)) = (&game.name, &game.process_name) {
                if name.trim().is_empty() || proc_name.trim().is_empty() {
                    continue;
                }
                let exes: Vec<String> = proc_name
                    .split(',')
                    .map(|e| e.trim().to_string())
                    .filter(|e| !e.is_empty())
                    .collect();

                let entry = self.game_processes.entry(name.clone()).or_default();
                for exe in exes {
                    if !entry.contains(&exe) {
                        entry.push(exe);
                    }
                }
            }
        }
        log::info!(
            "[ProcessMonitor] Updated game list with {} games",
            db_games.len()
        );
    }

    fn normalize(s: &str) -> String {
        s.trim().to_lowercase()
    }

    pub fn get_running_processes(&mut self) -> HashSet<String> {
        self.system
            .refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::new());

        let mut running = HashSet::new();
        for process in self.system.processes().values() {
            let name = Self::normalize(&process.name().to_string_lossy());
            if !name.is_empty() {
                if !name.ends_with(".exe") {
                    running.insert(format!("{}.exe", name));
                } else {
                    running.insert(name.trim_end_matches(".exe").to_string());
                }
                running.insert(name);
            }

            if let Some(exe_path) = process.exe() {
                if let Some(file_name) = exe_path.file_name() {
                    let fname = Self::normalize(&file_name.to_string_lossy());
                    if !fname.is_empty() {
                        running.insert(fname);
                    }
                }
            }
        }
        running
    }

    pub fn get_running_game_process(&mut self) -> Option<RunningGame> {
        if self.game_processes.is_empty() {
            return None;
        }
        let running = self.get_running_processes();

        for (game_name, exe_list) in &self.game_processes {
            for target_exe in exe_list {
                let norm = Self::normalize(target_exe);
                let norm_no_ext = norm.trim_end_matches(".exe");
                if running.contains(&norm) || running.contains(norm_no_ext) {
                    return Some(RunningGame {
                        game_name: game_name.clone(),
                        process_name: target_exe.clone(),
                    });
                }
            }
        }
        None
    }

    pub fn is_admin() -> bool {
        #[cfg(target_os = "windows")]
        {
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            std::process::Command::new("net")
                .arg("session")
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false)
        }
        #[cfg(not(target_os = "windows"))]
        {
            false
        }
    }
}
