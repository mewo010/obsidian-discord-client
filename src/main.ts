import {
  ipc,
  onFileDrop,
  onGatewayEvent,
  onGatewayState,
  onUploadProgress,
  type UploadInput,
} from "./api";
import {
  appState,
  avatarColor,
  dmName,
  displayName,
  formatDay,
  formatSize,
  groupChannels,
  guildIconUrl,
  initials,
  sameDay,
  sortMessages,
  type Channel,
  type FriendsTab,
  type Guild,
  type Member,
  type Message,
  type MessageDelete,
  type MessageUpdate,
  type PresenceEvent,
  type ReactionEvent,
  type TypingStartEvent,
  type UploadProgress,
  type User,
} from "./state";
import {
  closeModal,
  closePalette,
  confirmDialog,
  friendRow,
  initPalette,
  messageNode,
  openPalette,
  refreshReactions,
  renderMemberList,
  setPaletteItems,
  startInlineEdit,
  typingText,
  type PaletteItem,
  type RenderContext,
  type UiActions,
} from "./ui";

const GROUP_WINDOW_MS = 7 * 60 * 1000;
const MAX_MOUNTED = 200;
const TYPING_TIMEOUT_MS = 9000;
const MAX_FILE_BYTES = 25 * 1024 * 1024;

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

/* ---------------- element handles ---------------- */

const loginRoot = el("login");
const loginCard = loginRoot.querySelector(".login-card") as HTMLElement;
const loginForm = el<HTMLFormElement>("login-form");
const tokenInput = el<HTMLInputElement>("token");
const loginError = el("login-error");
const appRoot = el("app");
const guildList = el("guild-list");
const homeBtn = el<HTMLButtonElement>("home-btn");
const meBtn = el<HTMLButtonElement>("me");
const sidebarTitle = el("sidebar-title");
const sidebarClose = el<HTMLButtonElement>("sidebar-close");
const friendsTabs = el("friends-tabs");
const channelList = el("channel-list");
const backBtn = el<HTMLButtonElement>("back-btn");
const backLabel = el("back-label");
const crumbServer = el("crumb-server");
const crumbChannel = el("crumb-channel");
const chatTopic = el("chat-topic");
const conn = el("conn");
const connText = el("conn-text");
const toggleMembers = el<HTMLButtonElement>("toggle-members");
const feed = el("feed");
const typingRow = el("typing");
const typingTextNode = el("typing-text");
const membersPanel = el("members");
const membersTitle = el("members-title");
const membersClose = el<HTMLButtonElement>("members-close");
const memberList = el("member-list");
const replyBar = el("reply-bar");
const replyName = el("reply-name");
const replyClose = el<HTMLButtonElement>("reply-close");
const uploadBar = el("upload-bar");
const uploadList = el("upload-list");
const uploadFill = el("upload-progress-fill");
const composerError = el("composer-error");
const attachBtn = el<HTMLButtonElement>("attach-btn");
const composer = el<HTMLTextAreaElement>("composer");
const sendBtn = el<HTMLButtonElement>("send");
const fileInput = el<HTMLInputElement>("file-input");
const dropOverlay = el("drop-overlay");
const accountMenu = el("account-menu");
const accountName = el("account-name");
const logoutBtn = el<HTMLButtonElement>("logout");

let localSeq = 0;
let loadingOlder = false;
let hasMoreHistory = true;
const typingTimers = new Map<string, Map<string, number>>();
const messageIndex = new Map<string, Message>();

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

/* ---------------- window controls ---------------- */

el("win-min").addEventListener("click", () => void ipc.windowMinimize());
el("win-max").addEventListener("click", () => void ipc.windowToggleMaximize());
el("win-close").addEventListener("click", () => void ipc.windowClose());

/* ---------------- boot ---------------- */

async function boot(): Promise<void> {
  initPalette();
  wireUi();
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
  if (accountName) accountName.textContent = displayName(user);
  updateConnection("offline", null, null);
  renderRail();
  await ipc.startGateway();
  await loadGuilds();
  await openDms();
}

/* ---------------- rail ---------------- */

function railButton(label: string, className: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `rail-item ${className}`;
  button.title = label;
  button.setAttribute("aria-label", label);
  return button;
}

function renderRail(): void {
  guildList.replaceChildren();
  for (const guild of appState.guilds) {
    const button = railButton(guild.name, "guild");
    button.dataset.guildId = guild.id;
    const url = guildIconUrl(guild);
    if (url) {
      const image = document.createElement("img");
      image.src = url;
      image.alt = "";
      image.loading = "lazy";
      button.appendChild(image);
    } else {
      const span = document.createElement("span");
      span.className = "guild-initials";
      span.textContent = initials(guild.name);
      span.style.background = `linear-gradient(135deg, ${avatarColor(guild.id)}, rgba(15,15,22,0.92))`;
      button.appendChild(span);
    }
    button.addEventListener("click", () => void openGuild(guild));
    guildList.appendChild(button);
  }
  markActive();
}

function markActive(): void {
  for (const node of guildList.querySelectorAll<HTMLElement>(".rail-item")) {
    node.classList.toggle(
      "active",
      appState.selectedGuild !== null && node.dataset.guildId === appState.selectedGuild,
    );
  }
  homeBtn.classList.toggle("active", appState.selectedGuild === null);
}

async function loadGuilds(): Promise<void> {
  try {
    appState.guilds = await ipc.getGuilds();
    renderRail();
    refreshPaletteItems();
  } catch (error) {
    channelList.replaceChildren(statusLine(readError(error)));
  }
}

function statusLine(text: string): HTMLElement {
  const node = document.createElement("div");
  node.className = "sidebar-status";
  node.textContent = text;
  return node;
}

function readError(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

/* ---------------- sidebar ---------------- */

async function openDms(): Promise<void> {
  appState.selectedGuild = null;
  markActive();
  sidebarTitle.textContent = "Direct Messages";
  friendsTabs.hidden = false;
  syncFriendTabs();
  channelList.replaceChildren(statusLine("Loading direct messages…"));
  try {
    appState.dms = await ipc.getDms();
    appState.relationships = await ipc.getRelationships().catch(() => []);
    renderDmsSidebar();
    refreshPaletteItems();
  } catch (error) {
    channelList.replaceChildren(statusLine(readError(error)));
  }
}

async function openGuild(guild: Guild): Promise<void> {
  appState.selectedGuild = guild.id;
  markActive();
  sidebarTitle.textContent = guild.name;
  friendsTabs.hidden = true;
  channelList.replaceChildren(statusLine("Loading channels…"));
  try {
    const channels = appState.channels.get(guild.id) ?? (await ipc.getGuildChannels(guild.id));
    appState.channels.set(guild.id, channels);
    renderChannelList(groupChannels(channels));
    refreshPaletteItems();
    void loadMembers(guild.id);
    if (appState.selectedChannel?.guild_id !== guild.id) {
      const first = channels
        .filter((channel) => channel.type === 0)
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0];
      if (first) await openChannel(first);
    }
  } catch (error) {
    channelList.replaceChildren(statusLine(readError(error)));
  }
}

function channelButton(channel: Channel, dm: boolean): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "channel";
  button.dataset.channelId = channel.id;
  if (appState.selectedChannel?.id === channel.id) button.classList.add("active");
  const glyph = document.createElement("span");
  glyph.className = "channel-glyph";
  glyph.textContent = dm ? "@" : "#";
  const name = document.createElement("span");
  name.className = "channel-name";
  name.textContent = dm ? dmName(channel, appState.user?.id ?? "") : (channel.name ?? "channel");
  button.append(glyph, name);
  button.addEventListener("click", () => void openChannel(channel));
  return button;
}

function renderChannelList(groups: ReturnType<typeof groupChannels>): void {
  channelList.replaceChildren();
  for (const group of groups) {
    if (group.name) {
      const heading = document.createElement("div");
      heading.className = "channel-category";
      heading.textContent = group.name;
      channelList.appendChild(heading);
    }
    for (const channel of group.channels) {
      channelList.appendChild(channelButton(channel, false));
    }
  }
  if (channelList.childElementCount === 0) {
    channelList.appendChild(statusLine("This server has no text channels."));
  }
}

function renderDmsSidebar(): void {
  channelList.replaceChildren();
  if (appState.friendsTab === "add") {
    const form = document.createElement("div");
    form.className = "add-friend";
    const input = document.createElement("input");
    input.className = "add-friend-input";
    input.placeholder = "Discord username";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "primary small";
    button.textContent = "Send request";
    const note = document.createElement("div");
    note.className = "add-friend-note";
    const submit = (): void => {
      const username = input.value.trim();
      if (!username) {
        note.textContent = "Type a username first.";
        return;
      }
      note.textContent = "Sending…";
      ipc
        .addFriend(username)
        .then((relationship) => {
          note.textContent = `Request sent to ${displayName(relationship.user ?? null)}.`;
          input.value = "";
          return ipc.getRelationships();
        })
        .then((list) => {
          appState.relationships = list;
          refreshPaletteItems();
        })
        .catch((error: unknown) => {
          note.textContent = readError(error);
        });
    };
    button.addEventListener("click", submit);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") submit();
    });
    form.append(input, button, note);
    channelList.appendChild(form);
    return;
  }

  const tab = appState.friendsTab;
  const friends = appState.relationships.filter((relationship) => {
    if (tab === "blocked") return relationship.type === 2;
    if (tab === "pending") return relationship.type === 3 || relationship.type === 4;
    return relationship.type === 1;
  });
  const heading = document.createElement("div");
  heading.className = "channel-category";
  heading.textContent =
    tab === "blocked" ? "BLOCKED" : tab === "pending" ? "PENDING" : "FRIENDS";
  channelList.appendChild(heading);

  if (friends.length === 0) {
    channelList.appendChild(
      statusLine(
        tab === "blocked"
          ? "No blocked users."
          : tab === "pending"
            ? "No pending requests."
            : "No friends to show.",
      ),
    );
  }
  for (const relationship of friends) {
    if (tab === "online" && (appState.presences.get(relationship.user?.id ?? "") ?? "offline") === "offline") {
      continue;
    }
    channelList.appendChild(
      friendRow(relationship, appState.presences, (user) => openDmWith(user.id)),
    );
  }

  if (tab === "online" || tab === "all") {
    const dmHeading = document.createElement("div");
    dmHeading.className = "channel-category";
    dmHeading.textContent = "DIRECT MESSAGES";
    channelList.appendChild(dmHeading);
    if (appState.dms.length === 0) {
      channelList.appendChild(statusLine("No direct messages yet."));
    }
    for (const channel of appState.dms) {
      channelList.appendChild(channelButton(channel, true));
    }
  }
}

function syncFriendTabs(): void {
  for (const button of friendsTabs.querySelectorAll<HTMLButtonElement>("button")) {
    button.classList.toggle("active", button.dataset.tab === appState.friendsTab);
  }
}

async function openDmWith(userId: string): Promise<void> {
  if (!userId) return;
  const existing = appState.dms.find((channel) => channel.recipients?.some((u) => u.id === userId));
  if (existing) {
    await openChannel(existing);
    return;
  }
  appState.selectedGuild = null;
  await openDms();
  const match = appState.dms.find((channel) => channel.recipients?.some((u) => u.id === userId));
  if (match) await openChannel(match);
}

/* ---------------- chat ---------------- */

async function openChannel(channel: Channel): Promise<void> {
  appState.selectedChannel = channel;
  appState.replyTo = null;
  updateReplyBar();
  clearPendingFiles();
  hasMoreHistory = true;
  appRoot.classList.remove("show-sidebar");
  for (const node of channelList.querySelectorAll<HTMLElement>(".channel")) {
    node.classList.toggle("active", node.dataset.channelId === channel.id);
  }
  updateHeader(channel);
  composer.disabled = false;
  composer.placeholder = `Message ${channel.type === 1 || channel.type === 3 ? dmName(channel, appState.user?.id ?? "") : `#${channel.name ?? ""}`}`;
  feed.replaceChildren(statusLine("Loading messages…"));
  typingTextNode.textContent = "";
  typingRow.classList.remove("active");
  membersPanel.hidden = true;
  appRoot.classList.remove("members-open");
  try {
    const messages = await ipc.getMessages(channel.id, null, 50);
    appState.messages = sortMessages(messages);
    renderFeed();
    if (channel.guild_id) void loadMembers(channel.guild_id);
  } catch (error) {
    feed.replaceChildren(statusLine(readError(error)));
  }
  updateComposerState();
  composer.focus();
}

function updateHeader(channel: Channel): void {
  const guild = appState.guilds.find((item) => item.id === channel.guild_id);
  const isDm = !guild;
  crumbServer.textContent = isDm ? "Direct Messages" : (guild?.name ?? "Server");
  crumbChannel.textContent = isDm
    ? dmName(channel, appState.user?.id ?? "")
    : `#${channel.name ?? "channel"}`;
  backLabel.textContent = isDm ? "Back to All Chats" : "Back to Channels";
  chatTopic.textContent = channel.topic ?? "";
  chatTopic.hidden = !channel.topic;
  membersTitle.textContent = isDm ? "Profile" : "Members";
}

function renderFeed(): void {
  feed.replaceChildren();
  messageIndex.clear();
  let previous: Message | null = null;
  for (const message of appState.messages) {
    if (!previous || !sameDay(previous.timestamp, message.timestamp)) {
      feed.appendChild(daySeparator(message.timestamp));
    }
    const grouped = previous ? isGrouped(previous, message) : false;
    feed.appendChild(messageNode(message, renderContext(), grouped));
    messageIndex.set(message.id, message);
    previous = message;
  }
  if (appState.messages.length === 0) {
    feed.appendChild(statusLine("No messages here yet. Say hello."));
  }
  trimFeed();
  scrollToBottom();
}

function isGrouped(previous: Message, message: Message): boolean {
  if (!previous.author || !message.author) return false;
  if (previous.author.id !== message.author.id) return false;
  if (message.message_reference) return false;
  const first = previous.timestamp ? Date.parse(previous.timestamp) : 0;
  const second = message.timestamp ? Date.parse(message.timestamp) : 0;
  if (!first || !second) return false;
  return second - first < GROUP_WINDOW_MS && sameDay(previous.timestamp, message.timestamp);
}

function daySeparator(timestamp: string | null | undefined): HTMLElement {
  const node = document.createElement("div");
  node.className = "day-sep";
  const line = document.createElement("span");
  line.className = "day-text";
  line.textContent = formatDay(timestamp);
  node.appendChild(line);
  return node;
}

function isNearBottom(): boolean {
  return feed.scrollHeight - feed.scrollTop - feed.clientHeight < 90;
}

function scrollToBottom(): void {
  feed.scrollTop = feed.scrollHeight;
}

function trimFeed(): void {
  while (appState.messages.length > MAX_MOUNTED) {
    const oldest = appState.messages.shift();
    if (!oldest) break;
    messageIndex.delete(oldest.id);
    const node = feed.querySelector<HTMLElement>(`.msg[data-id="${CSS.escape(oldest.id)}"]`);
    node?.remove();
    const first = feed.firstElementChild;
    if (first && first.classList.contains("day-sep")) {
      const next = first.nextElementSibling;
      if (next && next.classList.contains("day-sep")) first.remove();
    }
  }
}

function appendMessage(message: Message, scroll: boolean): void {
  if (!appState.selectedChannel || message.channel_id !== appState.selectedChannel.id) return;
  if (messageIndex.has(message.id)) return;
  const previous = appState.messages[appState.messages.length - 1] ?? null;
  const near = isNearBottom();
  if (!previous || !sameDay(previous.timestamp, message.timestamp)) {
    feed.appendChild(daySeparator(message.timestamp));
  }
  const grouped = previous ? isGrouped(previous, message) : false;
  feed.appendChild(messageNode(message, renderContext(), grouped));
  appState.messages.push(message);
  messageIndex.set(message.id, message);
  trimFeed();
  if (scroll && near) scrollToBottom();
  else if (scroll) scrollToBottom();
}

function rerenderMessage(message: Message): void {
  const existing = feed.querySelector<HTMLElement>(`.msg[data-id="${CSS.escape(message.id)}"]`);
  if (!existing) return;
  const grouped = existing.classList.contains("grouped");
  existing.replaceWith(messageNode(message, renderContext(), grouped));
}

async function loadOlder(): Promise<void> {
  const channel = appState.selectedChannel;
  if (!channel || loadingOlder || !hasMoreHistory) return;
  const first = appState.messages[0];
  if (!first) return;
  loadingOlder = true;
  const heightBefore = feed.scrollHeight;
  const scrollBefore = feed.scrollTop;
  try {
    const older = sortMessages(await ipc.getMessages(channel.id, first.id, 50));
    if (older.length === 0) {
      hasMoreHistory = false;
      return;
    }
    const fragment = document.createDocumentFragment();
    let previous: Message | null = null;
    for (const message of older) {
      if (!previous || !sameDay(previous.timestamp, message.timestamp)) {
        fragment.appendChild(daySeparator(message.timestamp));
      }
      fragment.appendChild(
        messageNode(message, renderContext(), previous ? isGrouped(previous, message) : false),
      );
      messageIndex.set(message.id, message);
      previous = message;
    }
    feed.insertBefore(fragment, feed.firstChild);
    appState.messages = [...older, ...appState.messages];
    trimFeed();
    feed.scrollTop = feed.scrollHeight - heightBefore + scrollBefore;
  } catch (error) {
    composerError.textContent = readError(error);
    composerError.hidden = false;
  } finally {
    loadingOlder = false;
  }
}

feed.addEventListener("scroll", () => {
  if (feed.scrollTop < 60) void loadOlder();
});

/* ---------------- members ---------------- */

async function loadMembers(guildId: string): Promise<void> {
  try {
    const members = appState.members.get(guildId) ?? (await ipc.getGuildMembers(guildId));
    appState.members.set(guildId, members);
    if (appState.selectedChannel?.guild_id === guildId && !membersPanel.hidden) {
      renderMembers();
    }
  } catch {
    /* The member list is optional; a missing permission must not break the chat. */
  }
}

function renderMembers(): void {
  const guildId = appState.selectedChannel?.guild_id;
  const channel = appState.selectedChannel;
  if (!channel) return;
  if (!guildId) {
    memberList.replaceChildren();
    const recipient = (channel.recipients ?? []).find((user) => user.id !== appState.user?.id);
    if (!recipient) {
      memberList.appendChild(statusLine("No profile to show."));
      return;
    }
    const card = document.createElement("div");
    card.className = "profile-card";
    const name = document.createElement("div");
    name.className = "profile-name";
    name.textContent = displayName(recipient);
    const handle = document.createElement("div");
    handle.className = "profile-handle";
    handle.textContent = recipient.username ? `@${recipient.username}` : "";
    const status = document.createElement("div");
    status.className = "profile-status";
    const state = appState.presences.get(recipient.id) ?? "offline";
    status.textContent = state === "offline" ? "Offline" : state === "idle" ? "Idle" : state === "dnd" ? "Do not disturb" : "Online";
    card.append(name, handle, status);
    memberList.appendChild(card);
    return;
  }
  const members: Member[] = appState.members.get(guildId) ?? [];
  renderMemberList(memberList, members, appState.presences, (user) => {
    void openDmWith(user.id);
  });
}

/* ---------------- render context ---------------- */

const actions: UiActions = {
  reply(message) {
    appState.replyTo = message;
    updateReplyBar();
    composer.focus();
  },
  edit(message) {
    startInlineEdit(message, renderContext());
  },
  remove(message) {
    const preview = message.content.trim().slice(0, 80) || "this message";
    confirmDialog(
      "Delete message",
      `Delete “${preview}”? This cannot be undone.`,
      "Delete",
      () => {
        void ipc
          .deleteMessage(message.channel_id, message.id)
          .then(() => removeMessage(message.id))
          .catch((error: unknown) => setComposerError(readError(error)));
      },
    );
  },
  toggleReaction(message, emoji, active) {
    void toggleReaction(message, emoji, active);
  },
  copy(message) {
    void navigator.clipboard.writeText(message.content).then(() => setComposerError(null));
  },
  jump(messageId) {
    const node = feed.querySelector<HTMLElement>(`.msg[data-id="${CSS.escape(messageId)}"]`);
    if (!node) {
      void jumpToHistory(messageId);
      return;
    }
    node.scrollIntoView({ block: "center", behavior: "smooth" });
    node.classList.add("flash");
    setTimeout(() => node.classList.remove("flash"), 1000);
  },
  openUrl(url) {
    void ipc.openUrl(url).catch((error: unknown) => setComposerError(readError(error)));
  },
  saveEdit(message, content) {
    void ipc
      .editMessage(message.channel_id, message.id, content)
      .then((updated) => {
        const merged: Message = { ...message, content: updated.content, edited_timestamp: updated.edited_timestamp ?? new Date().toISOString() };
        applyMessage(merged);
      })
      .catch((error: unknown) => setComposerError(readError(error)));
  },
};

async function jumpToHistory(messageId: string): Promise<void> {
  const channel = appState.selectedChannel;
  if (!channel) return;
  try {
    const older = sortMessages(await ipc.getMessages(channel.id, messageId, 50));
    if (older.length === 0) return;
    const exist = new Set(appState.messages.map((message) => message.id));
    const missing = older.filter((message) => !exist.has(message.id));
    if (missing.length === 0) return;
    const fragment = document.createDocumentFragment();
    let previous: Message | null = null;
    for (const message of missing) {
      fragment.appendChild(
        messageNode(message, renderContext(), previous ? isGrouped(previous, message) : false),
      );
      messageIndex.set(message.id, message);
      previous = message;
    }
    feed.insertBefore(fragment, feed.firstChild);
    appState.messages = [...missing, ...appState.messages];
    trimFeed();
    const node = feed.querySelector<HTMLElement>(`.msg[data-id="${CSS.escape(messageId)}"]`);
    node?.scrollIntoView({ block: "center", behavior: "smooth" });
  } catch {
    /* A failed jump keeps the feed as it is. */
  }
}

function userNamesMap(): Map<string, string> {
  const names = new Map<string, string>();
  if (appState.user) names.set(appState.user.id, displayName(appState.user));
  for (const message of appState.messages) {
    if (message.author) names.set(message.author.id, displayName(message.author));
    for (const mention of message.mentions ?? []) names.set(mention.id, displayName(mention));
  }
  for (const channel of appState.dms) {
    for (const user of channel.recipients ?? []) names.set(user.id, displayName(user));
  }
  const guildId = appState.selectedChannel?.guild_id;
  if (guildId) {
    for (const member of appState.members.get(guildId) ?? []) {
      if (member.user) names.set(member.user.id, displayName(member.user));
    }
  }
  return names;
}

function channelNamesMap(): Map<string, string> {
  const names = new Map<string, string>();
  for (const channels of appState.channels.values()) {
    for (const channel of channels) {
      if (channel.name) names.set(channel.id, channel.name);
    }
  }
  return names;
}

function renderContext(): RenderContext {
  return {
    actions,
    userNames: userNamesMap(),
    channelNames: channelNamesMap(),
    currentUserId: appState.user?.id ?? "",
    resolve: (id) => messageIndex.get(id),
  };
}

/* ---------------- message mutations ---------------- */

function applyMessage(message: Message): void {
  const index = appState.messages.findIndex((item) => item.id === message.id);
  if (index >= 0) appState.messages[index] = message;
  messageIndex.set(message.id, message);
  rerenderMessage(message);
}

function removeMessage(messageId: string): void {
  appState.messages = appState.messages.filter((message) => message.id !== messageId);
  messageIndex.delete(messageId);
  const node = feed.querySelector<HTMLElement>(`.msg[data-id="${CSS.escape(messageId)}"]`);
  node?.remove();
}

async function toggleReaction(
  message: Message,
  emoji: { id?: string | null; name?: string | null; animated?: boolean },
  active: boolean,
): Promise<void> {
  const current = messageIndex.get(message.id) ?? message;
  const reactions = (current.reactions ?? []).map((reaction) => ({ ...reaction }));
  const name = emoji.name ?? "";
  const id = emoji.id ?? null;
  const match = reactions.find(
    (reaction) => (reaction.emoji.id ?? null) === id && (reaction.emoji.name ?? "") === name,
  );
  if (active) {
    if (match) {
      match.count += match.me ? 0 : 1;
      match.me = true;
    } else {
      reactions.push({ count: 1, me: true, emoji: { id, name, animated: emoji.animated } });
    }
  } else if (match) {
    match.count -= 1;
    match.me = false;
  }
  const next: Message = { ...current, reactions: reactions.filter((reaction) => reaction.count > 0) };
  applyMessage(next);

  const param = id ? `${name}:${id}` : name;
  try {
    if (active) await ipc.addReaction(current.channel_id, current.id, param);
    else await ipc.removeReaction(current.channel_id, current.id, param);
  } catch (error) {
    applyMessage(current);
    setComposerError(readError(error));
  }
}

/* ---------------- typing ---------------- */

function handleTyping(event: TypingStartEvent): void {
  const channel = appState.selectedChannel;
  if (!channel || event.channel_id !== channel.id) return;
  if (!event.user_id || event.user_id === appState.user?.id) return;
  const names = userNamesMap();
  const name = names.get(event.user_id);
  if (!name) return;
  let channelTimers = typingTimers.get(event.channel_id);
  if (!channelTimers) {
    channelTimers = new Map();
    typingTimers.set(event.channel_id, channelTimers);
  }
  const existing = channelTimers.get(name);
  if (existing) window.clearTimeout(existing);
  channelTimers.set(
    name,
    window.setTimeout(() => {
      channelTimers?.delete(name);
      updateTypingRow();
    }, TYPING_TIMEOUT_MS),
  );
  updateTypingRow();
}

function updateTypingRow(): void {
  const channel = appState.selectedChannel;
  if (!channel) return;
  const timers = typingTimers.get(channel.id);
  const names = timers ? [...timers.keys()] : [];
  const text = typingText(names);
  typingTextNode.textContent = text;
  typingRow.classList.toggle("active", text.length > 0);
}

/* ---------------- gateway ---------------- */

function handleGatewayEvent(name: string, data: unknown): void {
  switch (name) {
    case "READY":
      appState.connected = true;
      break;
    case "MESSAGE_CREATE":
      handleCreated(data as Message);
      break;
    case "MESSAGE_UPDATE":
      handleUpdated(data as MessageUpdate);
      break;
    case "MESSAGE_DELETE":
      handleDeleted(data as MessageDelete);
      break;
    case "MESSAGE_REACTION_ADD":
      handleReaction(data as ReactionEvent, true);
      break;
    case "MESSAGE_REACTION_REMOVE":
      handleReaction(data as ReactionEvent, false);
      break;
    case "TYPING_START":
      handleTyping(data as TypingStartEvent);
      break;
    case "PRESENCE_UPDATE":
      handlePresence(data as PresenceEvent);
      break;
    default:
      break;
  }
}

function handleCreated(message: Message): void {
  if (!message.channel_id) return;
  if (appState.messages.some((item) => item.id === message.id)) return;
  if (appState.selectedChannel?.id !== message.channel_id) return;
  appendMessage(message, true);
}

function handleUpdated(patch: MessageUpdate): void {
  const current = messageIndex.get(patch.id);
  if (!current) return;
  const next: Message = {
    ...current,
    content: patch.content ?? current.content,
    edited_timestamp: patch.edited_timestamp ?? current.edited_timestamp ?? new Date().toISOString(),
  };
  applyMessage(next);
}

function handleDeleted(payload: MessageDelete): void {
  removeMessage(payload.id);
}

function handleReaction(event: ReactionEvent, add: boolean): void {
  const current = messageIndex.get(event.message_id);
  if (!current) return;
  const reactions = (current.reactions ?? []).map((reaction) => ({ ...reaction }));
  const name = event.emoji.name ?? "";
  const id = event.emoji.id ?? null;
  const match = reactions.find(
    (reaction) => (reaction.emoji.id ?? null) === id && (reaction.emoji.name ?? "") === name,
  );
  if (add) {
    if (match) {
      match.count += 1;
      if (event.user_id === appState.user?.id) match.me = true;
    } else {
      reactions.push({
        count: 1,
        me: event.user_id === appState.user?.id,
        emoji: { id, name, animated: event.emoji.animated },
      });
    }
  } else if (match) {
    match.count -= 1;
    if (event.user_id === appState.user?.id) match.me = false;
  }
  const next: Message = { ...current, reactions: reactions.filter((reaction) => reaction.count > 0) };
  const index = appState.messages.findIndex((item) => item.id === current.id);
  if (index >= 0) appState.messages[index] = next;
  messageIndex.set(next.id, next);
  const node = feed.querySelector<HTMLElement>(`.msg[data-id="${CSS.escape(next.id)}"]`);
  if (node) refreshReactions(node, next, renderContext());
}

function handlePresence(event: PresenceEvent): void {
  if (!event.user_id) return;
  appState.presences.set(event.user_id, event.status || "offline");
  if (!membersPanel.hidden) renderMembers();
  if (appState.selectedGuild === null && appState.friendsTab === "online") renderDmsSidebar();
}

function updateConnection(
  state: "connected" | "ready" | "reconnecting" | "error" | "offline",
  ping: number | null,
  message: string | null,
): void {
  conn.className = `conn ${state}`;
  if (state === "ready" && ping) connText.textContent = `Online ${ping} ms`;
  else if (state === "ready") connText.textContent = "Online";
  else if (state === "connected") connText.textContent = "Connecting";
  else if (state === "reconnecting") connText.textContent = message ?? "Reconnecting";
  else if (state === "error") connText.textContent = message ?? "Error";
  else connText.textContent = "Offline";
}

/* ---------------- composer ---------------- */

function autoGrow(): void {
  composer.style.height = "auto";
  composer.style.height = `${Math.min(composer.scrollHeight, 160)}px`;
}

function updateComposerState(): void {
  const hasText = composer.value.trim().length > 0;
  sendBtn.disabled = (!hasText && appState.pendingFiles.length === 0) || appState.uploading;
  composer.classList.toggle("has-content", hasText);
}

function setComposerError(message: string | null): void {
  composerError.textContent = message ?? "";
  composerError.hidden = !message;
}

function updateReplyBar(): void {
  const message = appState.replyTo;
  replyBar.hidden = !message;
  if (message) {
    replyName.textContent = displayName(message.author);
    const text = message.content.slice(0, 90) || "(no text)";
    const preview = replyBar.querySelector("#reply-text");
    if (preview) preview.textContent = text;
  }
}

function clearPendingFiles(): void {
  for (const file of appState.pendingFiles) {
    if (file.previewUrl) URL.revokeObjectURL(file.previewUrl);
  }
  appState.pendingFiles = [];
  renderPendingFiles();
}

function addFiles(files: File[]): void {
  for (const file of files) {
    if (file.size > MAX_FILE_BYTES) {
      setComposerError(`${file.name} is larger than 25 MB.`);
      continue;
    }
    if (file.size === 0) {
      setComposerError(`${file.name} is empty.`);
      continue;
    }
    const preview = file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined;
    appState.pendingFiles.push({ name: file.name, size: file.size, file, previewUrl: preview });
  }
  renderPendingFiles();
  updateComposerState();
}

function addDroppedPaths(paths: string[]): void {
  for (const path of paths) {
    const name = path.split(/[\\/]/).pop() ?? "file";
    if (appState.pendingFiles.some((item) => item.path === path)) continue;
    appState.pendingFiles.push({ name, size: 0, path });
  }
  renderPendingFiles();
  updateComposerState();
}

function renderPendingFiles(): void {
  const files = appState.pendingFiles;
  uploadBar.hidden = files.length === 0;
  uploadList.replaceChildren();
  files.forEach((file, index) => {
    const chip = document.createElement("div");
    chip.className = "upload-chip";
    if (file.previewUrl) {
      const image = document.createElement("img");
      image.className = "upload-thumb";
      image.src = file.previewUrl;
      image.alt = "";
      chip.appendChild(image);
    } else {
      const glyph = document.createElement("span");
      glyph.className = "upload-glyph";
      chip.appendChild(glyph);
    }
    const meta = document.createElement("span");
    meta.className = "upload-meta";
    const name = document.createElement("span");
    name.className = "upload-name";
    name.textContent = file.name;
    const size = document.createElement("span");
    size.className = "upload-size";
    size.textContent = file.size > 0 ? formatSize(file.size) : "Dropped file";
    meta.append(name, size);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "upload-remove";
    remove.setAttribute("aria-label", `Remove ${file.name}`);
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      const [removed] = appState.pendingFiles.splice(index, 1);
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      renderPendingFiles();
      updateComposerState();
    });
    chip.append(meta, remove);
    uploadList.appendChild(chip);
  });
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("Could not read the file."));
        return;
      }
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("Could not read the file."));
    reader.readAsDataURL(file);
  });
}

async function send(): Promise<void> {
  const channel = appState.selectedChannel;
  if (!channel || appState.uploading) return;
  const text = composer.value.trimEnd();
  const files = appState.pendingFiles.slice();
  if (!text.trim() && files.length === 0) return;
  const replyTo = appState.replyTo?.id ?? null;

  composer.value = "";
  autoGrow();
  appState.replyTo = null;
  updateReplyBar();
  clearPendingFiles();
  setComposerError(null);
  updateComposerState();
  sendBtn.disabled = true;

  localSeq += 1;
  const optimistic: Message = {
    id: `local-${Date.now()}-${localSeq}`,
    channel_id: channel.id,
    content: text,
    timestamp: new Date().toISOString(),
    author: appState.user,
    pending: true,
    message_reference: replyTo ? { message_id: replyTo } : null,
  };
  appendMessage(optimistic, true);

  try {
    let sent: Message;
    if (files.length > 0) {
      appState.uploading = true;
      sendBtn.disabled = true;
      const inputs: UploadInput[] = [];
      const paths: string[] = [];
      for (const file of files) {
        if (file.path) paths.push(file.path);
        else if (file.file) inputs.push({ filename: file.name, data: await fileToBase64(file.file) });
      }
      sent = inputs.length > 0
        ? await ipc.uploadFiles(channel.id, inputs, text, replyTo)
        : await ipc.uploadPaths(channel.id, paths, text, replyTo);
      appState.uploading = false;
      uploadFill.style.width = "0%";
    } else {
      sent = await ipc.sendMessage(channel.id, text, replyTo);
    }
    removeMessage(optimistic.id);
    if (appState.selectedChannel?.id === channel.id) appendMessage(sent, true);
  } catch (error) {
    appState.uploading = false;
    const node = feed.querySelector<HTMLElement>(`.msg[data-id="${CSS.escape(optimistic.id)}"]`);
    node?.classList.add("failed");
    setComposerError(readError(error));
  } finally {
    updateComposerState();
  }
}

composer.addEventListener("input", () => {
  autoGrow();
  updateComposerState();
  setComposerError(null);
});

composer.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    void send();
    return;
  }
  if (event.key === "ArrowUp" && composer.value.length === 0) {
    const lastOwn = [...appState.messages].reverse().find(
      (message) => message.author?.id === appState.user?.id && !message.pending,
    );
    if (lastOwn) {
      event.preventDefault();
      startInlineEdit(lastOwn, renderContext());
    }
  }
  if (event.key === "Escape" && appState.replyTo) {
    event.preventDefault();
    appState.replyTo = null;
    updateReplyBar();
  }
});

sendBtn.addEventListener("click", () => void send());
attachBtn.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  const files = Array.from(fileInput.files ?? []);
  fileInput.value = "";
  addFiles(files);
});
replyClose.addEventListener("click", () => {
  appState.replyTo = null;
  updateReplyBar();
});

/* ---------------- navigation ---------------- */

backBtn.addEventListener("click", () => {
  if (appRoot.classList.contains("show-sidebar")) {
    appRoot.classList.remove("show-sidebar");
    return;
  }
  appRoot.classList.toggle("show-sidebar");
});

sidebarClose.addEventListener("click", () => appRoot.classList.remove("show-sidebar"));

homeBtn.addEventListener("click", () => void openDms());

friendsTabs.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-tab]");
  if (!button) return;
  appState.friendsTab = (button.dataset.tab ?? "online") as FriendsTab;
  syncFriendTabs();
  renderDmsSidebar();
});

toggleMembers.addEventListener("click", () => {
  const open = membersPanel.hidden;
  membersPanel.hidden = !open;
  appRoot.classList.toggle("members-open", open);
  if (open) renderMembers();
});

membersClose.addEventListener("click", () => {
  membersPanel.hidden = true;
  appRoot.classList.remove("members-open");
});

meBtn.addEventListener("click", () => {
  accountMenu.hidden = !accountMenu.hidden;
});

document.addEventListener("click", (event) => {
  if (!accountMenu.hidden && !accountMenu.contains(event.target as Node) && event.target !== meBtn) {
    accountMenu.hidden = true;
  }
});

logoutBtn.addEventListener("click", () => {
  void ipc.logout().then(() => {
    appState.user = null;
    appState.selectedChannel = null;
    accountMenu.hidden = true;
    appRoot.hidden = true;
    loginRoot.hidden = false;
    setLoginLoading(false);
  });
});

/* ---------------- palette ---------------- */

function paletteItems(): PaletteItem[] {
  const items: PaletteItem[] = [];
  for (const guild of appState.guilds) {
    items.push({
      id: `guild:${guild.id}`,
      label: guild.name,
      hint: "Server",
      kind: "server",
      run: () => void openGuild(guild),
    });
    for (const channel of appState.channels.get(guild.id) ?? []) {
      if (channel.type !== 0) continue;
      items.push({
        id: `channel:${guild.id}:${channel.id}`,
        label: `#${channel.name ?? "channel"}`,
        hint: guild.name,
        kind: "channel",
        run: () => void openGuildChannel(guild, channel),
      });
    }
  }
  for (const channel of appState.dms) {
    items.push({
      id: `dm:${channel.id}`,
      label: dmName(channel, appState.user?.id ?? ""),
      hint: "Direct message",
      kind: "dm",
      run: () => void openChannel(channel),
    });
  }
  for (const relationship of appState.relationships) {
    if (relationship.type !== 1) continue;
    const name = relationship.nickname?.trim() || displayName(relationship.user);
    items.push({
      id: `friend:${relationship.id}`,
      label: name,
      hint: "Friend",
      kind: "friend",
      run: () => void openDmWith(relationship.user?.id ?? ""),
    });
  }
  return items;
}

function refreshPaletteItems(): void {
  setPaletteItems(paletteItems());
}

async function openGuildChannel(guild: Guild, channel: Channel): Promise<void> {
  if (appState.selectedGuild !== guild.id) await openGuild(guild);
  await openChannel(channel);
}

document.addEventListener("keydown", (event) => {
  const isPaletteKey = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k";
  if (isPaletteKey) {
    event.preventDefault();
    refreshPaletteItems();
    openPalette();
    return;
  }
  if (event.key === "Escape") {
    closePalette();
    closeModal();
    accountMenu.hidden = true;
    if (appRoot.classList.contains("show-sidebar")) appRoot.classList.remove("show-sidebar");
  }
});

/* ---------------- tauri events ---------------- */

async function initEvents(): Promise<void> {
  await onGatewayEvent((event) => handleGatewayEvent(event.event, event.data));
  await onGatewayState((state) =>
    updateConnection(state.state, state.ping ?? null, state.message ?? null),
  );
  await onUploadProgress((progress: UploadProgress) => {
    if (progress.total <= 0) return;
    uploadFill.style.width = `${Math.min(100, Math.round((progress.sent / progress.total) * 100))}%`;
  });
  await onFileDrop((phase, paths) => {
    if (phase === "enter") {
      if (appState.selectedChannel && !appState.uploading) dropOverlay.hidden = false;
      return;
    }
    dropOverlay.hidden = true;
    if (phase === "drop" && !appState.uploading) addDroppedPaths(paths);
  });
}

function wireUi(): void {
  accountMenu.hidden = true;
  updateReplyBar();
  renderPendingFiles();
  autoGrow();
  updateComposerState();
  void initEvents();
}

void boot();
