/* Mirror of the Rust models used by the IPC wrapper. */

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
}

export interface Channel {
  id: string;
  type: number;
  name?: string | null;
  guild_id?: string | null;
  parent_id?: string | null;
  position?: number | null;
  recipients?: User[];
}

export interface Attachment {
  id: string;
  filename: string;
  url: string;
  proxy_url?: string | null;
  size: number;
  content_type?: string | null;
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
  message_reference?: MessageReference | null;
  nonce?: string | null;
  pending?: boolean;
  failed?: boolean;
}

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

export interface MessagePage {
  channelId: string;
  before?: string | null;
  limit?: number;
}

export const appState = {
  user: null as User | null,
  guilds: [] as Guild[],
  dms: [] as Channel[],
  channels: new Map<string, Channel[]>(),
  selectedChannel: null as Channel | null,
  selectedGuild: null as string | null,
  messages: [] as Message[],
  gateway: { state: "offline", ping: null } as GatewayState,
};

export function channelLabel(channel: Channel): string {
  if (channel.name) return channel.name;
  const names = (channel.recipients ?? []).map((u) => displayName(u));
  if (names.length > 0) return names.join(", ");
  return channel.type === 1 ? "Direct message" : "Unnamed channel";
}

export function displayName(user: User | null | undefined): string {
  if (!user) return "Unknown user";
  const global = user.global_name?.trim();
  if (global) return global;
  if (user.username) return user.username;
  return "Unknown user";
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
        .filter((c) => c.parent_id === category.id && (c.type === 0 || c.type === 5))
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
    });
  }
  const loose = channels
    .filter((c) => !c.parent_id && (c.type === 0 || c.type === 5))
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  groups[0].channels = loose;
  return groups.filter((g) => g.channels.length > 0 || g.name);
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

export function mutateMessage(channelId: string, fn: (m: Message) => Message | null): void {
  const next: Message[] = [];
  for (const message of appState.messages) {
    if (message.channel_id !== channelId) {
      next.push(message);
      continue;
    }
    const changed = fn(message);
    if (changed) next.push(changed);
  }
  appState.messages = next;
}
