use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::{Client, Method, StatusCode};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use tokio::sync::Mutex;

use crate::models::{Channel, DiscordErrorBody, Guild, Member, Message, Relationship, User};
use crate::upload::{multipart_file_header, multipart_head, multipart_tail, UploadPart};

const API_BASE: &str = "https://discord.com/api/v10";
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAX_429_RETRIES: u32 = 3;
const MAX_NETWORK_RETRIES: u32 = 1;

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("You are being rate limited. Try again in {retry_after:.1} s.")]
    RateLimited { retry_after: f64, global: bool },
    #[error("Discord rejected the token. Check that you copied all of it.")]
    Unauthorized,
    #[error("Discord says: {message}")]
    Discord {
        status: u16,
        code: Option<i64>,
        message: String,
    },
    #[error("Network error: {0}")]
    Network(String),
    #[error("Could not read Discord's response: {0}")]
    Parse(String),
    #[error("Request failed: {0}")]
    Http(String),
}

impl ApiError {
    pub fn user_message(&self) -> String {
        match self {
            ApiError::RateLimited {
                retry_after,
                global: true,
            } => format!(
                "Discord is rate limiting the whole account. Try again in {retry_after:.0} s."
            ),
            other => other.to_string(),
        }
    }
}

#[derive(Debug, Default)]
pub struct BucketState {
    pub remaining: Option<u32>,
    pub reset_after: f64,
    pub bucket: Option<String>,
    pub blocked_until: Option<Instant>,
}

struct Inner {
    http: Client,
    token: String,
    /// One lock per rate-limit bucket. The map lock is only held for lookups.
    buckets: Mutex<HashMap<String, Arc<Mutex<BucketState>>>>,
}

#[derive(Clone)]
pub struct DiscordApi {
    inner: Arc<Inner>,
}

impl DiscordApi {
    pub fn new(token: &str, client_uuid: &str) -> Result<Self, ApiError> {
        let token = token.trim().to_string();
        if token.is_empty() {
            return Err(ApiError::Unauthorized);
        }
        HeaderValue::from_str(&token).map_err(|_| ApiError::Unauthorized)?;

        let timezone = std::env::var("TZ")
            .ok()
            .filter(|value| !value.trim().is_empty())
            .unwrap_or_else(|| "UTC".to_string());

        let mut headers = HeaderMap::new();
        headers.insert(
            reqwest::header::USER_AGENT,
            HeaderValue::from_static(USER_AGENT),
        );
        headers.insert(
            reqwest::header::ACCEPT_LANGUAGE,
            HeaderValue::from_static("en-US,en;q=0.9"),
        );
        headers.insert(
            reqwest::header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        headers.insert(
            reqwest::header::ORIGIN,
            HeaderValue::from_static("https://discord.com"),
        );
        headers.insert(
            HeaderName::from_static("x-discord-locale"),
            HeaderValue::from_static("en-US"),
        );
        headers.insert(
            HeaderName::from_static("x-discord-timezone"),
            HeaderValue::from_str(&timezone).unwrap_or_else(|_| HeaderValue::from_static("UTC")),
        );
        let super_properties = base64_encode(super_properties(client_uuid).to_string().as_bytes());
        headers.insert(
            HeaderName::from_static("x-super-properties"),
            HeaderValue::from_str(&super_properties).map_err(|e| ApiError::Http(e.to_string()))?,
        );

        let http = Client::builder()
            .default_headers(headers)
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|e| ApiError::Http(e.to_string()))?;

        Ok(Self {
            inner: Arc::new(Inner {
                http,
                token,
                buckets: Mutex::new(HashMap::new()),
            }),
        })
    }

    async fn bucket(&self, key: &str) -> Arc<Mutex<BucketState>> {
        let mut map = self.inner.buckets.lock().await;
        map.entry(key.to_string())
            .or_insert_with(|| Arc::new(Mutex::new(BucketState::default())))
            .clone()
    }

    async fn send(
        &self,
        method: Method,
        route: &str,
        path: &str,
        body: Option<Value>,
    ) -> Result<Value, ApiError> {
        let url = format!("{API_BASE}{path}");
        let key = bucket_key(&method, route);
        let bucket = self.bucket(&key).await;
        let mut rate_limit_attempts = 0u32;
        let mut network_attempts = 0u32;

        loop {
            // Hold the bucket lock for the whole request. Requests for the same
            // route wait in line; other routes keep their own lock.
            let mut state = bucket.lock().await;
            if let Some(until) = state.blocked_until {
                let now = Instant::now();
                if until > now {
                    tokio::time::sleep(until - now).await;
                }
                state.blocked_until = None;
            }

            // Small jittered spacing so a burst never starts at the same instant.
            tokio::time::sleep(Duration::from_secs_f64(rand::random::<f64>() * 0.03)).await;

            let mut request = self
                .inner
                .http
                .request(method.clone(), &url)
                .header(reqwest::header::AUTHORIZATION, &self.inner.token);
            if let Some(payload) = &body {
                request = request.json(payload);
            }

            let response = match request.send().await {
                Ok(response) => response,
                Err(error) => {
                    network_attempts += 1;
                    if network_attempts <= MAX_NETWORK_RETRIES {
                        tokio::time::sleep(Duration::from_millis(400)).await;
                        continue;
                    }
                    return Err(ApiError::Network(error.to_string()));
                }
            };

            let status = response.status();
            let headers = response.headers().clone();
            update_bucket(&mut state, &headers);

            if status == StatusCode::TOO_MANY_REQUESTS {
                let body_text = response.text().await.unwrap_or_default();
                let retry_after = parse_retry_after(&headers, &body_text);
                let global = is_global_limit(&headers, &body_text);
                rate_limit_attempts += 1;
                if rate_limit_attempts >= MAX_429_RETRIES {
                    return Err(ApiError::RateLimited {
                        retry_after,
                        global,
                    });
                }
                let wait = (retry_after + rand::random::<f64>() * 0.5).clamp(0.1, 65.0);
                tokio::time::sleep(Duration::from_secs_f64(wait)).await;
                continue;
            }

            let bytes = match response.bytes().await {
                Ok(bytes) => bytes,
                Err(error) => return Err(ApiError::Network(error.to_string())),
            };

            if !status.is_success() {
                return Err(error_from_body(status, &bytes));
            }

            if status == StatusCode::NO_CONTENT || bytes.is_empty() {
                return Ok(Value::Null);
            }

            return serde_json::from_slice::<Value>(&bytes)
                .map_err(|e| ApiError::Parse(e.to_string()));
        }
    }

    async fn send_json<T: DeserializeOwned>(
        &self,
        method: Method,
        route: &str,
        path: &str,
        body: Option<Value>,
    ) -> Result<T, ApiError> {
        let value = self.send(method, route, path, body).await?;
        serde_json::from_value(value).map_err(|e| ApiError::Parse(e.to_string()))
    }

    pub async fn get_me(&self) -> Result<User, ApiError> {
        self.send_json(Method::GET, "GET /users/@me", "/users/@me", None)
            .await
    }

    pub async fn get_guilds(&self) -> Result<Vec<Guild>, ApiError> {
        self.send_json(
            Method::GET,
            "GET /users/@me/guilds",
            "/users/@me/guilds",
            None,
        )
        .await
    }

    pub async fn get_guild_channels(&self, guild_id: &str) -> Result<Vec<Channel>, ApiError> {
        let path = format!("/guilds/{}/channels", urlencoding::encode(guild_id));
        self.send_json(Method::GET, "GET /guilds/{guild_id}/channels", &path, None)
            .await
    }

    pub async fn get_private_channels(&self) -> Result<Vec<Channel>, ApiError> {
        self.send_json(
            Method::GET,
            "/users/@me/channels",
            "/users/@me/channels",
            None,
        )
        .await
    }

    pub async fn get_messages(
        &self,
        channel_id: &str,
        before: Option<&str>,
        limit: u8,
    ) -> Result<Vec<Message>, ApiError> {
        let limit = limit.clamp(1, 100);
        let mut path = format!(
            "/channels/{}/messages?limit={}",
            urlencoding::encode(channel_id),
            limit
        );
        if let Some(before) = before {
            path.push_str(&format!("&before={}", urlencoding::encode(before)));
        }
        self.send_json(
            Method::GET,
            "GET /channels/{channel_id}/messages",
            &path,
            None,
        )
        .await
    }

    pub async fn send_message(
        &self,
        channel_id: &str,
        content: &str,
        reply_to: Option<&str>,
    ) -> Result<Message, ApiError> {
        let nonce = uuid::Uuid::new_v4().to_string();
        let mut body = json!({
            "content": content,
            "nonce": nonce,
            "tts": false,
        });
        if let Some(reply_id) = reply_to {
            body["message_reference"] = json!({
                "message_id": reply_id,
                "channel_id": channel_id,
                "fail_if_not_exists": false,
            });
        }
        let path = format!("/channels/{}/messages", urlencoding::encode(channel_id));
        self.send_json(
            Method::POST,
            "POST /channels/{channel_id}/messages",
            &path,
            Some(body),
        )
        .await
    }

    pub async fn get_user(&self, user_id: &str) -> Result<User, ApiError> {
        let path = format!("/users/{}", urlencoding::encode(user_id));
        self.send_json(Method::GET, "GET /users/{user_id}", &path, None)
            .await
    }

    pub async fn get_guild_members(
        &self,
        guild_id: &str,
        limit: u16,
    ) -> Result<Vec<Member>, ApiError> {
        let limit = limit.clamp(1, 1000);
        let path = format!(
            "/guilds/{}/members?limit={}",
            urlencoding::encode(guild_id),
            limit
        );
        self.send_json(Method::GET, "GET /guilds/{guild_id}/members", &path, None)
            .await
    }

    pub async fn get_relationships(&self) -> Result<Vec<Relationship>, ApiError> {
        self.send_json(
            Method::GET,
            "GET /users/@me/relationships",
            "/users/@me/relationships",
            None,
        )
        .await
    }

    pub async fn add_friend(&self, username: &str) -> Result<Relationship, ApiError> {
        self.send_json(
            Method::POST,
            "POST /users/@me/relationships",
            "/users/@me/relationships",
            Some(json!({ "username": username })),
        )
        .await
    }

    pub async fn edit_message(
        &self,
        channel_id: &str,
        message_id: &str,
        content: &str,
    ) -> Result<Message, ApiError> {
        let path = format!(
            "/channels/{}/messages/{}",
            urlencoding::encode(channel_id),
            urlencoding::encode(message_id)
        );
        self.send_json(
            Method::PATCH,
            "PATCH /channels/{channel_id}/messages/{message_id}",
            &path,
            Some(json!({ "content": content })),
        )
        .await
    }

    pub async fn delete_message(&self, channel_id: &str, message_id: &str) -> Result<(), ApiError> {
        let path = format!(
            "/channels/{}/messages/{}",
            urlencoding::encode(channel_id),
            urlencoding::encode(message_id)
        );
        self.send(
            Method::DELETE,
            "DELETE /channels/{channel_id}/messages/{message_id}",
            &path,
            None,
        )
        .await?;
        Ok(())
    }

    pub async fn add_reaction(
        &self,
        channel_id: &str,
        message_id: &str,
        emoji: &str,
    ) -> Result<(), ApiError> {
        self.reaction_request(Method::PUT, channel_id, message_id, emoji)
            .await
    }

    pub async fn remove_reaction(
        &self,
        channel_id: &str,
        message_id: &str,
        emoji: &str,
    ) -> Result<(), ApiError> {
        self.reaction_request(Method::DELETE, channel_id, message_id, emoji)
            .await
    }

    async fn reaction_request(
        &self,
        method: Method,
        channel_id: &str,
        message_id: &str,
        emoji: &str,
    ) -> Result<(), ApiError> {
        let path = format!(
            "/channels/{}/messages/{}/reactions/{}/@me",
            urlencoding::encode(channel_id),
            urlencoding::encode(message_id),
            reaction_emoji_param(emoji)
        );
        let route = if method == Method::PUT {
            "PUT /channels/{channel_id}/messages/{message_id}/reactions/{emoji}/@me"
        } else {
            "DELETE /channels/{channel_id}/messages/{message_id}/reactions/{emoji}/@me"
        };
        self.send(method, route, &path, None).await?;
        Ok(())
    }

    /// Uploads one or more files in one multipart message. `progress` is
    /// called with (sent, total) bytes while the body streams out.
    pub async fn upload_attachment<F>(
        &self,
        channel_id: &str,
        parts: Vec<UploadPart>,
        content: &str,
        reply_to: Option<&str>,
        progress: F,
    ) -> Result<Message, ApiError>
    where
        F: Fn(u64, u64) + Send + Sync + 'static,
    {
        let mut payload = json!({
            "content": content,
            "tts": false,
        });
        if let Some(reply_id) = reply_to {
            payload["message_reference"] = json!({
                "message_id": reply_id,
                "channel_id": channel_id,
                "fail_if_not_exists": false,
            });
        }
        let payload_json = payload.to_string();
        let boundary = format!("obsidian{}", uuid::Uuid::new_v4().simple());
        let tail = multipart_tail(&boundary);
        let file_bytes: usize = parts.iter().map(|part| part.bytes.len()).sum();
        let mut body = Vec::with_capacity(file_bytes + tail.len() + 512);
        body.extend_from_slice(&multipart_head(&boundary, &payload_json));
        for (index, part) in parts.iter().enumerate() {
            body.extend_from_slice(&multipart_file_header(
                &boundary,
                index,
                &part.filename,
                &part.content_type,
            ));
            body.extend_from_slice(&part.bytes);
        }
        body.extend_from_slice(&tail);

        let body = Arc::new(body);
        let progress = Arc::new(progress);
        let url = format!(
            "{API_BASE}/channels/{}/messages",
            urlencoding::encode(channel_id)
        );
        let key = bucket_key(&Method::POST, "POST /channels/{channel_id}/messages");
        let bucket = self.bucket(&key).await;
        let mut rate_limit_attempts = 0u32;

        loop {
            let mut state = bucket.lock().await;
            if let Some(until) = state.blocked_until {
                let now = Instant::now();
                if until > now {
                    tokio::time::sleep(until - now).await;
                }
                state.blocked_until = None;
            }

            let stream = {
                let body = body.clone();
                let progress = progress.clone();
                futures_util::stream::unfold(0usize, move |offset| {
                    let body = body.clone();
                    let progress = progress.clone();
                    async move {
                        if offset >= body.len() {
                            return None;
                        }
                        let end = (offset + 64 * 1024).min(body.len());
                        progress(end as u64, body.len() as u64);
                        let chunk = body[offset..end].to_vec();
                        Some((Ok::<Vec<u8>, std::io::Error>(chunk), end))
                    }
                })
            };

            let request = self
                .inner
                .http
                .post(&url)
                .header(reqwest::header::AUTHORIZATION, &self.inner.token)
                .header(
                    reqwest::header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .header(reqwest::header::CONTENT_LENGTH, body.len())
                .body(reqwest::Body::wrap_stream(stream));

            let response = match request.send().await {
                Ok(response) => response,
                Err(error) => return Err(ApiError::Network(error.to_string())),
            };

            let status = response.status();
            let headers = response.headers().clone();
            update_bucket(&mut state, &headers);
            let bytes = match response.bytes().await {
                Ok(bytes) => bytes,
                Err(error) => return Err(ApiError::Network(error.to_string())),
            };

            if status == StatusCode::TOO_MANY_REQUESTS {
                let body_text = String::from_utf8_lossy(&bytes).to_string();
                let retry_after = parse_retry_after(&headers, &body_text);
                let global = is_global_limit(&headers, &body_text);
                rate_limit_attempts += 1;
                if !should_retry_429(rate_limit_attempts) {
                    return Err(ApiError::RateLimited {
                        retry_after,
                        global,
                    });
                }
                let wait = (retry_after + rand::random::<f64>() * 0.5).clamp(0.1, 65.0);
                tokio::time::sleep(Duration::from_secs_f64(wait)).await;
                continue;
            }

            if !status.is_success() {
                return Err(error_from_body(status, &bytes));
            }

            return serde_json::from_slice::<Message>(&bytes)
                .map_err(|error| ApiError::Parse(error.to_string()));
        }
    }
}

/// Emoji path segment for a reaction route. Custom emojis keep their
/// `name:id` colon; unicode emojis are percent encoded.
pub fn reaction_emoji_param(emoji: &str) -> String {
    if emoji.contains(':') {
        emoji.to_string()
    } else {
        urlencoding::encode(emoji).to_string()
    }
}

/// Bucket key: method plus the route template, with every major parameter removed.
pub fn bucket_key(method: &Method, route: &str) -> String {
    let mut parts: Vec<String> = Vec::new();
    for segment in route.trim_start_matches('/').split('/') {
        let is_template = segment.starts_with('{') && segment.ends_with('}');
        let is_snowflake = !segment.is_empty() && segment.chars().all(|c| c.is_ascii_digit());
        if is_template || is_snowflake {
            parts.push("{id}".to_string());
        } else {
            parts.push(segment.to_string());
        }
    }
    format!("{} /{}", method.as_str(), parts.join("/"))
}

fn header_f64(headers: &HeaderMap, name: &str) -> Option<f64> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.trim().parse::<f64>().ok())
}

fn update_bucket(state: &mut BucketState, headers: &HeaderMap) {
    if let Some(remaining) = header_f64(headers, "x-ratelimit-remaining") {
        state.remaining = Some(remaining.max(0.0) as u32);
    }
    if let Some(reset_after) = header_f64(headers, "x-ratelimit-reset-after") {
        state.reset_after = reset_after.max(0.0);
        if state.remaining == Some(0) {
            state.blocked_until = Some(Instant::now() + Duration::from_secs_f64(state.reset_after));
        }
    }
    if let Some(bucket) = headers
        .get("x-ratelimit-bucket")
        .and_then(|value| value.to_str().ok())
    {
        state.bucket = Some(bucket.to_string());
    }
}

/// Reads the wait time from the headers first, then from the JSON body.
pub fn parse_retry_after(headers: &HeaderMap, body: &str) -> f64 {
    if let Some(value) = header_f64(headers, "retry-after") {
        return value.max(0.0);
    }
    if let Some(value) = header_f64(headers, "x-ratelimit-reset-after") {
        return value.max(0.0);
    }
    if let Ok(error) = serde_json::from_str::<DiscordErrorBody>(body) {
        if let Some(retry_after) = error.retry_after {
            return retry_after.max(0.0);
        }
    }
    1.0
}

fn is_global_limit(headers: &HeaderMap, body: &str) -> bool {
    if let Some(value) = headers
        .get("x-ratelimit-global")
        .and_then(|value| value.to_str().ok())
    {
        if value.trim().eq_ignore_ascii_case("true") {
            return true;
        }
    }
    serde_json::from_str::<DiscordErrorBody>(body)
        .ok()
        .and_then(|error| error.global)
        .unwrap_or(false)
}

/// A 429 is retried while the attempt count is below the limit.
pub fn should_retry_429(attempts: u32) -> bool {
    attempts < MAX_429_RETRIES
}

fn error_from_body(status: StatusCode, bytes: &[u8]) -> ApiError {
    let body: DiscordErrorBody = serde_json::from_slice(bytes).unwrap_or_default();
    if status == StatusCode::UNAUTHORIZED {
        return ApiError::Unauthorized;
    }
    if body.message.is_empty() {
        return ApiError::Discord {
            status: status.as_u16(),
            code: body.code,
            message: status
                .canonical_reason()
                .unwrap_or("unknown error")
                .to_string(),
        };
    }
    ApiError::Discord {
        status: status.as_u16(),
        code: body.code,
        message: body.message,
    }
}

fn super_properties(client_uuid: &str) -> Value {
    json!({
        "os": "Windows",
        "browser": "Chrome",
        "device": "",
        "system_locale": "en-US",
        "client_version": "0.0.0",
        "release_channel": "stable",
        "os_version": "10",
        "client_uuid": client_uuid,
        "browser_user_agent": USER_AGENT,
        "browser_version": "131.0.0.0",
        "referrer": "",
        "referring_domain": "",
    })
}

/// Small base64 encoder so the project needs no extra crate for one header.
fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(pairs: &[(&'static str, &'static str)]) -> HeaderMap {
        let mut map = HeaderMap::new();
        for (name, value) in pairs {
            map.insert(
                HeaderName::from_static(name),
                HeaderValue::from_static(value),
            );
        }
        map
    }

    #[test]
    fn bucket_keys_drop_major_parameters() {
        assert_eq!(
            bucket_key(&Method::GET, "/channels/{channel_id}/messages"),
            "GET /channels/{id}/messages"
        );
        assert_eq!(
            bucket_key(&Method::POST, "/channels/123456789012345678/messages"),
            "POST /channels/{id}/messages"
        );
        assert_eq!(bucket_key(&Method::GET, "/users/@me"), "GET /users/@me");
        assert_eq!(
            bucket_key(&Method::GET, "/guilds/{guild_id}/channels"),
            "GET /guilds/{id}/channels"
        );
        // Different channels share one route bucket; different methods do not.
        assert_eq!(
            bucket_key(&Method::DELETE, "/channels/1/messages/2"),
            "DELETE /channels/{id}/messages/{id}"
        );
    }

    #[test]
    fn retry_after_prefers_headers_then_body() {
        let map = headers(&[("retry-after", "2.5")]);
        assert_eq!(parse_retry_after(&map, "{}"), 2.5);

        let map = headers(&[("x-ratelimit-reset-after", "0.75")]);
        assert_eq!(parse_retry_after(&map, "not json"), 0.75);

        let map = HeaderMap::new();
        assert_eq!(
            parse_retry_after(&map, r#"{"message":"slow down","retry_after":4.27}"#),
            4.27
        );
        assert_eq!(parse_retry_after(&map, "{}"), 1.0);
    }

    #[test]
    fn rate_limit_decision_stops_after_three_tries() {
        assert!(should_retry_429(0));
        assert!(should_retry_429(1));
        assert!(should_retry_429(2));
        assert!(!should_retry_429(3));
        assert!(!should_retry_429(9));
    }

    #[test]
    fn global_limit_detection() {
        let map = headers(&[("x-ratelimit-global", "true")]);
        assert!(is_global_limit(&map, "{}"));
        assert!(!is_global_limit(&HeaderMap::new(), r#"{"global":false}"#));
        assert!(is_global_limit(&HeaderMap::new(), r#"{"global":true}"#));
    }

    #[test]
    fn bucket_state_reads_headers() {
        let map = headers(&[
            ("x-ratelimit-remaining", "0"),
            ("x-ratelimit-reset-after", "3"),
            ("x-ratelimit-bucket", "abc"),
        ]);
        let mut state = BucketState::default();
        update_bucket(&mut state, &map);
        assert_eq!(state.remaining, Some(0));
        assert_eq!(state.reset_after, 3.0);
        assert_eq!(state.bucket.as_deref(), Some("abc"));
        assert!(state.blocked_until.is_some());
    }

    #[test]
    fn base64_matches_known_values() {
        assert_eq!(base64_encode(b""), "");
        assert_eq!(base64_encode(b"f"), "Zg==");
        assert_eq!(base64_encode(b"fo"), "Zm8=");
        assert_eq!(base64_encode(b"foo"), "Zm9v");
        assert_eq!(base64_encode(b"{\"a\":1}"), "eyJhIjoxfQ==");
    }

    #[test]
    fn error_messages_are_readable() {
        let error = error_from_body(
            StatusCode::BAD_REQUEST,
            br#"{"message":"Cannot send an empty message","code":50006}"#,
        );
        assert!(error.to_string().contains("Cannot send an empty message"));
        let unauthorized = error_from_body(
            StatusCode::UNAUTHORIZED,
            br#"{"message":"401: Unauthorized","code":0}"#,
        );
        assert!(matches!(unauthorized, ApiError::Unauthorized));
    }

    #[test]
    fn stage_two_routes_use_the_right_bucket() {
        assert_eq!(
            bucket_key(
                &Method::PATCH,
                "/channels/{channel_id}/messages/{message_id}"
            ),
            "PATCH /channels/{id}/messages/{id}"
        );
        assert_eq!(
            bucket_key(
                &Method::PUT,
                "/channels/{channel_id}/messages/{message_id}/reactions/{emoji}/@me"
            ),
            "PUT /channels/{id}/messages/{id}/reactions/{id}/@me"
        );
        assert_eq!(
            bucket_key(&Method::POST, "/users/@me/relationships"),
            "POST /users/@me/relationships"
        );
        assert_eq!(
            bucket_key(&Method::GET, "/guilds/{guild_id}/members"),
            "GET /guilds/{id}/members"
        );
    }

    #[test]
    fn reaction_emoji_is_encoded_only_when_unicode() {
        assert_eq!(reaction_emoji_param("🔥"), "%F0%9F%94%A5");
        assert_eq!(reaction_emoji_param("cat:1234567890"), "cat:1234567890");
        assert_eq!(reaction_emoji_param("👍🏽"), "%F0%9F%91%8D%F0%9F%8F%BD");
    }
}
