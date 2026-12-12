/**
 * Stage 2 rendering: messages, reactions, replies, inline edit, attachments,
 * embeds, the emoji picker, the member list, the confirm dialog and Ctrl+K.
 */
import {
  avatarColor,
  avatarUrl,
  displayName,
  formatSize,
  formatTime,
  initials,
  type Emoji,
  type MarkdownContext,
  type Member,
  type Message,
  type Reaction,
  type Relationship,
} from "./state";
import { emojiCdnUrl, renderMarkdown } from "./markdown";

export interface UiActions {
  reply(message: Message): void;
  edit(message: Message): void;
  remove(message: Message): void;
  toggleReaction(message: Message, emoji: Emoji, active: boolean): void;
  copy(message: Message): void;
  jump(messageId: string): void;
  openUrl(url: string): void;
  saveEdit(message: Message, content: string): void;
}

export interface RenderContext {
  actions: UiActions;
  userNames: Map<string, string>;
  channelNames: Map<string, string>;
  currentUserId: string;
  resolve(messageId: string): Message | undefined;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

const ICONS: Record<string, string> = {
  reply: "M9 14 4 9l5-5M4 9h7a6 6 0 0 1 6 6v3",
  smile: "M9 3a6 6 0 1 0 0 12A6 6 0 0 0 9 3zM6.5 7.5h.01M11.5 7.5h.01M6.5 11a3 3 0 0 0 5 0",
  pencil: "M11.5 2.5 15.5 6.5 6 16H2v-4z",
  trash: "M3 4h12M8 4V2h2v2M5 4l1 12h6l1-12",
  copy: "M6 2h8v10H6zM3 5v11h8",
  plus: "M9 3v12M3 9h12",
  close: "M4 4l10 10M14 4 4 14",
  chevron: "M11 4 6 9l5 5",
  menu: "M3 5h12M3 9h12M3 13h12",
};

export function icon(name: string, className = "icon"): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 18 18");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", className);
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICONS[name] ?? "");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.6");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.appendChild(path);
  return svg;
}

export function avatar(userId: string, name: string, avatarHash: string | null | undefined): HTMLElement {
  const url = avatarUrl({ id: userId, username: name, avatar: avatarHash ?? null });
  if (url) {
    const image = element("img", "avatar");
    image.src = url;
    image.alt = "";
    image.loading = "lazy";
    return image;
  }
  const fallback = element("span", "avatar avatar-fallback");
  fallback.textContent = initials(name);
  fallback.style.background = `linear-gradient(135deg, ${avatarColor(userId)}, rgba(15,15,22,0.9))`;
  return fallback;
}

/* ---------------- message ---------------- */

function markdownContext(ctx: RenderContext): MarkdownContext {
  return {
    userNames: ctx.userNames,
    channelNames: ctx.channelNames,
    currentUserId: ctx.currentUserId,
    onOpenUrl: (url) => ctx.actions.openUrl(url),
  };
}

function plainPreview(message: Message): string {
  const text = message.content.replace(/\s+/g, " ").trim();
  return text.length > 90 ? `${text.slice(0, 90)}…` : text || "(no text)";
}

function replyReference(message: Message, ctx: RenderContext): HTMLElement | null {
  const id = message.message_reference?.message_id;
  if (!id) return null;
  const target = ctx.resolve(id);
  if (!target) return null;
  const row = element("button", "reply-ref");
  row.type = "button";
  row.title = "Jump to the message";
  const author = element("span", "reply-ref-author");
  author.textContent = displayName(target.author);
  const text = element("span", "reply-ref-text");
  text.textContent = plainPreview(target);
  row.append(icon("reply", "reply-ref-icon"), author, text);
  row.addEventListener("click", () => {
    ctx.actions.jump(id);
  });
  return row;
}

function attachmentList(message: Message, ctx: RenderContext): HTMLElement | null {
  const attachments = message.attachments ?? [];
  if (attachments.length === 0) return null;
  const wrap = element("div", "attachments");
  for (const attachment of attachments) {
    const isImage =
      (attachment.content_type ?? "").startsWith("image/") ||
      /\.(png|jpe?g|gif|webp|bmp)$/i.test(attachment.filename);
    if (isImage) {
      const card = element("button", "image-card");
      card.type = "button";
      card.title = attachment.filename;
      const image = element("img", "attachment-image");
      image.src = attachment.url;
      image.alt = attachment.filename;
      image.loading = "lazy";
      image.addEventListener("error", () => card.classList.add("broken"));
      card.appendChild(image);
      card.addEventListener("click", () => ctx.actions.openUrl(attachment.url));
      wrap.appendChild(card);
    } else {
      const card = element("button", "file-card");
      card.type = "button";
      const meta = element("span", "file-meta");
      const name = element("span", "file-name");
      name.textContent = attachment.filename;
      const size = element("span", "file-size");
      size.textContent = formatSize(attachment.size);
      meta.append(name, size);
      card.append(element("span", "file-glyph"), meta);
      card.addEventListener("click", () => ctx.actions.openUrl(attachment.url));
      wrap.appendChild(card);
    }
  }
  return wrap;
}

function youtubeId(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = /(?:youtube\.com\/embed\/|youtu\.be\/|youtube\.com\/watch\?v=)([\w-]{6,})/.exec(url);
  return match ? match[1] : null;
}

function embedList(message: Message, ctx: RenderContext): HTMLElement | null {
  const embeds = message.embeds ?? [];
  if (embeds.length === 0) return null;
  const wrap = element("div", "embeds");
  for (const embed of embeds) {
    const link = embed.url ?? embed.video?.url ?? null;
    const card = element("div", "embed-card");
    const thumbnail = embed.image?.url ?? embed.thumbnail?.url ?? null;
    if (thumbnail) {
      const image = element("img", "embed-image");
      image.src = thumbnail;
      image.alt = embed.title ?? "";
      image.loading = "lazy";
      card.appendChild(image);
    }
    const body = element("div", "embed-body");
    const site = embed.site_name ?? embed.provider?.name ?? null;
    if (site) {
      const siteLine = element("div", "embed-site");
      siteLine.textContent = site;
      body.appendChild(siteLine);
    }
    if (embed.author?.name) {
      const author = element("div", "embed-author");
      author.textContent = embed.author.name;
      body.appendChild(author);
    }
    if (embed.title) {
      const title = link ? element("a", "embed-title") : element("div", "embed-title");
      title.textContent = embed.title;
      if (link && title instanceof HTMLAnchorElement) {
        title.href = "#";
        title.addEventListener("click", (event) => {
          event.preventDefault();
          ctx.actions.openUrl(link);
        });
      }
      body.appendChild(title);
    }
    if (embed.description) {
      const description = element("div", "embed-description");
      description.textContent = embed.description;
      body.appendChild(description);
    }
    for (const field of embed.fields ?? []) {
      const row = element("div", "embed-field");
      const name = element("div", "embed-field-name");
      name.textContent = field.name;
      const value = element("div", "embed-field-value");
      value.textContent = field.value;
      row.append(name, value);
      body.appendChild(row);
    }
    const videoUrl = embed.video?.url ?? null;
    const videoId = youtubeId(videoUrl) ?? youtubeId(embed.url);
    if (videoId) {
      const play = element("button", "video-card");
      play.type = "button";
      const thumb = element("img", "video-thumb");
      thumb.src = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      thumb.alt = embed.title ?? "Video";
      thumb.loading = "lazy";
      play.append(thumb, element("span", "play-glyph"));
      play.addEventListener("click", () => ctx.actions.openUrl(videoUrl ?? `https://youtu.be/${videoId}`));
      body.appendChild(play);
    } else if (videoUrl) {
      const play = element("button", "video-card");
      play.type = "button";
      play.append(element("span", "play-glyph"));
      const label = element("span", "video-label");
      label.textContent = "Open video";
      play.appendChild(label);
      play.addEventListener("click", () => ctx.actions.openUrl(videoUrl));
      body.appendChild(play);
    }
    card.appendChild(body);
    wrap.appendChild(card);
  }
  return wrap;
}

function reactionBar(message: Message, ctx: RenderContext): HTMLElement | null {
  const reactions = message.reactions ?? [];
  if (reactions.length === 0) return null;
  const wrap = element("div", "reactions");
  for (const reaction of reactions) {
    wrap.appendChild(reactionChip(message, reaction, ctx));
  }
  return wrap;
}

function reactionChip(message: Message, reaction: Reaction, ctx: RenderContext): HTMLElement {
  const chip = element("button", "reaction");
  chip.type = "button";
  chip.title = `${reaction.emoji.name ?? "emoji"} ${reaction.count}`;
  if (reaction.me) chip.classList.add("mine");
  if (reaction.emoji.id) {
    const image = element("img", "reaction-emoji");
    image.src = emojiCdnUrl(reaction.emoji.id, Boolean(reaction.emoji.animated), 32);
    image.alt = reaction.emoji.name ?? "emoji";
    chip.appendChild(image);
  } else {
    const glyph = element("span", "reaction-glyph");
    glyph.textContent = reaction.emoji.name ?? "?";
    chip.appendChild(glyph);
  }
  const count = element("span", "reaction-count");
  count.textContent = String(reaction.count);
  chip.appendChild(count);
  chip.addEventListener("click", () => {
    ctx.actions.toggleReaction(message, reaction.emoji, !reaction.me);
  });
  return chip;
}

/** Rebuilds only the reaction row of an existing message node. */
export function refreshReactions(node: HTMLElement, message: Message, ctx: RenderContext): void {
  const existing = node.querySelector(".reactions");
  const next = reactionBar(message, ctx);
  const body = node.querySelector(".msg-body");
  if (!body) return;
  if (existing) existing.remove();
  if (next) {
    const actions = body.querySelector(".msg-actions");
    if (actions) body.insertBefore(next, actions);
    else body.appendChild(next);
  }
}

function actionButton(label: string, iconName: string, handler: () => void): HTMLButtonElement {
  const button = element("button", "msg-action");
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.append(icon(iconName));
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    handler();
  });
  return button;
}

function actionBar(message: Message, ctx: RenderContext): HTMLElement {
  const bar = element("div", "msg-actions glass");
  for (const emoji of frequentEmojis().slice(0, 3)) {
    const quick = element("button", "msg-action msg-action-emoji");
    quick.type = "button";
    quick.title = `React with ${emoji}`;
    quick.textContent = emoji;
    quick.addEventListener("click", (event) => {
      event.stopPropagation();
      const existing = (message.reactions ?? []).find((r) => r.emoji.name === emoji && !r.emoji.id);
      ctx.actions.toggleReaction(message, { id: null, name: emoji }, !existing?.me);
    });
    bar.appendChild(quick);
  }
  bar.appendChild(actionButton("Reply", "reply", () => ctx.actions.reply(message)));
  bar.appendChild(
    actionButton("Add reaction", "smile", () => {
      openEmojiPicker(bar, (picked) => {
        rememberEmoji(picked.name ?? "");
        const existing = (message.reactions ?? []).find(
          (r) => r.emoji.name === picked.name && (r.emoji.id ?? null) === (picked.id ?? null),
        );
        ctx.actions.toggleReaction(message, picked, !existing?.me);
      });
    }),
  );
  if (message.author?.id === ctx.currentUserId) {
    bar.appendChild(actionButton("Edit", "pencil", () => startInlineEdit(message, ctx)));
    bar.appendChild(actionButton("Delete", "trash", () => ctx.actions.remove(message)));
  }
  bar.appendChild(actionButton("Copy text", "copy", () => ctx.actions.copy(message)));
  return bar;
}

/** Opens the inline editor inside the message body. */
export function startInlineEdit(message: Message, ctx: RenderContext): void {
  const node = document.querySelector<HTMLElement>(`.msg[data-id="${message.id}"]`);
  if (!node) return;
  const content = node.querySelector<HTMLElement>(".msg-content");
  const body = node.querySelector<HTMLElement>(".msg-body");
  if (!content || !body || body.querySelector(".inline-edit")) return;

  const editor = element("div", "inline-edit");
  const area = element("textarea", "inline-input");
  area.value = message.content;
  area.rows = Math.min(8, Math.max(1, message.content.split("\n").length));
  const hint = element("div", "inline-hint");
  const hintText = document.createElement("span");
  hintText.textContent = "Esc to cancel • Enter to save";
  const cancel = element("button", "inline-btn");
  cancel.type = "button";
  cancel.textContent = "Cancel";
  const save = element("button", "inline-btn primary");
  save.type = "button";
  save.textContent = "Save";
  hint.append(hintText, cancel, save);
  editor.append(area, hint);
  content.hidden = true;
  body.insertBefore(editor, content.nextSibling);

  const close = (): void => {
    editor.remove();
    content.hidden = false;
  };
  const commit = (): void => {
    const value = area.value.trimEnd();
    if (value.length === 0 || value === message.content) {
      close();
      return;
    }
    ctx.actions.saveEdit(message, value);
    close();
  };

  area.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      commit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  });
  cancel.addEventListener("click", close);
  save.addEventListener("click", commit);
  area.focus();
  area.setSelectionRange(area.value.length, area.value.length);
}

export function messageNode(
  message: Message,
  ctx: RenderContext,
  grouped: boolean,
): HTMLElement {
  const node = element("article", "msg");
  node.dataset.id = message.id;
  if (grouped) node.classList.add("grouped");
  if (message.pending) node.classList.add("pending");
  if (message.failed) node.classList.add("failed");
  if (message.mention_everyone) node.classList.add("mentioned");

  const author = message.author ?? null;
  const name = displayName(author);
  const gutter = element("div", "msg-gutter");
  if (!grouped) {
    gutter.appendChild(avatar(author?.id ?? message.id, name, author?.avatar));
  }
  node.appendChild(gutter);

  const body = element("div", "msg-body");
  if (!grouped) {
    const head = element("div", "msg-head");
    const nameNode = element("span", "msg-author");
    nameNode.textContent = name;
    if (author?.bot) {
      const bot = element("span", "bot-tag");
      bot.textContent = "BOT";
      head.appendChild(bot);
    }
    const time = element("time", "msg-time");
    time.textContent = formatTime(message.timestamp);
    if (message.timestamp) time.dateTime = message.timestamp;
    head.append(nameNode, time);
    if (message.edited_timestamp) {
      const edited = element("span", "msg-edited");
      edited.textContent = "(edited)";
      head.appendChild(edited);
    }
    body.appendChild(head);
  }

  const reference = replyReference(message, ctx);
  if (reference) body.appendChild(reference);

  const content = element("div", "msg-content");
  if (message.content) content.appendChild(renderMarkdown(message.content, markdownContext(ctx)));
  else if ((message.attachments ?? []).length === 0 && (message.embeds ?? []).length === 0) {
    content.textContent = "\u200b";
  }
  body.appendChild(content);

  const attachments = attachmentList(message, ctx);
  if (attachments) body.appendChild(attachments);
  const embeds = embedList(message, ctx);
  if (embeds) body.appendChild(embeds);
  const reactions = reactionBar(message, ctx);
  if (reactions) body.appendChild(reactions);
  body.appendChild(actionBar(message, ctx));

  node.appendChild(body);
  return node;
}

/* ---------------- emojis ---------------- */

const EMOJI_KEY = "obsidian.emoji.recent";

export function frequentEmojis(): string[] {
  try {
    const raw = localStorage.getItem(EMOJI_KEY);
    if (!raw) return ["🔥", "👍", "😂", "❤️"];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return ["🔥", "👍", "😂", "❤️"];
    const list = parsed.filter((item): item is string => typeof item === "string").slice(0, 16);
    return list.length > 0 ? list : ["🔥", "👍", "😂", "❤️"];
  } catch {
    return ["🔥", "👍", "😂", "❤️"];
  }
}

export function rememberEmoji(emoji: string): void {
  if (!emoji) return;
  const list = frequentEmojis().filter((item) => item !== emoji);
  list.unshift(emoji);
  try {
    localStorage.setItem(EMOJI_KEY, JSON.stringify(list.slice(0, 12)));
  } catch {
    /* storage is optional */
  }
}

const EMOJI_GRID = [
  "😀", "😂", "🥹", "😍", "😎", "🤔", "😴", "🥳", "😭", "😤", "😱", "🙃",
  "🔥", "✨", "💜", "💀", "👀", "🎉", "❤️", "🖤", "👍", "👎", "👏", "🙏",
  "✅", "❌", "⚡", "🌙", "☕", "🍕", "🎮", "🎧", "💻", "🚀", "🌟", "🫡",
];

let closePicker: (() => void) | null = null;

export function openEmojiPicker(
  anchor: HTMLElement,
  onPick: (emoji: Emoji) => void,
): void {
  closePicker?.();
  document.querySelectorAll(".emoji-picker").forEach((node) => node.remove());

  const picker = element("div", "emoji-picker glass");
  const title = element("div", "picker-title");
  title.textContent = "Frequently used";
  const recent = element("div", "picker-grid");
  for (const glyph of frequentEmojis().slice(0, 8)) {
    const button = element("button", "emoji-btn");
    button.type = "button";
    button.textContent = glyph;
    button.addEventListener("click", () => {
      onPick({ name: glyph, id: null });
      close();
    });
    recent.appendChild(button);
  }

  const allTitle = element("div", "picker-title");
  allTitle.textContent = "All emojis";
  const grid = element("div", "picker-grid tall");
  for (const glyph of EMOJI_GRID) {
    const button = element("button", "emoji-btn");
    button.type = "button";
    button.textContent = glyph;
    button.addEventListener("click", () => {
      onPick({ name: glyph, id: null });
      close();
    });
    grid.appendChild(button);
  }

  const customRow = element("div", "picker-custom");
  const input = element("input", "picker-input");
  input.placeholder = "Custom emoji: name:id";
  const add = element("button", "picker-add");
  add.type = "button";
  add.textContent = "Add";
  const submit = (): void => {
    const match = /^([A-Za-z0-9_~.]+):(\d+)$/.exec(input.value.trim().replace(/[<>]/g, ""));
    if (match) {
      onPick({ name: match[1], id: match[2] });
      close();
    }
  };
  add.addEventListener("click", submit);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submit();
    }
  });
  customRow.append(input, add);

  picker.append(title, recent, allTitle, grid, customRow);
  document.body.appendChild(picker);

  const rect = anchor.getBoundingClientRect();
  const width = picker.offsetWidth;
  const left = Math.min(window.innerWidth - width - 12, Math.max(12, rect.left - width / 2));
  const top = Math.min(window.innerHeight - picker.offsetHeight - 12, rect.bottom + 8);
  picker.style.left = `${left}px`;
  picker.style.top = `${Math.max(12, top)}px`;

  const close = (): void => {
    picker.remove();
    document.removeEventListener("click", outside, true);
    document.removeEventListener("keydown", onKey, true);
    closePicker = null;
  };
  const outside = (event: MouseEvent): void => {
    if (!picker.contains(event.target as Node) && event.target !== anchor) close();
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") close();
  };
  document.addEventListener("click", outside, true);
  document.addEventListener("keydown", onKey, true);
  closePicker = close;
}

/* ---------------- modal and palette ---------------- */

function modalRoot(): HTMLElement {
  const root = document.getElementById("modal");
  if (!root) throw new Error("Missing #modal");
  return root;
}

export function closeModal(): void {
  const root = modalRoot();
  root.hidden = true;
  root.replaceChildren();
}

export function confirmDialog(
  title: string,
  body: string,
  confirmLabel: string,
  onConfirm: () => void,
): void {
  const root = modalRoot();
  const card = element("div", "modal-card glass");
  const heading = element("h2", "modal-title");
  heading.textContent = title;
  const text = element("p", "modal-text");
  text.textContent = body;
  const row = element("div", "modal-actions");
  const cancel = element("button", "modal-btn");
  cancel.type = "button";
  cancel.textContent = "Cancel";
  const confirm = element("button", "modal-btn danger");
  confirm.type = "button";
  confirm.textContent = confirmLabel;
  cancel.addEventListener("click", closeModal);
  confirm.addEventListener("click", () => {
    closeModal();
    onConfirm();
  });
  row.append(cancel, confirm);
  card.append(heading, text, row);
  root.replaceChildren(card);
  root.hidden = false;
  confirm.focus();
}

export interface PaletteItem {
  id: string;
  label: string;
  hint: string;
  kind: "server" | "channel" | "dm" | "friend";
  run(): void;
}

let paletteItems: PaletteItem[] = [];
let paletteMatches: PaletteItem[] = [];
let paletteCursor = 0;

export function openPalette(): void {
  const root = document.getElementById("palette");
  const input = document.getElementById("palette-input") as HTMLInputElement | null;
  if (!root || !input) return;
  root.hidden = false;
  input.value = "";
  paletteCursor = 0;
  renderPaletteList();
  input.focus();
}

export function setPaletteItems(items: PaletteItem[]): void {
  paletteItems = items;
}

export function closePalette(): void {
  const root = document.getElementById("palette");
  if (root) root.hidden = true;
}

function renderPaletteList(): void {
  const list = document.getElementById("palette-list");
  const query = (document.getElementById("palette-input") as HTMLInputElement | null)?.value ?? "";
  if (!list) return;
  const scored: { item: PaletteItem; score: number }[] = [];
  for (const item of paletteItems) {
    const score = fuzzy(query, item);
    if (score > 0) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score);
  paletteMatches = scored.slice(0, 40).map((entry) => entry.item);
  paletteCursor = Math.min(paletteCursor, Math.max(0, paletteMatches.length - 1));

  list.replaceChildren();
  if (paletteMatches.length === 0) {
    const empty = element("div", "palette-empty");
    empty.textContent = "Nothing matches that.";
    list.appendChild(empty);
    return;
  }
  paletteMatches.forEach((item, index) => {
    const row = element("button", "palette-item");
    row.type = "button";
    if (index === paletteCursor) row.classList.add("active");
    const kind = element("span", `palette-kind kind-${item.kind}`);
    kind.textContent = item.kind === "channel" ? "#" : item.kind === "dm" ? "@" : "•";
    const label = element("span", "palette-label");
    label.textContent = item.label;
    const hint = element("span", "palette-hint");
    hint.textContent = item.hint;
    row.append(kind, label, hint);
    row.addEventListener("click", () => {
      closePalette();
      item.run();
    });
    list.appendChild(row);
  });
}

function fuzzy(query: string, item: PaletteItem): number {
  const needle = query.trim().toLowerCase();
  if (!needle) return 1;
  const haystack = `${item.label} ${item.hint}`.toLowerCase();
  if (haystack.includes(needle)) return 100 - haystack.indexOf(needle);
  let score = 0;
  let index = 0;
  for (const char of needle) {
    const found = haystack.indexOf(char, index);
    if (found === -1) return 0;
    score += 1;
    index = found + 1;
  }
  return score;
}

/** Wires the palette input once; main.ts sets the items. */
export function initPalette(): void {
  const input = document.getElementById("palette-input") as HTMLInputElement | null;
  const root = document.getElementById("palette");
  if (!input || !root) return;
  input.addEventListener("input", () => {
    paletteCursor = 0;
    renderPaletteList();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      paletteCursor = Math.min(paletteCursor + 1, paletteMatches.length - 1);
      renderPaletteList();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      paletteCursor = Math.max(paletteCursor - 1, 0);
      renderPaletteList();
    } else if (event.key === "Enter") {
      event.preventDefault();
      const item = paletteMatches[paletteCursor];
      if (item) {
        closePalette();
        item.run();
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      closePalette();
    }
  });
  root.addEventListener("click", (event) => {
    if (event.target === root) closePalette();
  });
}

/* ---------------- members and friends ---------------- */

export function renderMemberList(
  container: HTMLElement,
  members: Member[],
  presences: Map<string, string>,
  onPick: (user: { id: string; name: string }) => void,
): void {
  container.replaceChildren();
  const online: Member[] = [];
  const offline: Member[] = [];
  for (const member of members) {
    const status = presences.get(member.user?.id ?? "");
    if (status && status !== "offline") online.push(member);
    else offline.push(member);
  }
  const section = (title: string, list: Member[]): void => {
    if (list.length === 0) return;
    const heading = element("div", "member-section");
    heading.textContent = `${title} — ${list.length}`;
    container.appendChild(heading);
    for (const member of list) {
      const name = member.nick?.trim() || displayName(member.user ?? null);
      const row = element("button", "member");
      row.type = "button";
      const status = presences.get(member.user?.id ?? "") ?? "offline";
      const dot = element("span", `status-dot status-${status}`);
      row.append(avatar(member.user?.id ?? name, name, member.user?.avatar), dot);
      const label = element("span", "member-name");
      label.textContent = name;
      row.appendChild(label);
      row.addEventListener("click", () => onPick({ id: member.user?.id ?? "", name }));
      container.appendChild(row);
    }
  };
  section("Online", online);
  section("Offline", offline);
  if (members.length === 0) {
    const empty = element("div", "member-empty");
    empty.textContent = "No members to show.";
    container.appendChild(empty);
  }
}

export function friendRow(
  relationship: Relationship,
  presences: Map<string, string>,
  onPick: (user: { id: string; name: string }) => void,
): HTMLElement {
  const user = relationship.user ?? null;
  const name = relationship.nickname?.trim() || displayName(user);
  const row = element("button", "friend");
  row.type = "button";
  const status = presences.get(user?.id ?? "") ?? "offline";
  row.append(avatar(user?.id ?? name, name, user?.avatar));
  const meta = element("span", "friend-meta");
  const label = element("span", "friend-name");
  label.textContent = name;
  const state = element("span", "friend-state");
  state.textContent =
    relationship.type === 3
      ? "Incoming request"
      : relationship.type === 4
        ? "Outgoing request"
        : relationship.type === 2
          ? "Blocked"
          : status === "offline"
            ? "Offline"
            : status === "dnd"
              ? "Do not disturb"
              : status === "idle"
                ? "Idle"
                : "Online";
  meta.append(label, state);
  row.appendChild(meta);
  const dot = element("span", `status-dot status-${status}`);
  row.appendChild(dot);
  row.addEventListener("click", () => onPick({ id: user?.id ?? "", name }));
  return row;
}

/** "Alice is typing…" with a cap so a busy channel stays readable. */
export function typingText(names: string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]} are typing…`;
  return "Several people are typing…";
}
