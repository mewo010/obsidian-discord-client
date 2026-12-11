#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

mod gateway;

use tauri::State;
use tokio::sync::{Mutex, RwLock};

use obsidian_discord_client::api::DiscordApi;
use obsidian_discord_client::config;
use obsidian_discord_client::models::{Channel, Guild, Message, User};
use obsidian_discord_client::secret;

#[derive(Default)]
struct AppState {
    api: RwLock<Option<DiscordApi>>,
    token: RwLock<Option<String>>,
    user: RwLock<Option<User>>,
    gateway: Mutex<Option<gateway::GatewayHandle>>,
}

impl AppState {
    async fn api(&self) -> Result<DiscordApi, String> {
        self.api
            .read()
            .await
            .clone()
            .ok_or_else(|| "You are not signed in.".to_string())
    }

    async fn set_session(&self, api: DiscordApi, token: String, user: User) {
        *self.api.write().await = Some(api);
        *self.token.write().await = Some(token);
        *self.user.write().await = Some(user);
    }

    async fn clear_session(&self) {
        let handle = self.gateway.lock().await.take();
        if let Some(handle) = handle {
            handle.stop();
        }
        *self.api.write().await = None;
        *self.token.write().await = None;
        *self.user.write().await = None;
    }
}

fn build_api(token: &str) -> Result<DiscordApi, String> {
    let client_uuid = config::client_uuid()?;
    DiscordApi::new(token, &client_uuid).map_err(|error| error.user_message())
}

#[tauri::command]
async fn save_token(state: State<'_, AppState>, token: String) -> Result<User, String> {
    let token = token.trim().to_string();
    if token.is_empty() {
        return Err("The token is empty.".to_string());
    }
    let api = build_api(&token)?;
    let user = api.get_me().await.map_err(|error| error.user_message())?;
    secret::save_token(secret::DEFAULT_ACCOUNT, &token)?;
    let _ = secret::remember_account(secret::DEFAULT_ACCOUNT, &user.display_name());
    state.set_session(api, token, user.clone()).await;
    Ok(user)
}

#[tauri::command]
async fn load_session(state: State<'_, AppState>) -> Result<Option<User>, String> {
    let stored = match secret::load_token(secret::DEFAULT_ACCOUNT)? {
        Some(token) if !token.trim().is_empty() => token,
        _ => return Ok(None),
    };

    let api = build_api(&stored)?;
    match api.get_me().await {
        Ok(user) => {
            state.set_session(api, stored, user.clone()).await;
            Ok(Some(user))
        }
        Err(obsidian_discord_client::api::ApiError::Unauthorized) => {
            let _ = secret::delete_token(secret::DEFAULT_ACCOUNT);
            Ok(None)
        }
        Err(error) => Err(error.user_message()),
    }
}

#[tauri::command]
async fn logout(state: State<'_, AppState>) -> Result<(), String> {
    secret::delete_token(secret::DEFAULT_ACCOUNT)?;
    state.clear_session().await;
    Ok(())
}

#[tauri::command]
async fn start_gateway(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let token = state
        .token
        .read()
        .await
        .clone()
        .ok_or_else(|| "You are not signed in.".to_string())?;
    let mut guard = state.gateway.lock().await;
    if guard.is_some() {
        return Ok(());
    }
    *guard = Some(gateway::GatewayHandle::spawn(app, token));
    Ok(())
}

#[tauri::command]
async fn get_guilds(state: State<'_, AppState>) -> Result<Vec<Guild>, String> {
    let api = state.api().await?;
    api.get_guilds().await.map_err(|error| error.user_message())
}

#[tauri::command]
async fn get_guild_channels(
    state: State<'_, AppState>,
    guild_id: String,
) -> Result<Vec<Channel>, String> {
    let api = state.api().await?;
    api.get_guild_channels(&guild_id)
        .await
        .map_err(|error| error.user_message())
}

#[tauri::command]
async fn get_dms(state: State<'_, AppState>) -> Result<Vec<Channel>, String> {
    let api = state.api().await?;
    api.get_private_channels()
        .await
        .map_err(|error| error.user_message())
}

#[tauri::command]
async fn get_messages(
    state: State<'_, AppState>,
    channel_id: String,
    before: Option<String>,
    limit: Option<u8>,
) -> Result<Vec<Message>, String> {
    let api = state.api().await?;
    api.get_messages(&channel_id, before.as_deref(), limit.unwrap_or(50))
        .await
        .map_err(|error| error.user_message())
}

#[tauri::command]
async fn send_message(
    state: State<'_, AppState>,
    channel_id: String,
    content: String,
    reply_to: Option<String>,
) -> Result<Message, String> {
    let content = content.trim_end().to_string();
    if content.is_empty() {
        return Err("Cannot send an empty message.".to_string());
    }
    let api = state.api().await?;
    api.send_message(&channel_id, &content, reply_to.as_deref())
        .await
        .map_err(|error| error.user_message())
}

#[tauri::command]
fn window_minimize(window: tauri::WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|error| error.to_string())
}

#[tauri::command]
fn window_toggle_maximize(window: tauri::WebviewWindow) -> Result<(), String> {
    let maximized = window.is_maximized().unwrap_or(false);
    if maximized {
        window.unmaximize().map_err(|error| error.to_string())
    } else {
        window.maximize().map_err(|error| error.to_string())
    }
}

#[tauri::command]
fn window_close(window: tauri::WebviewWindow) -> Result<(), String> {
    window.close().map_err(|error| error.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            save_token,
            load_session,
            logout,
            start_gateway,
            get_guilds,
            get_guild_channels,
            get_dms,
            get_messages,
            send_message,
            window_minimize,
            window_toggle_maximize,
            window_close
        ])
        .run(tauri::generate_context!())
        .expect("the Obsidian window could not start");
}
