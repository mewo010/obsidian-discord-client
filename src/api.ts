import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { Channel, GatewayEvent, GatewayState, Guild, Message, User } from "./state";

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

export function onGatewayEvent(handler: (event: GatewayEvent) => void): Promise<UnlistenFn> {
  return listen<GatewayEvent>("gateway:event", (event) => handler(event.payload));
}

export function onGatewayState(handler: (state: GatewayState) => void): Promise<UnlistenFn> {
  return listen<GatewayState>("gateway:state", (event) => handler(event.payload));
}

export const ipc = {
  saveToken: (token: string) => call<User>("save_token", { token }),
  loadSession: () => call<User | null>("load_session"),
  logout: () => call<void>("logout"),
  startGateway: () => call<void>("start_gateway"),
  getGuilds: () => call<Guild[]>("get_guilds"),
  getGuildChannels: (guildId: string) => call<Channel[]>("get_guild_channels", { guildId }),
  getDms: () => call<Channel[]>("get_dms"),
  getMessages: (channelId: string, before?: string | null, limit = 50) =>
    call<Message[]>("get_messages", { channelId, before: before ?? null, limit }),
  sendMessage: (channelId: string, content: string, replyTo?: string | null) =>
    call<Message>("send_message", { channelId, content, replyTo: replyTo ?? null }),
  windowMinimize: () => call<void>("window_minimize"),
  windowToggleMaximize: () => call<void>("window_toggle_maximize"),
  windowClose: () => call<void>("window_close"),
};
