# Changelog

All notable changes and release notes for **Game Tracker** are documented in this file.

## [Unreleased]

- Upcoming features and fixes for the next release will be listed here.

---

## [v1.6.3] - 2026.12.8

- **Email Verification & Password Reset Security:** Re-enabled 6-digit email verification on registration, fixed production/local password reset links, and hardened token/code hashing, expiration, attempt limits, and TLS verification.
- **Settings App Status Tab:** Added `App Durumu` tab in Settings to display current/latest versions and trigger in-app updates.
- **Cyber-Gaming UI Polish:** Added `framer-motion` UI primitives (`SpotlightCard`, `NumberTicker`, `ShimmerButton`) and cyber-gaming theme colors without altering existing layouts.

---

## [v1.6.2] - 2026.12.7

- **Production API & Tauri CORS Fix:** Desktop builds now default to the production API URL and allow `http://tauri.localhost` / `https://tauri.localhost` origins.
- **GitHub Actions Env Injection:** Added public `VITE_*` variables to the release workflow build steps.
- **Auth UI Navigation:** Added a back button (`Geri`) to Login and Register screens.

---

## [v1.6.1] - 2026.12.7

- Release automation and MSI + NSIS installer publishing via GitHub Actions.

---

## [v1.6.0] - 2026.12.7

Desktop application migrated from **Electron** to **Tauri v2 + Rust**.

### Native Rust Backend & Performance
- **In-Memory Process Monitoring:** Replaced periodic PowerShell/`tasklist` spawning with `sysinfo` in Rust for fast, low-overhead game detection.
- **Background Tracker & API Sync:** Implemented `tokio`-based game tracking loop, 10s heartbeat, presence sync, session limits (10m/2m warnings and auto-close), and health reminders (2h, 6h/day, 03:00).
- **Discord Rich Presence:** Native `discord-rich-presence` integration for live game and idle status.

### Desktop Shell & Auto-Updates
- **System Tray & Window Controls:** Frameless custom title bar, minimize/close to tray, single-instance lock, and Windows autostart support.
- **Library & Updater:** Native `.exe` file picker, game launcher, and GitHub Releases auto-update checker (`~12.5 MiB` NSIS installer).
