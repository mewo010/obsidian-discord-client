/**
 * Markdown for message text. Every server string is turned into DOM nodes with
 * textContent; innerHTML is never used. Supports bold, italics, strike,
 * underline, inline code, code blocks with colouring and a copy button,
 * quotes, spoilers, custom emojis, mentions, timestamps and links.
 */
import type { MarkdownContext } from "./state";

const INLINE_PATTERN = new RegExp(
  [
    "(\\|\\|[\\s\\S]+?\\|\\|)",
    "(\\*\\*\\*[\\s\\S]+?\\*\\*\\*)",
    "(\\*\\*[\\s\\S]+?\\*\\*)",
    "(__[\\s\\S]+?__)",
    "(~~[\\s\\S]+?~~)",
    "(\\*[^*\\n]+?\\*)",
    "(_[^_\\n]+?_)",
    "(`[^`\\n]+?`)",
    "(<a?:[A-Za-z0-9_~.]+:\\d+>)",
    "(<@!?\\d+>)",
    "(<#\\d+>)",
    "(<t:\\d+(?::[tTdDfFR])?>)",
    "(https?:\\/\\/[^\\s<>()]+)",
  ].join("|"),
  "g",
);

const LINK_PATTERN = /^https?:\/\//;

export function emojiCdnUrl(id: string, animated: boolean, size = 48): string {
  return `https://cdn.discordapp.com/emojis/${id}.${animated ? "gif" : "png"}?size=${size}`;
}

function textNode(text: string): Text {
  return document.createTextNode(text);
}

function linkNode(url: string, label: string, ctx: MarkdownContext): HTMLAnchorElement {
  const anchor = document.createElement("a");
  anchor.className = "md-link";
  anchor.href = "#";
  anchor.textContent = label;
  anchor.title = url;
  anchor.addEventListener("click", (event) => {
    event.preventDefault();
    ctx.onOpenUrl(url);
  });
  return anchor;
}

function codeSpan(code: string): HTMLElement {
  const node = document.createElement("code");
  node.className = "md-inline-code";
  node.textContent = code;
  return node;
}

function spoilerNode(text: string, ctx: MarkdownContext): HTMLElement {
  const node = document.createElement("span");
  node.className = "md-spoiler";
  node.textContent = text;
  node.title = "Click to reveal";
  node.addEventListener("click", () => node.classList.add("revealed"));
  const fragment = document.createDocumentFragment();
  appendInline(fragment, text, ctx);
  node.replaceChildren(fragment);
  return node;
}

function timestampNode(raw: string): HTMLElement {
  const node = document.createElement("span");
  node.className = "md-time";
  const seconds = Number(raw.slice(3).split(":")[0]);
  const date = new Date(seconds * 1000);
  node.textContent = Number.isNaN(date.getTime())
    ? raw
    : date.toLocaleString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
  return node;
}

/** Turns inline markdown into nodes inside `parent`. */
export function appendInline(parent: Node, text: string, ctx: MarkdownContext): void {
  if (!text) return;
  let cursor = 0;
  INLINE_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null = INLINE_PATTERN.exec(text);
  while (match) {
    if (match.index > cursor) {
      parent.appendChild(textNode(text.slice(cursor, match.index)));
    }
    const token = match[0];
    if (token.startsWith("||") && token.endsWith("||")) {
      parent.appendChild(spoilerNode(token.slice(2, -2), ctx));
    } else if (token.startsWith("***") && token.endsWith("***")) {
      const node = document.createElement("strong");
      node.className = "md-bold md-italic";
      appendInline(node, token.slice(3, -3), ctx);
      parent.appendChild(node);
    } else if (token.startsWith("**") && token.endsWith("**")) {
      const node = document.createElement("strong");
      node.className = "md-bold";
      appendInline(node, token.slice(2, -2), ctx);
      parent.appendChild(node);
    } else if (token.startsWith("__") && token.endsWith("__")) {
      const node = document.createElement("span");
      node.className = "md-underline";
      appendInline(node, token.slice(2, -2), ctx);
      parent.appendChild(node);
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      const node = document.createElement("s");
      appendInline(node, token.slice(2, -2), ctx);
      parent.appendChild(node);
    } else if (
      (token.startsWith("*") && token.endsWith("*")) ||
      (token.startsWith("_") && token.endsWith("_"))
    ) {
      const node = document.createElement("em");
      node.className = "md-italic";
      appendInline(node, token.slice(1, -1), ctx);
      parent.appendChild(node);
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parent.appendChild(codeSpan(token.slice(1, -1)));
    } else if (token.startsWith("<") && token.includes(":") && token.endsWith(">")) {
      const custom = /^<(a?):([A-Za-z0-9_~.]+):(\d+)>$/.exec(token);
      if (custom) {
        const image = document.createElement("img");
        image.className = "md-emoji";
        image.src = emojiCdnUrl(custom[3], custom[1] === "a");
        image.alt = `:${custom[2]}:`;
        image.title = `:${custom[2]}:`;
        image.loading = "lazy";
        parent.appendChild(image);
      } else {
        parent.appendChild(textNode(token));
      }
    } else if (token.startsWith("<@")) {
      const id = token.replace(/[<@!>]/g, "");
      const name = ctx.userNames.get(id);
      const node = document.createElement("span");
      node.className = "md-mention";
      node.textContent = `@${name ?? "unknown-user"}`;
      if (id === ctx.currentUserId) node.classList.add("md-mention-me");
      parent.appendChild(node);
    } else if (token.startsWith("<#")) {
      const id = token.replace(/[<#>]/g, "");
      const name = ctx.channelNames.get(id);
      const node = document.createElement("span");
      node.className = "md-channel";
      node.textContent = `#${name ?? "unknown-channel"}`;
      parent.appendChild(node);
    } else if (token.startsWith("<t:")) {
      parent.appendChild(timestampNode(token));
    } else if (LINK_PATTERN.test(token)) {
      parent.appendChild(linkNode(token, token, ctx));
    } else {
      parent.appendChild(textNode(token));
    }
    cursor = match.index + token.length;
    match = INLINE_PATTERN.exec(text);
  }
  if (cursor < text.length) {
    parent.appendChild(textNode(text.slice(cursor)));
  }
}

const KEYWORDS = new Set([
  "as", "async", "await", "break", "case", "catch", "class", "const", "continue", "def",
  "default", "delete", "do", "else", "enum", "export", "extends", "false", "finally", "fn",
  "for", "from", "function", "if", "impl", "import", "in", "interface", "let", "loop", "match",
  "mod", "move", "mut", "new", "null", "none", "not", "or", "and", "pub", "return", "self",
  "static", "struct", "super", "switch", "this", "throw", "trait", "true", "try", "type",
  "typeof", "undefined", "use", "var", "void", "where", "while", "with", "yield",
]);

interface Token {
  text: string;
  kind: string;
}

const ESCAPE = String.fromCharCode(92);

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function isWordChar(ch: string): boolean {
  return /[A-Za-z0-9_]/.test(ch);
}

/** Splits code into plain words and coloured strings, comments and numbers. */
function scanTokens(code: string): Token[] {
  const tokens: Token[] = [];
  let plain = "";
  const flush = (): void => {
    if (plain) {
      tokens.push({ text: plain, kind: "" });
      plain = "";
    }
  };
  let index = 0;
  while (index < code.length) {
    const ch = code[index];
    const next = code[index + 1];
    if ((ch === "/" && next === "/") || ch === "#" || (ch === "-" && next === "-")) {
      flush();
      let end = code.indexOf("\n", index);
      if (end === -1) end = code.length;
      tokens.push({ text: code.slice(index, end), kind: "tok-comment" });
      index = end;
      continue;
    }
    if (ch === "/" && next === "*") {
      flush();
      const close = code.indexOf("*/", index + 2);
      const end = close === -1 ? code.length : close + 2;
      tokens.push({ text: code.slice(index, end), kind: "tok-comment" });
      index = end;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      flush();
      let end = index + 1;
      while (end < code.length) {
        if (code[end] === ESCAPE) {
          end += 2;
          continue;
        }
        if (code[end] === ch) {
          end += 1;
          break;
        }
        end += 1;
      }
      tokens.push({ text: code.slice(index, end), kind: "tok-string" });
      index = end;
      continue;
    }
    if (isDigit(ch)) {
      flush();
      let end = index;
      while (end < code.length && isWordChar(code[end])) end += 1;
      tokens.push({ text: code.slice(index, end), kind: "tok-number" });
      index = end;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      flush();
      let end = index;
      while (end < code.length && isWordChar(code[end])) end += 1;
      const word = code.slice(index, end);
      tokens.push({
        text: word,
        kind: KEYWORDS.has(word.toLowerCase()) ? "tok-keyword" : "",
      });
      index = end;
      continue;
    }
    plain += ch;
    index += 1;
  }
  flush();
  return tokens;
}

function highlighted(code: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const token of scanTokens(code)) {
    if (!token.kind) {
      fragment.appendChild(textNode(token.text));
      continue;
    }
    const span = document.createElement("span");
    span.className = token.kind;
    span.textContent = token.text;
    fragment.appendChild(span);
  }
  return fragment;
}

function codeBlock(code: string, language: string): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.className = "code-block";

  const head = document.createElement("div");
  head.className = "code-head";
  const label = document.createElement("span");
  label.className = "code-lang";
  label.textContent = language || "text";
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "code-copy";
  copy.textContent = "Copy";
  copy.addEventListener("click", () => {
    void navigator.clipboard.writeText(code).then(() => {
      copy.textContent = "Copied";
      setTimeout(() => {
        copy.textContent = "Copy";
      }, 1400);
    });
  });
  head.append(label, copy);

  const pre = document.createElement("pre");
  const block = document.createElement("code");
  block.appendChild(highlighted(code));
  pre.appendChild(block);

  wrapper.append(head, pre);
  return wrapper;
}

/** Renders a whole message body into a fragment. */
export function renderMarkdown(text: string, ctx: MarkdownContext): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let paragraph: string[] = [];
  let index = 0;

  const flush = (): void => {
    if (paragraph.length === 0) return;
    const block = document.createElement("div");
    block.className = "md-p";
    appendInline(block, paragraph.join("\n"), ctx);
    fragment.appendChild(block);
    paragraph = [];
  };

  while (index < lines.length) {
    const line = lines[index];
    if (line.startsWith("```")) {
      flush();
      const language = line.slice(3).trim();
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].startsWith("```")) {
        body.push(lines[index]);
        index += 1;
      }
      index += 1;
      fragment.appendChild(codeBlock(body.join("\n"), language));
      continue;
    }
    if (line.startsWith("> ")) {
      flush();
      const quoted: string[] = [line.slice(2)];
      index += 1;
      while (index < lines.length && lines[index].startsWith("> ")) {
        quoted.push(lines[index].slice(2));
        index += 1;
      }
      const quote = document.createElement("blockquote");
      quote.className = "md-quote";
      appendInline(quote, quoted.join("\n"), ctx);
      fragment.appendChild(quote);
      continue;
    }
    if (/^[-*] /.test(line)) {
      flush();
      const list = document.createElement("ul");
      list.className = "md-list";
      while (index < lines.length && /^[-*] /.test(lines[index])) {
        const item = document.createElement("li");
        appendInline(item, lines[index].slice(2), ctx);
        list.appendChild(item);
        index += 1;
      }
      fragment.appendChild(list);
      continue;
    }
    if (line.trim() === "") {
      flush();
      index += 1;
      continue;
    }
    paragraph.push(line);
    index += 1;
  }
  flush();
  return fragment;
}
