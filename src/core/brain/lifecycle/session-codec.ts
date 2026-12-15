/**
 * The read half of the deterministic session codec
 * (`src/core/brain/portability/codec.ts`, which documents the encoding):
 * the codec version, the sentinel and its escape, and `expand`, which
 * restores the exact original text, which the memory pages of signals
 * read. The codec file keeps `compress` and re-exports these by name.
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
