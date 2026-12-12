import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type {
  Channel,
  GatewayEvent,
  GatewayState,
  Guild,
  Member,
  Message,
  Relationship,
  UploadProgress,
  User,
} from "./state";

/** Every call to the Rust side goes through this file. */
async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw new Error(readableError(error));
  }
}

function readableError(error: unknown): string {
  if (typeof error === "string" && error.trim().length > 0) return error;
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Try again.";
}

export interface UploadInput {
  filename: string;
  data: string;
}

export function onGatewayEvent(handler: (event: GatewayEvent) => void): Promise<UnlistenFn> {
  return listen<GatewayEvent>("gateway:event", (event) => handler(event.payload));
}

export function onGatewayState(handler: (state: GatewayState) => void): Promise<UnlistenFn> {
  return listen<GatewayState>("gateway:state", (event) => handler(event.payload));
}

export function onUploadProgress(handler: (progress: UploadProgress) => void): Promise<UnlistenFn> {
  return listen<UploadProgress>("upload:progress", (event) => handler(event.payload));
}

export type DropPhase = "enter" | "drop" | "leave";

/** Native file drops give real paths, which the Rust side can read. */
export function onFileDrop(
  handler: (phase: DropPhase, paths: string[]) => void,
): Promise<UnlistenFn> {
  return getCurrentWebview().onDragDropEvent((event) => {
    const payload = event.payload;
    if (payload.type === "drop") handler("drop", [...payload.paths]);
    else if (payload.type === "enter" || payload.type === "over") handler("enter", []);
    else handler("leave", []);
  });
}

export const ipc = {
  saveToken: (token: string) => call<User>("save_token", { token }),
  loadSession: () => call<User | null>("load_session"),
  logout: () => call<void>("logout"),
  startGateway: () => call<void>("start_gateway"),
  getGuilds: () => call<Guild[]>("get_guilds"),
  getGuildChannels: (guildId: string) => call<Channel[]>("get_guild_channels", { guildId }),
  getGuildMembers: (guildId: string, limit = 100) =>
    call<Member[]>("get_guild_members", { guildId, limit }),
  getDms: () => call<Channel[]>("get_dms"),
  getMessages: (channelId: string, before?: string | null, limit = 50) =>
    call<Message[]>("get_messages", { channelId, before: before ?? null, limit }),
  getRelationships: () => call<Relationship[]>("get_relationships"),
  addFriend: (username: string) => call<Relationship>("add_friend", { username }),
  sendMessage: (channelId: string, content: string, replyTo?: string | null) =>
    call<Message>("send_message", { channelId, content, replyTo: replyTo ?? null }),
  editMessage: (channelId: string, messageId: string, content: string) =>
    call<Message>("edit_message", { channelId, messageId, content }),
  deleteMessage: (channelId: string, messageId: string) =>
    call<void>("delete_message", { channelId, messageId }),
  addReaction: (channelId: string, messageId: string, emoji: string) =>
    call<void>("add_reaction", { channelId, messageId, emoji }),
  removeReaction: (channelId: string, messageId: string, emoji: string) =>
    call<void>("remove_reaction", { channelId, messageId, emoji }),
  uploadFiles: (
    channelId: string,
    files: UploadInput[],
    content: string,
    replyTo?: string | null,
  ) => call<Message>("upload_files", { channelId, files, content, replyTo: replyTo ?? null }),
  uploadPaths: (channelId: string, paths: string[], content: string, replyTo?: string | null) =>
    call<Message>("upload_paths", { channelId, paths, content, replyTo: replyTo ?? null }),
  windowMinimize: () => call<void>("window_minimize"),
  windowToggleMaximize: () => call<void>("window_toggle_maximize"),
  windowClose: () => call<void>("window_close"),
  openUrl: (url: string) => call<void>("open_url", { url }),
};
