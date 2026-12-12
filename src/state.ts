/* Mirror of the Rust models, plus the small amount of shared UI state. */

export interface User {
  id: string;
  username: string;
  discriminator?: string | null;
  global_name?: string | null;
  avatar?: string | null;
  bot?: boolean;
}

export interface Guild {
  id: string;
  name: string;
  icon?: string | null;
  owner?: boolean;
}

export interface Channel {
  id: string;
  type: number;
  name?: string | null;
  guild_id?: string | null;
  parent_id?: string | null;
  position?: number | null;
  recipients?: User[];
  topic?: string | null;
}

export interface Attachment {
  id: string;
  filename: string;
  url: string;
  proxy_url?: string | null;
  size: number;
  content_type?: string | null;
  width?: number | null;
  height?: number | null;
}

export interface Emoji {
  id?: string | null;
  name?: string | null;
  animated?: boolean;
}

export interface Reaction {
  count: number;
  me: boolean;
  emoji: Emoji;
}

export interface EmbedImage {
  url?: string | null;
  proxy_url?: string | null;
  width?: number | null;
  height?: number | null;
}

export interface EmbedVideo {
  url?: string | null;
  width?: number | null;
  height?: number | null;
}

export interface Embed {
  type?: string | null;
  title?: string | null;
  description?: string | null;
  url?: string | null;
  site_name?: string | null;
  provider?: { name?: string | null } | null;
  author?: { name?: string | null; url?: string | null } | null;
  image?: EmbedImage | null;
  thumbnail?: EmbedImage | null;
  video?: EmbedVideo | null;
  fields?: { name: string; value: string; inline: boolean }[];
}

export interface MessageReference {
  message_id?: string | null;
  channel_id?: string | null;
  guild_id?: string | null;
}

export interface Message {
  id: string;
  channel_id: string;
  content: string;
  timestamp?: string | null;
  edited_timestamp?: string | null;
  author?: User | null;
  attachments?: Attachment[];
  embeds?: Embed[];
  reactions?: Reaction[];
  mentions?: User[];
  message_reference?: MessageReference | null;
  mention_everyone?: boolean;
  pinned?: boolean;
  message_type?: number;
  nonce?: string | null;
  pending?: boolean;
  failed?: boolean;
}

export interface MessageUpdate {
  id: string;
  channel_id: string;
  content?: string | null;
  edited_timestamp?: string | null;
}

export interface MessageDelete {
  id: string;
  channel_id: string;
}

export interface ReactionEvent {
  user_id: string;
  channel_id: string;
  message_id: string;
  emoji: Emoji;
}

export interface TypingStartEvent {
  channel_id: string;
  user_id: string;
  timestamp?: number | null;
}

export interface PresenceEvent {
  user_id: string;
  status: string;
}

export interface Member {
  user?: User | null;
  nick?: string | null;
  roles?: string[];
}

export interface Relationship {
  id: string;
  type: number;
  nickname?: string | null;
  user?: User | null;
}

export type FriendsTab = "online" | "all" | "pending" | "blocked" | "add";

export type GatewayStateName = "connected" | "ready" | "reconnecting" | "error" | "offline";

export interface GatewayState {
  state: GatewayStateName;
  ping?: number | null;
  message?: string | null;
}

export interface GatewayEvent {
  event: string;
  data: unknown;
}

/** What the markdown renderer needs: names for mentions and a link handler. */
export interface MarkdownContext {
  userNames: Map<string, string>;
  channelNames: Map<string, string>;
  currentUserId: string;
  onOpenUrl(url: string): void;
}

/** A file waiting in the composer. `path` comes from a drop, `file` from a picker. */
export interface PendingFile {
  name: string;
  size: number;
  path?: string;
  file?: File;
  previewUrl?: string;
}

export interface UploadProgress {
  sent: number;
  total: number;
}

export const appState = {
  user: null as User | null,
  guilds: [] as Guild[],
  dms: [] as Channel[],
  channels: new Map<string, Channel[]>(),
  members: new Map<string, Member[]>(),
  relationships: [] as Relationship[],
  presences: new Map<string, string>(),
  selectedGuild: null as string | null,
  selectedChannel: null as Channel | null,
  messages: [] as Message[],
  friendsTab: "online" as FriendsTab,
  gateway: { state: "offline", ping: null } as GatewayState,
  replyTo: null as Message | null,
  pendingFiles: [] as PendingFile[],
  uploading: false,
  editingId: null as string | null,
  connected: false,
};

export function displayName(user: User | null | undefined): string {
  if (!user) return "Unknown user";
  const global = user.global_name?.trim();
  if (global) return global;
  if (user.username) return user.username;
  return "Unknown user";
}

export function memberName(member: Member): string {
  const nick = member.nick?.trim();
  if (nick) return nick;
  return displayName(member.user ?? null);
}

export function channelLabel(channel: Channel): string {
  if (channel.name) return channel.name;
  const names = (channel.recipients ?? []).map((u) => displayName(u));
  if (names.length > 0) return names.join(", ");
  return channel.type === 1 ? "Direct message" : "Unnamed channel";
}

/** A direct message shows the recipients, never the id. */
export function dmName(channel: Channel, meId: string): string {
  const others = (channel.recipients ?? []).filter((user) => user.id !== meId);
  if (others.length > 0) return others.map((user) => displayName(user)).join(", ");
  return channelLabel(channel);
}

export function channelIsText(type: number): boolean {
  return [0, 5, 10, 11, 12].includes(type);
}

export interface ChannelGroup {
  name: string | null;
  channels: Channel[];
}

/** Splits a guild channel list into categories and their text channels. */
export function groupChannels(channels: Channel[]): ChannelGroup[] {
  const categories = channels
    .filter((c) => c.type === 4)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const groups: ChannelGroup[] = [{ name: null, channels: [] }];
  for (const category of categories) {
    groups.push({
      name: (category.name ?? "Category").toUpperCase(),
      channels: channels
        .filter((c) => c.parent_id === category.id && channelIsText(c.type))
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
    });
  }
  const loose = channels
    .filter((c) => !c.parent_id && channelIsText(c.type))
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  groups[0].channels = loose;
  return groups.filter((group) => group.channels.length > 0 || group.name);
}

const avatarPalette = ["#8b5cf6", "#a855f7", "#6366f1", "#7c3aed", "#c084fc", "#4f46e5"];

export function avatarColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return avatarPalette[hash % avatarPalette.length];
}

export function initials(name: string): string {
  const parts = name.replace(/[^\p{L}\p{N} _-]/gu, "").split(/[\s_-]+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function avatarUrl(user: User | null | undefined, size = 64): string | null {
  if (!user || !user.avatar) return null;
  const extension = user.avatar.startsWith("a_") ? "gif" : "png";
  return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${extension}?size=${size}`;
}

export function guildIconUrl(guild: Guild, size = 64): string | null {
  if (!guild.icon) return null;
  const extension = guild.icon.startsWith("a_") ? "gif" : "png";
  return `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.${extension}?size=${size}`;
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

export function formatDay(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export function sameDay(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const first = new Date(a);
  const second = new Date(b);
  if (Number.isNaN(first.getTime()) || Number.isNaN(second.getTime())) return false;
  return first.toDateString() === second.toDateString();
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Fuzzy match: characters of the query in order, with a bonus for word starts. */
export function fuzzyScore(query: string, text: string): number {
  const needle = query.trim().toLowerCase();
  const haystack = text.toLowerCase();
  if (needle.length === 0) return 1;
  let score = 0;
  let index = 0;
  let streak = 0;
  for (const char of needle) {
    const found = haystack.indexOf(char, index);
    if (found === -1) return 0;
    streak = found === index ? streak + 1 : 1;
    score += 1 + streak * 0.5;
    if (found === 0 || haystack[found - 1] === " " || haystack[found - 1] === "#") score += 2;
    index = found + 1;
  }
  return score - haystack.length * 0.01;
}

export function sortMessages(messages: Message[]): Message[] {
  return [...messages].sort((a, b) => {
    const first = a.timestamp ? Date.parse(a.timestamp) : 0;
    const second = b.timestamp ? Date.parse(b.timestamp) : 0;
    return first - second;
  });
}
