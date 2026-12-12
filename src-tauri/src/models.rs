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

/// A guild member, used for the member sidebar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct Member {
    #[serde(default)]
    pub user: Option<User>,
    #[serde(default)]
    pub nick: Option<String>,
    #[serde(default)]
    pub roles: Vec<String>,
}

impl Member {
    pub fn display_name(&self) -> String {
        match self.nick.as_deref().map(str::trim) {
            Some(nick) if !nick.is_empty() => nick.to_string(),
            _ => self.user.as_ref().map(User::display_name).unwrap_or_default(),
        }
    }
}

/// `type` 1 = friend, 2 = blocked, 3 = incoming request, 4 = outgoing request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct Relationship {
    #[serde(default)]
    pub id: String,
    #[serde(rename = "type", default)]
    pub relationship_type: i64,
    #[serde(default)]
    pub nickname: Option<String>,
    #[serde(default)]
    pub user: Option<User>,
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
    #[serde(default)]
    pub topic: Option<String>,
}

/// A file on a message. Stage 2 also reads the image size fields.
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
    #[serde(default)]
    pub width: Option<u64>,
    #[serde(default)]
    pub height: Option<u64>,
}

impl Attachment {
    pub fn is_image(&self) -> bool {
        match self.content_type.as_deref() {
            Some(kind) => kind.starts_with("image/"),
            None => matches!(
                self.filename
                    .rsplit('.')
                    .next()
                    .unwrap_or("")
                    .to_ascii_lowercase()
                    .as_str(),
                "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg"
            ),
        }
    }
}

/// Stage 2 name for an attachment.
pub type MessageAttachment = Attachment;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct Emoji {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub animated: bool,
}

impl Emoji {
    pub fn is_custom(&self) -> bool {
        self.id.is_some()
    }

    /// A short label for tooltips: `:name:` for unicode and custom emojis.
    pub fn label(&self) -> String {
        match self.name.as_deref() {
            Some(name) if !name.is_empty() => format!(":{name}:"),
            _ => self.id.clone().unwrap_or_default(),
        }
    }

    /// The path segment the reaction route needs: `name:id` for custom emojis,
    /// the bare character for unicode emojis.
    pub fn reaction_param(&self) -> String {
        match (self.name.as_deref(), self.id.as_deref()) {
            (Some(name), Some(id)) => format!("{name}:{id}"),
            (Some(name), None) => name.to_string(),
            (None, Some(id)) => id.to_string(),
            (None, None) => String::new(),
        }
    }

    /// The CDN link for a custom emoji, if it has an id.
    pub fn cdn_url(&self, size: u32) -> Option<String> {
        let id = self.id.as_deref()?;
        let ext = if self.animated { "gif" } else { "png" };
        Some(format!(
            "https://cdn.discordapp.com/emojis/{id}.{ext}?size={size}"
        ))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct MessageReaction {
    #[serde(default)]
    pub count: u32,
    #[serde(default)]
    pub me: bool,
    #[serde(default)]
    pub emoji: Emoji,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct EmbedImage {
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub proxy_url: Option<String>,
    #[serde(default)]
    pub width: Option<u64>,
    #[serde(default)]
    pub height: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct EmbedVideo {
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub width: Option<u64>,
    #[serde(default)]
    pub height: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct EmbedProvider {
    #[serde(default)]
    pub name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct EmbedAuthor {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct EmbedField {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub value: String,
    #[serde(default)]
    pub inline: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct Embed {
    #[serde(rename = "type", default)]
    pub embed_type: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub site_name: Option<String>,
    #[serde(default)]
    pub provider: Option<EmbedProvider>,
    #[serde(default)]
    pub author: Option<EmbedAuthor>,
    #[serde(default)]
    pub image: Option<EmbedImage>,
    #[serde(default)]
    pub thumbnail: Option<EmbedImage>,
    #[serde(default)]
    pub video: Option<EmbedVideo>,
    #[serde(default)]
    pub fields: Vec<EmbedField>,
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
    pub embeds: Vec<Embed>,
    #[serde(default)]
    pub reactions: Vec<MessageReaction>,
    #[serde(default)]
    pub mentions: Vec<User>,
    #[serde(default)]
    pub mention_everyone: bool,
    #[serde(default)]
    pub pinned: bool,
    #[serde(rename = "type", default)]
    pub message_type: i64,
    #[serde(default)]
    pub message_reference: Option<MessageReference>,
    #[serde(default)]
    pub nonce: Option<Value>,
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
            embeds: Vec::new(),
            reactions: Vec::new(),
            mentions: Vec::new(),
            mention_everyone: false,
            pinned: false,
            message_type: 0,
            message_reference: None,
            nonce: None,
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

/// MESSAGE_UPDATE can arrive with only some fields, so it is a separate shape.
/// An update without content only marks the timestamp, never clears the text.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct MessageUpdatePayload {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub channel_id: String,
    #[serde(default)]
    pub content: Option<String>,
    #[serde(default)]
    pub edited_timestamp: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct MessageDeletePayload {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub channel_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ReactionPayload {
    #[serde(default)]
    pub user_id: String,
    #[serde(default)]
    pub channel_id: String,
    #[serde(default)]
    pub message_id: String,
    #[serde(default)]
    pub emoji: Emoji,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TypingStartPayload {
    #[serde(default)]
    pub channel_id: String,
    #[serde(default)]
    pub user_id: String,
    #[serde(default)]
    pub timestamp: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PresencePayload {
    #[serde(default)]
    pub user_id: String,
    #[serde(default)]
    pub status: String,
}

/// The dispatch events Stage 2 understands. Other events are ignored on purpose.
#[derive(Debug, Clone)]
pub enum GatewayDispatch {
    Ready(ReadyPayload),
    MessageCreate(Message),
    MessageUpdate(MessageUpdatePayload),
    MessageDelete(MessageDeletePayload),
    ReactionAdd(ReactionPayload),
    ReactionRemove(ReactionPayload),
    TypingStart(TypingStartPayload),
    PresenceUpdate(PresencePayload),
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
            "MESSAGE_UPDATE" => Ok(Some(GatewayDispatch::MessageUpdate(
                serde_json::from_value(data)?,
            ))),
            "MESSAGE_DELETE" => Ok(Some(GatewayDispatch::MessageDelete(
                serde_json::from_value(data)?,
            ))),
            "MESSAGE_REACTION_ADD" => Ok(Some(GatewayDispatch::ReactionAdd(
                serde_json::from_value(data)?,
            ))),
            "MESSAGE_REACTION_REMOVE" => Ok(Some(GatewayDispatch::ReactionRemove(
                serde_json::from_value(data)?,
            ))),
            "TYPING_START" => Ok(Some(GatewayDispatch::TypingStart(
                serde_json::from_value(data)?,
            ))),
            "PRESENCE_UPDATE" => Ok(Some(GatewayDispatch::PresenceUpdate(
                presence_from_value(data),
            ))),
            _ => Ok(None),
        }
    }
}

fn presence_from_value(data: Value) -> PresencePayload {
    let user_id = data
        .get("user")
        .and_then(|user| user.get("id"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let status = data
        .get("status")
        .and_then(Value::as_str)
        .unwrap_or("offline")
        .to_string();
    PresencePayload { user_id, status }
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

    const READY_FRAME: &str = r#"{"op":0,"s":1,"t":"READY","d":{"v":10,"session_id":"abc123session","resume_gateway_url":"wss://resume.discord.gg","user":{"id":"80351110224678912","username":"mewo010","discriminator":"0","global_name":"Mewo","avatar":"a_abc123","bot":false},"guilds":[{"id":"41771983423143937","unavailable":true},{"id":"81384788765712384"}],"private_channels":[],"relationships":[]}}"#;

    const MESSAGE_CREATE_FRAME: &str = r#"{"op":0,"s":42,"t":"MESSAGE_CREATE","d":{"id":"1034860762874982521","channel_id":"81384788765712384","content":"hello from a real payload","timestamp":"2026-12-11T20:00:00.000000+00:00","edited_timestamp":null,"author":{"id":"80351110224678912","username":"mewo010","global_name":"Mewo","avatar":null,"bot":false},"attachments":[{"id":"2","filename":"shot.png","url":"https://cdn.discordapp.com/attachments/1/2/shot.png","proxy_url":"https://media.discordapp.net/attachments/1/2/shot.png","size":2048,"content_type":"image/png"}],"mentions":[],"mention_everyone":false,"pinned":false,"tts":false,"type":0}}"#;

    const RATE_LIMIT_BODY: &str = r#"{"message":"You are being rate limited.","retry_after":4.27,"global":false,"code":0}"#;

    const RICH_MESSAGE: &str = r#"{"id":"2","channel_id":"3","content":"look","reactions":[{"count":2,"me":true,"emoji":{"id":null,"name":"🔥"}},{"count":1,"me":false,"emoji":{"id":"123","name":"cat","animated":true}}],"embeds":[{"type":"rich","title":"A website","description":"Some text","url":"https://example.com","site_name":"Example","thumbnail":{"url":"https://example.com/a.png","width":100,"height":100},"video":{"url":"https://example.com/a.mp4"}}],"attachments":[{"id":"1","filename":"clip.mp4","url":"https://cdn.discordapp.com/a.mp4","size":1000,"content_type":"video/mp4","width":320,"height":240}],"mentions":[{"id":"5","username":"friend","global_name":"Friend"}]}"#;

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
        assert!(message.attachments[0].is_image());
        assert!(!message.pinned);
        assert!(message.reactions.is_empty());
    }

    #[test]
    fn parses_rich_message_parts() {
        let message: Message = serde_json::from_str(RICH_MESSAGE).expect("message parses");
        assert_eq!(message.reactions.len(), 2);
        assert_eq!(message.reactions[0].count, 2);
        assert!(message.reactions[0].me);
        assert_eq!(message.reactions[0].emoji.reaction_param(), "🔥");
        assert_eq!(message.reactions[1].emoji.reaction_param(), "cat:123");
        assert!(message.reactions[1].emoji.animated);
        assert_eq!(
            message.reactions[1].emoji.cdn_url(32).as_deref(),
            Some("https://cdn.discordapp.com/emojis/123.gif?size=32")
        );

        assert_eq!(message.embeds.len(), 1);
        let embed = &message.embeds[0];
        assert_eq!(embed.title.as_deref(), Some("A website"));
        assert_eq!(embed.site_name.as_deref(), Some("Example"));
        assert_eq!(
            embed.thumbnail.as_ref().and_then(|image| image.url.as_deref()),
            Some("https://example.com/a.png")
        );
        assert!(embed.video.is_some());

        assert!(!message.attachments[0].is_image());
        assert_eq!(message.attachments[0].width, Some(320));
        assert_eq!(message.mentions.len(), 1);
        assert_eq!(message.mentions[0].display_name(), "Friend");
    }

    #[test]
    fn parses_stage_two_dispatch_events() {
        let update: GatewayFrame = serde_json::from_str(
            r#"{"op":0,"s":7,"t":"MESSAGE_UPDATE","d":{"id":"1","channel_id":"2","content":"new text","edited_timestamp":"2026-12-12T10:00:00+00:00"}}"#,
        )
        .expect("frame parses");
        let Some(GatewayDispatch::MessageUpdate(patch)) = update.dispatch().expect("parses") else {
            panic!("expected MESSAGE_UPDATE");
        };
        assert_eq!(patch.content.as_deref(), Some("new text"));
        assert_eq!(patch.channel_id, "2");

        let delete: GatewayFrame = serde_json::from_str(
            r#"{"op":0,"s":8,"t":"MESSAGE_DELETE","d":{"id":"1","channel_id":"2"}}"#,
        )
        .expect("frame parses");
        let Some(GatewayDispatch::MessageDelete(payload)) = delete.dispatch().expect("parses")
        else {
            panic!("expected MESSAGE_DELETE");
        };
        assert_eq!(payload.id, "1");

        let reaction: GatewayFrame = serde_json::from_str(
            r#"{"op":0,"s":9,"t":"MESSAGE_REACTION_ADD","d":{"user_id":"4","channel_id":"2","message_id":"1","emoji":{"name":"🔥","id":null}}}"#,
        )
        .expect("frame parses");
        let Some(GatewayDispatch::ReactionAdd(payload)) = reaction.dispatch().expect("parses")
        else {
            panic!("expected MESSAGE_REACTION_ADD");
        };
        assert_eq!(payload.user_id, "4");
        assert_eq!(payload.emoji.label(), ":🔥:");

        let typing: GatewayFrame = serde_json::from_str(
            r#"{"op":0,"s":10,"t":"TYPING_START","d":{"channel_id":"2","user_id":"4","timestamp":1765000000}}"#,
        )
        .expect("frame parses");
        let Some(GatewayDispatch::TypingStart(payload)) = typing.dispatch().expect("parses")
        else {
            panic!("expected TYPING_START");
        };
        assert_eq!(payload.channel_id, "2");
        assert_eq!(payload.timestamp, Some(1765000000));

        let presence: GatewayFrame = serde_json::from_str(
            r#"{"op":0,"s":11,"t":"PRESENCE_UPDATE","d":{"user":{"id":"4","username":"x"},"status":"idle"}}"#,
        )
        .expect("frame parses");
        let Some(GatewayDispatch::PresenceUpdate(payload)) = presence.dispatch().expect("parses")
        else {
            panic!("expected PRESENCE_UPDATE");
        };
        assert_eq!(payload.user_id, "4");
        assert_eq!(payload.status, "idle");
    }

    #[test]
    fn message_update_without_content_keeps_text_optional() {
        let frame: GatewayFrame = serde_json::from_str(
            r#"{"op":0,"s":2,"t":"MESSAGE_UPDATE","d":{"id":"1","channel_id":"2","embeds":[]}}"#,
        )
        .expect("frame parses");
        let Some(GatewayDispatch::MessageUpdate(patch)) = frame.dispatch().expect("parses") else {
            panic!("expected MESSAGE_UPDATE");
        };
        assert!(patch.content.is_none());
        assert!(patch.edited_timestamp.is_none());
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
    fn parses_members_and_relationships() {
        let members: Vec<Member> = serde_json::from_str(
            r#"[{"user":{"id":"1","username":"a","global_name":"A"},"nick":"Nick","roles":["r1"]}]"#,
        )
        .expect("members parse");
        assert_eq!(members.len(), 1);
        assert_eq!(members[0].display_name(), "Nick");
        assert_eq!(members[0].roles, vec!["r1".to_string()]);

        let without_nick: Member =
            serde_json::from_str(r#"{"user":{"id":"1","username":"a"}}"#).expect("member parses");
        assert_eq!(without_nick.display_name(), "a");

        let relationships: Vec<Relationship> = serde_json::from_str(
            r#"[{"id":"1","type":1,"user":{"id":"1","username":"b"}},{"id":"2","type":3,"user":{"id":"2","username":"c"}}]"#,
        )
        .expect("relationships parse");
        assert_eq!(relationships[0].relationship_type, 1);
        assert_eq!(relationships[1].relationship_type, 3);
    }

    #[test]
    fn tolerates_missing_optional_fields() {
        let message: Message =
            serde_json::from_str(r#"{"id":"1","channel_id":"2","content":""}"#).expect("parses");
        assert!(message.author.is_none());
        assert!(message.attachments.is_empty());
        assert!(message.embeds.is_empty());
        assert!(message.reactions.is_empty());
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
            serde_json::from_str(r#"{"op":0,"s":3,"t":"GUILD_CREATE","d":{"id":"1"}}"#)
                .expect("frame parses");
        assert!(frame.dispatch().expect("dispatch parses").is_none());
    }
}
