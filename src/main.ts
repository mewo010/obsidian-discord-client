import { ipc, onGatewayEvent, onGatewayState } from "./api";
import {
  appState,
  avatarColor,
  channelLabel,
  displayName,
  groupChannels,
  initials,
  type Channel,
  type Guild,
  type Message,
  type User,
} from "./state";

const MAX_MOUNTED_NODES = 200;
const GROUP_WINDOW_MS = 7 * 60 * 1000;

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

const loginRoot = el("login");
const loginCard = loginRoot.querySelector(".login-card") as HTMLElement;
const loginForm = el<HTMLFormElement>("login-form");
const tokenInput = el<HTMLInputElement>("token");
const loginError = el("login-error");
const appRoot = el("app");
const rail = el("rail");
const sidebarTitle = el("sidebar-title");
const channelList = el("channel-list");
const channelTitle = el("channel-title");
const channelSub = el("channel-sub");
const conn = el("conn");
const connText = el("conn-text");
const feed = el("feed");
const composer = el<HTMLTextAreaElement>("composer");
const composerError = el("composer-error");
const sendButton = el<HTMLButtonElement>("send");

let pendingSeq = 0;
let loadingOlder = false;

/* ---------------- login ---------------- */

function setLoginError(message: string | null): void {
  loginError.textContent = message ?? "";
  loginError.hidden = !message;
}

function setLoginLoading(loading: boolean): void {
  loginCard.classList.toggle("loading", loading);
  tokenInput.disabled = loading;
  const btn = loginForm.querySelector("button");
  if (btn) btn.disabled = loading;
}

loginForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const token = tokenInput.value.trim();
  if (!token) {
    setLoginError("Paste your account token first.");
    return;
  }
  setLoginError(null);
  setLoginLoading(true);
  void (async () => {
    try {
      const user = await ipc.saveToken(token);
      tokenInput.value = "";
      await enterApp(user);
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "Sign in failed.");
    } finally {
      setLoginLoading(false);
    }
  })();
});

tokenInput.addEventListener("input", () => setLoginError(null));

/* ---------------- window ---------------- */

el("win-min").addEventListener("click", () => void ipc.windowMinimize());
el("win-max").addEventListener("click", () => void ipc.windowToggleMaximize());
el("win-close").addEventListener("click", () => void ipc.windowClose());

/* ---------------- boot ---------------- */

async function boot(): Promise<void> {
  try {
    const user = await ipc.loadSession();
    if (user) {
      await enterApp(user);
      return;
    }
  } catch (error) {
    setLoginError(error instanceof Error ? error.message : "Could not read the saved session.");
  }
  setLoginLoading(false);
}

async function enterApp(user: User): Promise<void> {
  appState.user = user;
  loginRoot.hidden = true;
  appRoot.hidden = false;
  renderRail();
  updateConnection("offline", null, null);
  await ipc.startGateway();
  await loadGuilds();
  await openDms();
}

/* ---------------- rail ---------------- */

function guildIcon(guild: Guild): HTMLElement {
  if (guild.icon) {
    const img = document.createElement("img");
    img.src = `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png?size=64`;
    img.alt = "";
    img.loading = "lazy";
    return img;
  }
  const span = document.createElement("span");
  span.textContent = initials(guild.name);
  return span;
}

function renderRail(): void {
  rail.replaceChildren();
  for (const guild of appState.guilds) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "rail-item";
    button.title = guild.name;
    button.dataset.guildId = guild.id;
    button.append(guildIcon(guild));
    button.addEventListener("click", () => void openGuild(guild));
    rail.append(button);
  }
  const dm = document.createElement("button");
  dm.type = "button";
  dm.className = "rail-item dm";
  dm.title = "Direct messages";
  dm.textContent = "@";
  dm.addEventListener("click", () => void openDms());
  rail.append(dm);
  el("open-dms").addEventListener("click", () => void openDms());
}

function markActiveGuild(guildId: string | null): void {
  for (const node of rail.querySelectorAll<HTMLElement>(".rail-item")) {
    node.classList.toggle("active", guildId !== null && node.dataset.guildId === guildId);
    if (guildId === null && node.classList.contains("dm")) node.classList.add("active");
  }
}

/* ---------------- channels ---------------- */

async function loadGuilds(): Promise<void> {
  try {
    appState.guilds = await ipc.getGuilds();
    renderRail();
  } catch (error) {
    channelSub.textContent = error instanceof Error ? error.message : "";
  }
}

async function openGuild(guild: Guild): Promise<void> {
  appState.selectedGuild = guild.id;
  markActiveGuild(guild.id);
  sidebarTitle.textContent = guild.name;
  channelList.replaceChildren();
  channelList.append(statusLine("Loading channels…"));
  try {
    const channels = appState.channels.get(guild.id) ?? (await ipc.getGuildChannels(guild.id));
    appState.channels.set(guild.id, channels);
    renderChannelList(groupChannels(channels));
  } catch (error) {
    channelList.replaceChildren(
      statusLine(error instanceof Error ? error.message : "Could not load channels."),
    );
  }
}

async function openDms(): Promise<void> {
  appState.selectedGuild = null;
  markActiveGuild(null);
  sidebarTitle.textContent = "Direct messages";
  channelList.replaceChildren();
  channelList.append(statusLine("Loading direct messages…"));
  try {
    appState.dms = await ipc.getDms();
    const groups = [{ name: null, channels: appState.dms }];
    renderChannelList(groups, true);
  } catch (error) {
    channelList.replaceChildren(
      statusLine(error instanceof Error ? error.message : "Could not load direct messages."),
    );
  }
}

function statusLine(text: string): HTMLElement {
  const p = document.createElement("div");
  p.className = "feed-status";
  p.textContent = text;
  return p;
}

function renderChannelList(groups: { name: string | null; channels: Channel[] }[], dm = false): void {
  channelList.replaceChildren();
  if (groups.every((g) => g.channels.length === 0)) {
    channelList.append(statusLine(dm ? "No direct messages." : "No text channels."));
    return;
  }
  for (const group of groups) {
    if (group.channels.length === 0) continue;
    const wrap = document.createElement("div");
    wrap.className = "channel-group";
    if (group.name) {
      const heading = document.createElement("h3");
      heading.textContent = group.name;
      wrap.append(heading);
    }
    for (const channel of group.channels) {
      wrap.append(channelButton(channel, dm));
    }
    channelList.append(wrap);
  }
}

function channelButton(channel: Channel, dm: boolean): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = dm ? "channel-btn dm-btn" : "channel-btn";
  button.dataset.channelId = channel.id;
  if (dm) {
    const peer = channel.recipients?.[0];
    button.append(avatarNode(peer ?? null));
  } else {
    const hash = document.createElement("span");
    hash.className = "hash";
    hash.textContent = channel.type === 5 ? "📣" : "#";
    button.append(hash);
  }
  const label = document.createElement("span");
  label.textContent = dm ? channelLabel(channel) : (channel.name ?? "channel");
  label.style.overflow = "hidden";
  label.style.textOverflow = "ellipsis";
  button.append(label);
  button.addEventListener("click", () => void openChannel(channel));
  return button;
}

function markActiveChannel(channelId: string): void {
  for (const node of channelList.querySelectorAll<HTMLElement>(".channel-btn")) {
    node.classList.toggle("active", node.dataset.channelId === channelId);
  }
}

/* ---------------- feed ---------------- */

function avatarNode(user: User | null, sizeClass = "avatar"): HTMLElement {
  const node = document.createElement("div");
  node.className = sizeClass;
  node.style.background = avatarColor(user?.id ?? "0");
  if (user?.avatar) {
    const img = document.createElement("img");
    img.src = `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64`;
    img.alt = "";
    img.loading = "lazy";
    node.append(img);
  } else {
    node.textContent = initials(displayName(user));
  }
  return node;
}

function dayLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86400000);
  const same = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
  if (same(date, today)) return "Today";
  if (same(date, yesterday)) return "Yesterday";
  return date.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
}

function timeLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function shouldGroup(previous: Message | undefined, current: Message): boolean {
  if (!previous) return false;
  if (previous.author?.id !== current.author?.id) return false;
  if (previous.failed || previous.pending) return false;
  const a = new Date(previous.timestamp ?? 0).getTime();
  const b = new Date(current.timestamp ?? 0).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return false;
  return (
    Math.abs(b - a) < GROUP_WINDOW_MS &&
    dayLabel(previous.timestamp ?? "") === dayLabel(current.timestamp ?? "")
  );
}

function messageNode(message: Message, grouped: boolean, animate: boolean): HTMLElement {
  const row = document.createElement("div");
  row.className = "msg";
  row.dataset.messageId = message.id;
  if (grouped) row.classList.add("grouped");
  if (message.pending) row.classList.add("pending");
  if (message.failed) row.classList.add("failed");
  if (animate) row.classList.add("enter");

  row.append(avatarNode(message.author ?? null, "avatar msg-avatar"));

  const head = document.createElement("div");
  head.className = "msg-head";
  const author = document.createElement("span");
  author.className = "msg-author";
  author.textContent = displayName(message.author);
  const time = document.createElement("span");
  time.className = "msg-time";
  time.textContent = timeLabel(message.timestamp ?? "");
  head.append(author, time);

  const body = document.createElement("div");
  body.className = "msg-text";
  body.textContent = message.content;

  if (message.attachments && message.attachments.length > 0) {
    const list = document.createElement("div");
    list.className = "msg-time";
    list.style.marginTop = "4px";
    list.textContent = message.attachments.map((a) => `📎 ${a.filename}`).join("  ");
    body.append(list);
  }

  row.append(head, body);
  return row;
}

function renderMessages(messages: Message[]): void {
  feed.replaceChildren();
  let previous: Message | undefined;
  for (const message of messages) {
    const label = dayLabel(message.timestamp ?? "");
    const previousLabel = previous ? dayLabel(previous.timestamp ?? "") : null;
    if (label && label !== previousLabel) feed.append(daySeparator(label));
    feed.append(messageNode(message, shouldGroup(previous, message), false));
    previous = message;
  }
  if (messages.length === 0) feed.append(statusLine("No messages yet. Say hello."));
  trimFeed();
  feed.scrollTop = feed.scrollHeight;
}

function daySeparator(label: string): HTMLElement {
  const sep = document.createElement("div");
  sep.className = "day-sep";
  sep.textContent = label;
  return sep;
}

function trimFeed(): void {
  let nodes = feed.querySelectorAll(".msg").length;
  while (nodes > MAX_MOUNTED_NODES) {
    const first = feed.querySelector(".msg");
    if (!first) break;
    first.remove();
    nodes--;
    const next = feed.firstElementChild;
    if (next && next.classList.contains("day-sep")) next.remove();
  }
}

function appendMessage(message: Message, animate: boolean): void {
  const previous = appState.messages[appState.messages.length - 2];
  const label = dayLabel(message.timestamp ?? "");
  const previousLabel = previous ? dayLabel(previous.timestamp ?? "") : null;
  const empty = feed.querySelector(".feed-empty, .feed-status");
  if (empty) empty.remove();
  if (label && label !== previousLabel) feed.append(daySeparator(label));
  feed.append(messageNode(message, shouldGroup(previous, message), animate));
  trimFeed();
}

async function openChannel(channel: Channel): Promise<void> {
  appState.selectedChannel = channel;
  markActiveChannel(channel.id);
  channelTitle.textContent = channelLabel(channel);
  channelSub.textContent = appState.selectedGuild ? "" : "Direct message";
  appState.messages = [];
  feed.replaceChildren(statusLine("Loading messages…"));
  composer.disabled = false;
  sendButton.disabled = true;
  composer.value = "";
  autoGrow();
  try {
    const messages = await ipc.getMessages(channel.id, null, 50);
    appState.messages = messages;
    renderMessages(messages);
    composer.focus();
  } catch (error) {
    feed.replaceChildren(
      statusLine(error instanceof Error ? error.message : "Could not load messages."),
    );
  }
}

feed.addEventListener(
  "scroll",
  () => {
    if (feed.scrollTop > 40 || loadingOlder) return;
    void loadOlder();
  },
  { passive: true },
);

async function loadOlder(): Promise<void> {
  const channel = appState.selectedChannel;
  if (!channel || appState.messages.length === 0) return;
  const oldest = appState.messages.find((m) => !m.pending && m.id);
  if (!oldest) return;
  loadingOlder = true;
  const beforeHeight = feed.scrollHeight;
  const beforeTop = feed.scrollTop;
  try {
    const older = await ipc.getMessages(channel.id, oldest.id, 50);
    if (older.length === 0) return;
    const merged = [...older, ...appState.messages];
    appState.messages = merged;
    renderMessages(merged);
    feed.scrollTop = feed.scrollHeight - beforeHeight + beforeTop;
  } catch {
    // A failed page load keeps the current feed; the next scroll retries it.
  } finally {
    loadingOlder = false;
  }
}

/* ---------------- composer ---------------- */

function autoGrow(): void {
  composer.style.height = "auto";
  composer.style.height = `${Math.min(composer.scrollHeight, 160)}px`;
}

composer.addEventListener("input", () => {
  autoGrow();
  sendButton.disabled = composer.value.trim().length === 0;
  composerError.hidden = true;
});

composer.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    void sendCurrent();
  }
});

sendButton.addEventListener("click", () => void sendCurrent());

function showComposerError(message: string | null): void {
  composerError.textContent = message ?? "";
  composerError.hidden = !message;
}

async function sendCurrent(): Promise<void> {
  const channel = appState.selectedChannel;
  const content = composer.value;
  if (!channel || content.trim().length === 0) return;
  const tempId = `pending-${Date.now()}-${pendingSeq++}`;
  const optimistic: Message = {
    id: tempId,
    channel_id: channel.id,
    content,
    timestamp: new Date().toISOString(),
    author: appState.user,
    pending: true,
    attachments: [],
    nonce: tempId,
  };
  appState.messages.push(optimistic);
  appendMessage(optimistic, true);
  feed.scrollTop = feed.scrollHeight;
  composer.value = "";
  autoGrow();
  sendButton.disabled = true;
  showComposerError(null);

  try {
    const sent = await ipc.sendMessage(channel.id, content, null);
    appState.messages = appState.messages.map((m) => (m.id === tempId ? sent : m));
    const node = feed.querySelector<HTMLElement>(`[data-message-id="${cssEscape(tempId)}"]`);
    if (node) {
      const replacement = messageNode(sent, node.classList.contains("grouped"), true);
      node.replaceWith(replacement);
    }
  } catch (error) {
    appState.messages = appState.messages.map((m) =>
      m.id === tempId ? { ...m, pending: false, failed: true } : m,
    );
    const node = feed.querySelector<HTMLElement>(`[data-message-id="${cssEscape(tempId)}"]`);
    if (node) node.classList.add("failed");
    showComposerError(error instanceof Error ? error.message : "Message not sent.");
  }
}

function cssEscape(value: string): string {
  return value.replace(/["\\]/g, "\\$&");
}

/* ---------------- gateway ---------------- */

function updateConnection(stateName: string, ping?: number | null, message?: string | null): void {
  appState.gateway = { state: stateName as typeof appState.gateway.state, ping: ping ?? null };
  conn.className = `conn ${stateName}`;
  const label =
    stateName === "ready" || stateName === "connected"
      ? "Connected"
      : stateName === "reconnecting"
        ? "Reconnecting"
        : stateName === "error"
          ? "Error"
          : "Offline";
  const pingText = ping != null ? ` · ${Math.round(ping)} ms` : "";
  connText.textContent = `${label}${pingText}`;
  conn.title = message ?? label;
}

void onGatewayState((state) => updateConnection(state.state, state.ping, state.message));

void onGatewayEvent((payload) => {
  if (payload.event === "MESSAGE_CREATE") {
    const message = payload.data as Message;
    if (!message || appState.selectedChannel?.id !== message.channel_id) return;
    if (appState.messages.some((m) => m.id === message.id)) return;
    appState.messages.push(message);
    appendMessage(message, true);
    const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 140;
    if (nearBottom) feed.scrollTop = feed.scrollHeight;
  }
});

updateConnection("offline", null, "Connecting…");
void boot();
