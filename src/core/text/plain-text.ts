/**
 * Plain prose forms of a text. Quoted source text as one plain line:
 * without newlines and without an Obsidian-only wikilink form, shared by
 * the view pages and the topic review, below both. The deterministic
 * session codec: a reversible whitespace collapse of session prose that
 * the signal writer, the memory pages and the `brain codec` command share.
 */

export type WikiLinkFormat = "preserve" | "full" | "short";

export const WIKI_LINK_FORMATS: ReadonlyArray<WikiLinkFormat> = Object.freeze([
  "preserve",
  "full",
  "short",
]);

export function isWikiLinkFormat(value: string): value is WikiLinkFormat {
  return (WIKI_LINK_FORMATS as ReadonlyArray<string>).includes(value);
}

const WIKILINK_RE = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;

/** One line of quoted source text: no newlines, no Obsidian-only links. */
export function plainText(text: string): string {
  return text
    .replaceAll(WIKILINK_RE, (_all, target: string, alias: string | undefined) =>
      (alias ?? target).trim(),
    )
    .replaceAll(/\s+/g, " ")
    .trim();
}

/*
 * The deterministic session codec (Vault portability suite, Feature 1):
 * the codec version, the sentinel and its escape, `expand`, which restores
 * the exact original text, and `compress`, the reversible whitespace
 * collapse.
 */

export const CODEC_VERSION = "1";

export const CODEC_ESC = "";
export const CODEC_ESC_LITERAL = `${CODEC_ESC}x`;

const MARKER_RE = new RegExp(`${CODEC_ESC}([sn])(\\d+)${CODEC_ESC}`, "g");

/** Expand a codec form back to the exact original text. */
export function expand(text: string): string {
  if (!text.includes(CODEC_ESC)) return text;
  const restored = text.replace(MARKER_RE, (_full, kind: string, nStr: string) => {
    const n = Number(nStr);
    return (kind === "n" ? "\n" : " ").repeat(n);
  });
  // Unescape literal ESC last; marker scanning above already consumed the
  // structural ESCs, so the only pairs left are escapes.
  return restored.split(CODEC_ESC_LITERAL).join(CODEC_ESC);
}

// Fenced code blocks and single-line inline code spans: their interior
// whitespace is significant, so it is left uncollapsed (still escaped for
// ESC safety). The capture group puts protected spans at odd split indices.
const PROTECTED_RE = /(```[\s\S]*?```|`[^`\n]*`)/g;

/** Escape any literal ESC so it can never be read as a marker on expand. */
function escapeEsc(s: string): string {
  return s.includes(CODEC_ESC) ? s.split(CODEC_ESC).join(CODEC_ESC_LITERAL) : s;
}

/** Escape, then collapse long whitespace / blank-line runs reversibly. */
function collapseFree(seg: string): string {
  return escapeEsc(seg)
    .replace(/\n{4,}/g, (m) => `${CODEC_ESC}n${m.length}${CODEC_ESC}`)
    .replace(/ {4,}/g, (m) => `${CODEC_ESC}s${m.length}${CODEC_ESC}`);
}

/** Compress `text` into its reversible codec form. */
export function compress(text: string): string {
  if (text.length === 0) return text;
  const parts = text.split(PROTECTED_RE);
  let out = "";
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    // Odd indices are protected spans: escape only, never collapse.
    out += i % 2 === 1 ? escapeEsc(part) : collapseFree(part);
  }
  return out;
}
