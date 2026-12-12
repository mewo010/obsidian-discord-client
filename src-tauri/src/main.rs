#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

mod gateway;

use serde::Deserialize;
use tauri::{Emitter, State};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::{Mutex, RwLock};

use obsidian_discord_client::api::DiscordApi;
use obsidian_discord_client::config;
use obsidian_discord_client::models::{Channel, Guild, Member, Message, Relationship, User};
use obsidian_discord_client::secret;
use obsidian_discord_client::upload::{
    base64_decode, check_upload_size, file_name_from_path, guess_content_type, UploadPart,
};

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

/* ---------------- session ---------------- */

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

/* ---------------- reading ---------------- */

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
async fn get_guild_members(
    state: State<'_, AppState>,
    guild_id: String,
    limit: Option<u16>,
) -> Result<Vec<Member>, String> {
    let api = state.api().await?;
    api.get_guild_members(&guild_id, limit.unwrap_or(100))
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
async fn get_relationships(state: State<'_, AppState>) -> Result<Vec<Relationship>, String> {
    let api = state.api().await?;
    api.get_relationships()
        .await
        .map_err(|error| error.user_message())
}

#[tauri::command]
async fn add_friend(state: State<'_, AppState>, username: String) -> Result<Relationship, String> {
    let username = username.trim().to_string();
    if username.is_empty() {
        return Err("Type a Discord username first.".to_string());
    }
    let api = state.api().await?;
    api.add_friend(&username)
        .await
        .map_err(|error| error.user_message())
}

/* ---------------- writing ---------------- */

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
async fn edit_message(
    state: State<'_, AppState>,
    channel_id: String,
    message_id: String,
    content: String,
) -> Result<Message, String> {
    let content = content.trim_end().to_string();
    if content.is_empty() {
        return Err("A message cannot be empty. Delete it instead.".to_string());
    }
    let api = state.api().await?;
    api.edit_message(&channel_id, &message_id, &content)
        .await
        .map_err(|error| error.user_message())
}

#[tauri::command]
async fn delete_message(
    state: State<'_, AppState>,
    channel_id: String,
    message_id: String,
) -> Result<(), String> {
    let api = state.api().await?;
    api.delete_message(&channel_id, &message_id)
        .await
        .map_err(|error| error.user_message())
}

#[tauri::command]
async fn add_reaction(
    state: State<'_, AppState>,
    channel_id: String,
    message_id: String,
    emoji: String,
) -> Result<(), String> {
    let api = state.api().await?;
    api.add_reaction(&channel_id, &message_id, &emoji)
        .await
        .map_err(|error| error.user_message())
}

#[tauri::command]
async fn remove_reaction(
    state: State<'_, AppState>,
    channel_id: String,
    message_id: String,
    emoji: String,
) -> Result<(), String> {
    let api = state.api().await?;
    api.remove_reaction(&channel_id, &message_id, &emoji)
        .await
        .map_err(|error| error.user_message())
}

#[derive(Debug, Deserialize)]
struct UploadInput {
    filename: String,
    /// Base64 of the file bytes, from the webview file picker.
    data: String,
}

async fn upload_parts(
    app: &tauri::AppHandle,
    state: &State<'_, AppState>,
    channel_id: String,
    parts: Vec<UploadPart>,
    content: String,
    reply_to: Option<String>,
) -> Result<Message, String> {
    if parts.is_empty() {
        return Err("Choose a file first.".to_string());
    }
    for part in &parts {
        check_upload_size(part.bytes.len() as u64)?;
    }
    let api = state.api().await?;
    let app = app.clone();
    let progress = move |sent: u64, total: u64| {
        let _ = app.emit(
            "upload:progress",
            serde_json::json!({ "sent": sent, "total": total }),
        );
    };
    api.upload_attachment(
        &channel_id,
        parts,
        content.trim_end(),
        reply_to.as_deref(),
        progress,
    )
    .await
    .map_err(|error| error.user_message())
}

#[tauri::command]
async fn upload_files(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    channel_id: String,
    files: Vec<UploadInput>,
    content: String,
    reply_to: Option<String>,
) -> Result<Message, String> {
    let mut parts = Vec::with_capacity(files.len());
    for file in files {
        let bytes = base64_decode(&file.data)?;
        let filename = if file.filename.trim().is_empty() {
            "upload.bin".to_string()
        } else {
            file.filename.clone()
        };
        parts.push(UploadPart {
            content_type: guess_content_type(&filename).to_string(),
            filename,
            bytes,
        });
    }
    upload_parts(&app, &state, channel_id, parts, content, reply_to).await
}

#[tauri::command]
async fn upload_paths(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    channel_id: String,
    paths: Vec<String>,
    content: String,
    reply_to: Option<String>,
) -> Result<Message, String> {
    if paths.is_empty() {
        return Err("No files were dropped.".to_string());
    }
    let mut parts = Vec::with_capacity(paths.len());
    for path in paths {
        let filename = file_name_from_path(&path);
        let bytes = tokio::fs::read(&path)
            .await
            .map_err(|error| format!("Could not read {filename}: {error}"))?;
        check_upload_size(bytes.len() as u64)?;
        parts.push(UploadPart {
            content_type: guess_content_type(&filename).to_string(),
            filename,
            bytes,
        });
    }
    upload_parts(&app, &state, channel_id, parts, content, reply_to).await
}

/* ---------------- window and links ---------------- */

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

#[tauri::command]
fn open_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return Err("Only web links can be opened.".to_string());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| error.to_string())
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
            get_guild_members,
            get_dms,
            get_messages,
            get_relationships,
            add_friend,
            send_message,
            edit_message,
            delete_message,
            add_reaction,
            remove_reaction,
            upload_files,
            upload_paths,
            window_minimize,
            window_toggle_maximize,
            window_close,
            open_url
        ])
        .run(tauri::generate_context!())
        .expect("the Obsidian window could not start");
}
