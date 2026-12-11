use serde::{Deserialize, Serialize};
use serde_json::Value;

/* Gateway opcodes. */
pub const OP_DISPATCH: u8 = 0;
pub const OP_HEARTBEAT: u8 = 1;
pub const OP_IDENTIFY: u8 = 2;
pub const OP_RESUME: u8 = 6;
pub const OP_RECONNECT: u8 = 7;
pub const OP_INVALID_SESSION: u8 = 9;
pub const OP_HELLO: u8 = 10;
pub const OP_HEARTBEAT_ACK: u8 = 11;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct User {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub discriminator: Option<String>,
    #[serde(default)]
    pub global_name: Option<String>,
    #[serde(default)]
    pub avatar: Option<String>,
    #[serde(default)]
    pub bot: bool,
}

impl User {
    /// The name Discord shows in the client: global name, then username.
    pub fn display_name(&self) -> String {
        match self.global_name.as_deref().map(str::trim) {
            Some(name) if !name.is_empty() => name.to_string(),
            _ => self.username.clone(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct Guild {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub owner: bool,
}

/// Channel type numbers follow Discord's channel object. Unknown values are kept
/// as they arrive so a new Discord type never breaks parsing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct ChannelType(pub i64);

impl ChannelType {
    pub const GUILD_TEXT: Self = Self(0);
    pub const DM: Self = Self(1);
    pub const GUILD_VOICE: Self = Self(2);
    pub const GROUP_DM: Self = Self(3);
    pub const GUILD_CATEGORY: Self = Self(4);
    pub const GUILD_ANNOUNCEMENT: Self = Self(5);
    pub const ANNOUNCEMENT_THREAD: Self = Self(10);
    pub const PUBLIC_THREAD: Self = Self(11);
    pub const PRIVATE_THREAD: Self = Self(12);
    pub const GUILD_STAGE_VOICE: Self = Self(13);
    pub const UNKNOWN: Self = Self(-1);

    pub fn is_text(self) -> bool {
        matches!(self.0, 0 | 5 | 10 | 11 | 12)
    }

    pub fn is_voice(self) -> bool {
        matches!(self.0, 2 | 13)
    }
}

impl Default for ChannelType {
    fn default() -> Self {
        Self::UNKNOWN
    }
}

impl<'de> Deserialize<'de> for ChannelType {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let raw = i64::deserialize(deserializer)?;
        Ok(Self(raw))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct Channel {
    #[serde(default)]
    pub id: String,
    #[serde(rename = "type", default)]
    pub channel_type: ChannelType,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub guild_id: Option<String>,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub position: Option<i64>,
    #[serde(default)]
    pub recipients: Vec<User>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct Attachment {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub filename: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub proxy_url: Option<String>,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub content_type: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct MessageReference {
    #[serde(default)]
    pub message_id: Option<String>,
    #[serde(default)]
    pub channel_id: Option<String>,
    #[serde(default)]
    pub guild_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Message {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub channel_id: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub timestamp: Option<String>,
    #[serde(default)]
    pub edited_timestamp: Option<String>,
    #[serde(default)]
    pub author: Option<User>,
    #[serde(default)]
    pub attachments: Vec<Attachment>,
    #[serde(default)]
    pub message_reference: Option<MessageReference>,
    #[serde(default)]
    pub nonce: Option<Value>,
    #[serde(default)]
    pub mention_everyone: bool,
    #[serde(default)]
    pub pinned: bool,
}

impl Default for Message {
    fn default() -> Self {
        Self {
            id: String::new(),
            channel_id: String::new(),
            content: String::new(),
            timestamp: None,
            edited_timestamp: None,
            author: None,
            attachments: Vec::new(),
            message_reference: None,
            nonce: None,
            mention_everyone: false,
            pinned: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct UnavailableGuild {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub unavailable: bool,
}

/* ---------------- gateway payloads ---------------- */

#[derive(Debug, Clone, Deserialize)]
pub struct GatewayFrame {
    pub op: u8,
    #[serde(default)]
    pub d: Option<Value>,
    #[serde(default)]
    pub s: Option<i64>,
    #[serde(default)]
    pub t: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct HelloPayload {
    #[serde(default)]
    pub heartbeat_interval: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReadyPayload {
    #[serde(default)]
    pub session_id: String,
    #[serde(default)]
    pub resume_gateway_url: String,
    #[serde(default)]
    pub user: User,
    #[serde(default)]
    pub guilds: Vec<UnavailableGuild>,
}

/// The dispatch events Stage 1 understands. Other events are ignored on purpose.
#[derive(Debug, Clone)]
pub enum GatewayDispatch {
    Ready(ReadyPayload),
    MessageCreate(Message),
}

impl GatewayFrame {
    pub fn dispatch(&self) -> Result<Option<GatewayDispatch>, serde_json::Error> {
        let Some(name) = self.t.as_deref() else {
            return Ok(None);
        };
        let Some(data) = self.d.clone() else {
            return Ok(None);
        };
        match name {
            "READY" => Ok(Some(GatewayDispatch::Ready(serde_json::from_value(data)?))),
            "MESSAGE_CREATE" => Ok(Some(GatewayDispatch::MessageCreate(
                serde_json::from_value(data)?,
            ))),
            _ => Ok(None),
        }
    }
}

/* ---------------- REST error body ---------------- */

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DiscordErrorBody {
    #[serde(default)]
    pub message: String,
    #[serde(default)]
    pub code: Option<i64>,
    #[serde(default)]
    pub retry_after: Option<f64>,
    #[serde(default)]
    pub global: Option<bool>,
}

#[cfg(test)]
mod tests {
    use super::*;

    const READY_FRAME: &str = r#"{
        "op": 0,
        "s": 1,
        "t": "READY",
        "d": {
            "v": 10,
            "session_id": "abc123session",
            "resume_gateway_url": "wss://resume.discord.gg",
            "user": {
                "id": "80351110224678912",
                "username": "mewo010",
                "discriminator": "0",
                "global_name": "Mewo",
                "avatar": "a_abc123",
                "bot": false
            },
            "guilds": [
                { "id": "41771983423143937", "unavailable": true },
                { "id": "81384788765712384" }
            ],
            "private_channels": [],
            "relationships": []
        }
    }"#;

    const MESSAGE_CREATE_FRAME: &str = r#"{
        "op": 0,
        "s": 42,
        "t": "MESSAGE_CREATE",
        "d": {
            "id": "1034860762874982521",
            "channel_id": "81384788765712384",
            "content": "hello from a real payload",
            "timestamp": "2026-12-11T20:00:00.000000+00:00",
            "edited_timestamp": null,
            "author": {
                "id": "80351110224678912",
                "username": "mewo010",
                "global_name": "Mewo",
                "avatar": null,
                "bot": false
            },
            "attachments": [
                {
                    "id": "1034860762874982522",
                    "filename": "shot.png",
                    "url": "https://cdn.discordapp.com/attachments/1/2/shot.png",
                    "proxy_url": "https://media.discordapp.net/attachments/1/2/shot.png",
                    "size": 2048,
                    "content_type": "image/png"
                }
            ],
            "mentions": [],
            "mention_everyone": false,
            "pinned": false,
            "tts": false,
            "type": 0
        }
    }"#;

    const RATE_LIMIT_BODY: &str = r#"{
        "message": "You are being rate limited.",
        "retry_after": 4.27,
        "global": false,
        "code": 0
    }"#;

    #[test]
    fn parses_ready() {
        let frame: GatewayFrame = serde_json::from_str(READY_FRAME).expect("frame parses");
        assert_eq!(frame.op, OP_DISPATCH);
        assert_eq!(frame.s, Some(1));
        let dispatch = frame
            .dispatch()
            .expect("dispatch parses")
            .expect("is ready");
        let GatewayDispatch::Ready(ready) = dispatch else {
            panic!("expected READY");
        };
        assert_eq!(ready.session_id, "abc123session");
        assert_eq!(ready.resume_gateway_url, "wss://resume.discord.gg");
        assert_eq!(ready.user.id, "80351110224678912");
        assert_eq!(ready.user.display_name(), "Mewo");
        assert_eq!(ready.guilds.len(), 2);
        assert!(ready.guilds[0].unavailable);
        assert!(!ready.guilds[1].unavailable);
    }

    #[test]
    fn parses_message_create() {
        let frame: GatewayFrame = serde_json::from_str(MESSAGE_CREATE_FRAME).expect("frame parses");
        let dispatch = frame
            .dispatch()
            .expect("dispatch parses")
            .expect("is a message");
        let GatewayDispatch::MessageCreate(message) = dispatch else {
            panic!("expected MESSAGE_CREATE");
        };
        assert_eq!(message.id, "1034860762874982521");
        assert_eq!(message.channel_id, "81384788765712384");
        assert_eq!(message.content, "hello from a real payload");
        assert_eq!(
            message.author.as_ref().map(User::display_name).as_deref(),
            Some("Mewo")
        );
        assert_eq!(message.attachments.len(), 1);
        assert_eq!(message.attachments[0].filename, "shot.png");
        assert_eq!(message.attachments[0].size, 2048);
        assert!(!message.pinned);
    }

    #[test]
    fn parses_rate_limit_error() {
        let body: DiscordErrorBody = serde_json::from_str(RATE_LIMIT_BODY).expect("body parses");
        assert_eq!(body.message, "You are being rate limited.");
        assert_eq!(body.code, Some(0));
        assert_eq!(body.retry_after, Some(4.27));
        assert_eq!(body.global, Some(false));
    }

    #[test]
    fn tolerates_missing_optional_fields() {
        let message: Message =
            serde_json::from_str(r#"{"id":"1","channel_id":"2","content":""}"#).expect("parses");
        assert!(message.author.is_none());
        assert!(message.attachments.is_empty());
        assert!(message.timestamp.is_none());

        let channel: Channel = serde_json::from_str(r#"{"id":"9","type":0}"#).expect("parses");
        assert_eq!(channel.channel_type, ChannelType::GUILD_TEXT);
        assert!(channel.channel_type.is_text());
        assert!(channel.name.is_none());

        let unknown: Channel = serde_json::from_str(r#"{"id":"9","type":99}"#).expect("parses");
        assert_eq!(unknown.channel_type, ChannelType(99));
        assert!(!unknown.channel_type.is_text());

        let user: User = serde_json::from_str(r#"{"id":"1","username":"plain"}"#).expect("parses");
        assert_eq!(user.display_name(), "plain");
    }

    #[test]
    fn ignores_out_of_scope_dispatch_events() {
        let frame: GatewayFrame =
            serde_json::from_str(r#"{"op":0,"s":3,"t":"MESSAGE_UPDATE","d":{"id":"1"}}"#)
                .expect("frame parses");
        assert!(frame.dispatch().expect("dispatch parses").is_none());
    }
}
