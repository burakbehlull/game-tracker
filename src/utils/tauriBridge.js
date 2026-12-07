import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export function initTauriBridge() {
  if (typeof window === 'undefined') return;
  if (!window.__TAURI_INTERNALS__ || window.electronAPI) return;

  window.electronAPI = {
    // Authentication
    setAuthToken: (token) => invoke('set_auth_token', { token }),
    logout: () => invoke('logout'),

    // Game Sessions
    getCurrentGame: () => invoke('get_current_game'),
    checkAdminStatus: () => invoke('check_admin_status'),
    setSessionLimit: (minutes) => invoke('set_session_limit', { minutes }),
    setDiscordRPC: (enabled) => invoke('set_discord_rpc', { enabled }),
    setHealthNotifications: (enabled) => invoke('set_health_notifications', { enabled }),
    setUserSettings: (settings) => invoke('set_user_settings', { settings }),
    getSupportedGames: () => invoke('get_supported_games'),

    // Window Controls
    minimizeWindow: () => invoke('minimize_window'),
    maximizeWindow: () => invoke('maximize_window'),
    closeWindow: () => invoke('close_window'),
    setBackgroundTracking: (settings) => invoke('set_background_tracking', { settings }),
    getBackgroundTracking: () => invoke('get_background_tracking'),

    // Updates
    getAppStatus: () => invoke('get_app_status'),
    onUpdateMessage: (callback) => {
      listen('update-status', (event) => callback(event.payload));
    },
    startUpdateDownload: () => invoke('start_update_download'),
    installUpdate: () => invoke('install_update'),

    // Events
    onForceLogout: (callback) => {
      listen('force-logout', () => callback());
    },

    // Library Actions
    selectGameExe: () => invoke('select_game_exe'),
    launchGame: (exePath) => invoke('launch_game', { exePath }),
  };
}
