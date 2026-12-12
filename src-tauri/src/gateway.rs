use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message as WsMessage;

use obsidian_discord_client::models::{
    GatewayDispatch, GatewayFrame, HelloPayload, MessageUpdatePayload, ReadyPayload, User,
    OP_DISPATCH, OP_HEARTBEAT, OP_HEARTBEAT_ACK, OP_HELLO, OP_IDENTIFY, OP_INVALID_SESSION,
    OP_RECONNECT, OP_RESUME,
};

const GATEWAY_URL: &str = "wss://gateway.discord.gg";
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/// GUILDS | GUILD_PRESENCES | GUILD_MESSAGES | GUILD_MESSAGE_REACTIONS |
/// GUILD_TYPING | DIRECT_MESSAGES | MESSAGE_CONTENT
/// = 1 + 256 + 512 + 1024 + 2048 + 4096 + 32768 = 40705.
pub const INTENTS: u64 =
    (1 << 0) | (1 << 8) | (1 << 9) | (1 << 10) | (1 << 11) | (1 << 12) | (1 << 15);

#[derive(Clone, Serialize)]
struct GatewayStatePayload {
    state: &'static str,
    ping: Option<u64>,
    message: Option<String>,
}

#[derive(Clone, Serialize)]
struct EventPayload {
    event: String,
    data: Value,
}

fn emit_state(app: &AppHandle, state: &'static str, ping: Option<u64>, message: Option<String>) {
    let _ = app.emit(
        "gateway:state",
        GatewayStatePayload {
            state,
            ping,
            message,
        },
    );
}

fn emit_event<T: Serialize>(app: &AppHandle, event: &str, data: &T) {
    let payload = match serde_json::to_value(data) {
        Ok(value) => value,
        Err(_) => return,
    };
    let _ = app.emit(
        "gateway:event",
        EventPayload {
            event: event.to_string(),
            data: payload,
        },
    );
}

pub struct GatewayHandle {
    stop: Arc<AtomicBool>,
    task: tokio::task::JoinHandle<()>,
}

impl GatewayHandle {
    pub fn spawn(app: AppHandle, token: String) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let task = tokio::spawn(run(app, token, stop.clone()));
        Self { stop, task }
    }

    pub fn stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
        self.task.abort();
    }
}

#[derive(Default)]
struct Session {
    seq: i64,
    session_id: Option<String>,
    resume_url: Option<String>,
    user: Option<User>,
}

enum Outcome {
    Reconnect,
    InvalidSession,
    Fatal(String),
    Stopped,
}

enum Internal {
    Send(Value),
    HeartbeatFailed,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn backoff_delay(attempt: u32) -> Duration {
    let base = 1u64 << attempt.min(4); // 1, 2, 4, 8, 16 seconds
    let seconds = (base.min(30) as f64) + rand::random::<f64>();
    Duration::from_secs_f64(seconds)
}

fn fatal_close_message(code: u16) -> Option<&'static str> {
    match code {
        4004 => Some("Discord rejected the token (close code 4004). Sign in again."),
        4010 => Some("Discord closed the connection: invalid shard (4010)."),
        4011 => Some("Discord closed the connection: sharding is required (4011)."),
        4012 => Some("Discord closed the connection: invalid API version (4012)."),
        4013 => Some("Discord closed the connection: invalid intents (4013)."),
        4014 => Some("Discord closed the connection: disallowed intents (4014)."),
        _ => None,
    }
}

fn identify_payload(token: &str) -> Value {
    json!({
        "op": OP_IDENTIFY,
        "d": {
            "token": token,
            "compress": false,
            "properties": {
                "os": "Windows",
                "browser": "Chrome",
                "device": "",
                "system_locale": "en-US",
                "browser_user_agent": USER_AGENT,
                "browser_version": "131.0.0.0",
                "os_version": "10",
                "referrer": "",
                "referring_domain": "",
                "release_channel": "stable",
            },
            "presence": {
                "status": "online",
                "since": 0,
                "activities": [],
                "afk": false,
            },
            "intents": INTENTS,
        }
    })
}

fn resume_payload(token: &str, session_id: &str, seq: i64) -> Value {
    json!({
        "op": OP_RESUME,
        "d": {
            "token": token,
            "session_id": session_id,
            "seq": seq,
        }
    })
}

async fn run(app: AppHandle, token: String, stop: Arc<AtomicBool>) {
    let mut session = Session::default();
    let mut attempt: u32 = 0;

    loop {
        if stop.load(Ordering::SeqCst) {
            emit_state(&app, "offline", None, None);
            return;
        }

        let can_resume = attempt > 0 && session.session_id.is_some();
        emit_state(
            &app,
            if can_resume {
                "reconnecting"
            } else {
                "connected"
            },
            None,
            None,
        );

        match connect_once(&app, &token, &stop, &mut session, can_resume, &mut attempt).await {
            Outcome::Reconnect => {}
            Outcome::InvalidSession => {
                session.session_id = None;
                tokio::time::sleep(Duration::from_secs_f64(1.0 + rand::random::<f64>() * 4.0))
                    .await;
            }
            Outcome::Fatal(message) => {
                emit_state(&app, "error", None, Some(message));
                return;
            }
            Outcome::Stopped => {
                emit_state(&app, "offline", None, None);
                return;
            }
        }

        attempt = attempt.saturating_add(1);
        let delay = backoff_delay(attempt);
        emit_state(
            &app,
            "reconnecting",
            None,
            Some(format!("Reconnecting in {:.0} s.", delay.as_secs_f64())),
        );
        tokio::time::sleep(delay).await;
    }
}

async fn connect_once(
    app: &AppHandle,
    token: &str,
    stop: &Arc<AtomicBool>,
    session: &mut Session,
    can_resume: bool,
    attempt: &mut u32,
) -> Outcome {
    let base = if can_resume {
        session
            .resume_url
            .clone()
            .unwrap_or_else(|| GATEWAY_URL.to_string())
    } else {
        GATEWAY_URL.to_string()
    };
    let url = format!("{}/?v=10&encoding=json", base.trim_end_matches('/'));

    let (ws, _) = match tokio_tungstenite::connect_async(url.as_str()).await {
        Ok(pair) => pair,
        Err(error) => {
            emit_state(
                app,
                "reconnecting",
                None,
                Some(format!("Could not reach the gateway: {error}")),
            );
            return Outcome::Reconnect;
        }
    };

    let (mut sink, mut stream) = ws.split();
    let (tx, mut rx) = mpsc::channel::<Internal>(32);
    let acked = Arc::new(AtomicBool::new(true));
    let last_seq = Arc::new(AtomicI64::new(session.seq));
    let last_sent = Arc::new(AtomicI64::new(0));
    let mut heartbeat_started = false;
    let resume_session = session.session_id.clone();

    loop {
        tokio::select! {
            incoming = stream.next() => {
                let Some(incoming) = incoming else { return Outcome::Reconnect };
                let frame_text = match incoming {
                    Ok(WsMessage::Text(text)) => text,
                    Ok(WsMessage::Close(frame)) => {
                        if let Some(close) = frame {
                            if let Some(message) = fatal_close_message(u16::from(close.code)) {
                                return Outcome::Fatal(message.to_string());
                            }
                        }
                        return Outcome::Reconnect;
                    }
                    Ok(_) => continue,
                    Err(error) => {
                        emit_state(app, "reconnecting", None, Some(format!("Gateway connection lost: {error}")));
                        return Outcome::Reconnect;
                    }
                };

                let frame: GatewayFrame = match serde_json::from_str(frame_text.as_str()) {
                    Ok(frame) => frame,
                    Err(_) => continue,
                };
                if let Some(seq) = frame.s {
                    session.seq = seq;
                    last_seq.store(seq, Ordering::SeqCst);
                }

                match frame.op {
                    OP_HELLO => {
                        let hello: Option<HelloPayload> = frame
                            .d
                            .as_ref()
                            .and_then(|data| serde_json::from_value(data.clone()).ok());
                        let Some(hello) = hello else { return Outcome::Reconnect };

                        let handshake = if can_resume {
                            match &resume_session {
                                Some(id) => resume_payload(token, id, session.seq),
                                None => identify_payload(token),
                            }
                        } else {
                            identify_payload(token)
                        };
                        if sink
                            .send(WsMessage::Text(handshake.to_string().into()))
                            .await
                            .is_err()
                        {
                            return Outcome::Reconnect;
                        }

                        if !heartbeat_started {
                            heartbeat_started = true;
                            spawn_heartbeat(
                                tx.clone(),
                                hello.heartbeat_interval.max(1000),
                                acked.clone(),
                                last_seq.clone(),
                                last_sent.clone(),
                                stop.clone(),
                            );
                        }
                    }
                    OP_HEARTBEAT => {
                        // Discord asked for an immediate heartbeat.
                        last_sent.store(now_ms(), Ordering::SeqCst);
                        if tx.send(Internal::Send(json!({"op": OP_HEARTBEAT, "d": session.seq}))).await.is_err() {
                            return Outcome::Reconnect;
                        }
                    }
                    OP_HEARTBEAT_ACK => {
                        acked.store(true, Ordering::SeqCst);
                        let sent = last_sent.load(Ordering::SeqCst);
                        let ping = if sent > 0 { (now_ms() - sent).max(0) as u64 } else { 0 };
                        emit_state(app, "ready", Some(ping), None);
                    }
                    OP_RECONNECT => return Outcome::Reconnect,
                    OP_INVALID_SESSION => {
                        let resumable = frame.d.as_ref().and_then(Value::as_bool).unwrap_or(false);
                        if !resumable {
                            session.session_id = None;
                        }
                        return Outcome::InvalidSession;
                    }
                    OP_DISPATCH => match frame.dispatch() {
                        Ok(Some(GatewayDispatch::Ready(ready))) => {
                            store_ready(app, session, &ready);
                            *attempt = 0;
                        }
                        Ok(Some(GatewayDispatch::MessageCreate(message))) => {
                            emit_event(app, "MESSAGE_CREATE", &message);
                        }
                        Ok(Some(GatewayDispatch::MessageUpdate(patch))) => {
                            emit_update(app, &patch);
                        }
                        Ok(Some(GatewayDispatch::MessageDelete(payload))) => {
                            emit_event(app, "MESSAGE_DELETE", &payload);
                        }
                        Ok(Some(GatewayDispatch::ReactionAdd(payload))) => {
                            emit_event(app, "MESSAGE_REACTION_ADD", &payload);
                        }
                        Ok(Some(GatewayDispatch::ReactionRemove(payload))) => {
                            emit_event(app, "MESSAGE_REACTION_REMOVE", &payload);
                        }
                        Ok(Some(GatewayDispatch::TypingStart(payload))) => {
                            emit_event(app, "TYPING_START", &payload);
                        }
                        Ok(Some(GatewayDispatch::PresenceUpdate(payload))) => {
                            emit_event(app, "PRESENCE_UPDATE", &payload);
                        }
                        Ok(None) => {}
                        Err(_) => {}
                    },
                    _ => {}
                }
            }
            outbound = rx.recv() => {
                match outbound {
                    Some(Internal::Send(value)) => {
                        if sink.send(WsMessage::Text(value.to_string().into())).await.is_err() {
                            return Outcome::Reconnect;
                        }
                    }
                    Some(Internal::HeartbeatFailed) => {
                        emit_state(app, "reconnecting", None, Some("The gateway stopped answering heartbeats.".to_string()));
                        return Outcome::Reconnect;
                    }
                    None => return Outcome::Stopped,
                }
            }
            _ = tokio::time::sleep(Duration::from_millis(500)) => {
                if stop.load(Ordering::SeqCst) {
                    return Outcome::Stopped;
                }
            }
        }
    }
}

fn store_ready(app: &AppHandle, session: &mut Session, ready: &ReadyPayload) {
    session.session_id = Some(ready.session_id.clone());
    session.resume_url = Some(ready.resume_gateway_url.clone());
    session.user = Some(ready.user.clone());
    emit_state(app, "ready", None, None);
    emit_event(app, "READY", ready);
}

/// An update only carries what changed. A missing content field must never
/// clear the text on the screen, so the payload goes out as it arrived.
fn emit_update(app: &AppHandle, patch: &MessageUpdatePayload) {
    emit_event(app, "MESSAGE_UPDATE", patch);
}

fn spawn_heartbeat(
    tx: mpsc::Sender<Internal>,
    interval_ms: u64,
    acked: Arc<AtomicBool>,
    last_seq: Arc<AtomicI64>,
    last_sent: Arc<AtomicI64>,
    stop: Arc<AtomicBool>,
) {
    tokio::spawn(async move {
        // First beat at a random point inside one interval, as Discord asks.
        let first = (interval_ms as f64 * rand::random::<f64>()) / 1000.0;
        tokio::time::sleep(Duration::from_secs_f64(first.max(0.05))).await;

        loop {
            if stop.load(Ordering::SeqCst) {
                return;
            }
            if !acked.swap(false, Ordering::SeqCst) {
                let _ = tx.send(Internal::HeartbeatFailed).await;
                return;
            }
            last_sent.store(now_ms(), Ordering::SeqCst);
            let seq = last_seq.load(Ordering::SeqCst);
            if tx
                .send(Internal::Send(json!({"op": OP_HEARTBEAT, "d": seq})))
                .await
                .is_err()
            {
                return;
            }
            tokio::time::sleep(Duration::from_millis(interval_ms)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn intents_bitmask_is_correct() {
        assert_eq!(INTENTS, 40705);
        assert_eq!(INTENTS & 1, 1); // guilds
        assert_eq!(INTENTS & (1 << 9), 1 << 9); // guild messages
        assert_eq!(INTENTS & (1 << 12), 1 << 12); // direct messages
        assert_eq!(INTENTS & (1 << 15), 1 << 15); // message content
        assert_eq!(INTENTS & (1 << 10), 1 << 10); // guild message reactions
        assert_eq!(INTENTS & (1 << 11), 1 << 11); // guild typing
        assert_eq!(INTENTS & (1 << 8), 1 << 8); // guild presences
    }

    #[test]
    fn fatal_codes_have_messages() {
        for code in [4004, 4010, 4011, 4012, 4013, 4014] {
            assert!(fatal_close_message(code).is_some(), "code {code}");
        }
        assert!(fatal_close_message(1000).is_none());
        assert!(fatal_close_message(4000).is_none());
    }

    #[test]
    fn backoff_starts_at_one_and_caps_at_thirty() {
        assert!(backoff_delay(0).as_secs_f64() >= 1.0);
        assert!(backoff_delay(0).as_secs_f64() < 2.0);
        assert!(backoff_delay(1).as_secs_f64() >= 2.0);
        assert!(backoff_delay(4).as_secs_f64() >= 16.0);
        assert!(backoff_delay(20).as_secs_f64() < 17.0);
    }

    #[test]
    fn identify_payload_has_the_required_fields() {
        let payload = identify_payload("token-value");
        assert_eq!(payload["op"], OP_IDENTIFY);
        assert_eq!(payload["d"]["token"], "token-value");
        assert_eq!(payload["d"]["compress"], false);
        assert_eq!(payload["d"]["intents"], 40705);
        assert_eq!(payload["d"]["properties"]["os"], "Windows");
    }
}
