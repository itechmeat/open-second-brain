/**
 * Readers of the pulse page shell's head for the tests: its meta and link
 * tags as attribute maps, and the shell's text with the inline icon images
 * taken out, so the checks for external addresses read the markup and the
 * icons are checked on their own, decoded.
 */

/** One tag's attributes, in the order they are written. */
export type TagAttributes = Readonly<Record<string, string>>;

/** The part of the shell before its style element: the head's tags. */
export function headTagsText(shellHtml: string): string {
  const start = shellHtml.indexOf("<head>");
  const end = shellHtml.indexOf("<style>");
  if (start === -1 || end === -1 || end < start) throw new Error("the shell has no head");
  return shellHtml.slice(start, end);
}

/** The attributes of every `<tag ...>` of `text`, in document order. */
export function tagsOf(text: string, tag: "meta" | "link"): TagAttributes[] {
  return [...text.matchAll(new RegExp(`<${tag}\\b([^>]*)>`, "gi"))].map((m) => {
    const attributes: Record<string, string> = {};
    for (const a of (m[1] ?? "").matchAll(/([a-z-]+)(?:="([^"]*)")?/gi)) {
      attributes[(a[1] ?? "").toLowerCase()] = a[2] ?? "";
    }
    return attributes;
  });
}

/** An inline image address: `data:image/<type>;base64,<payload>`. */
const ICON_DATA = /^data:(image\/(?:svg\+xml|png));base64,([A-Za-z0-9+/]+={0,2})$/;

/** One inline icon of the head, decoded. */
export interface InlineIcon {
  readonly rel: string;
  readonly type: string;
  readonly sizes: string | undefined;
  readonly bytes: Buffer;
}

/** The decoded icon of a link; throws when its address is not an inline image. */
export function decodeIcon(link: TagAttributes): InlineIcon {
  const match = ICON_DATA.exec(link["href"] ?? "");
  if (match === null) throw new Error(`not an inline image: ${String(link["href"]).slice(0, 40)}`);
  return {
    rel: link["rel"] ?? "",
    type: match[1] ?? "",
    sizes: link["sizes"],
    bytes: Buffer.from(match[2] ?? "", "base64"),
  };
}

/** The shell with the payload of every inline image address replaced by `…`. */
export function withoutIconData(shellHtml: string): string {
  return shellHtml.replace(
    /(href="data:image\/(?:svg\+xml|png);base64,)[A-Za-z0-9+/]+={0,2}"/g,
    '$1…"',
  );
}

/** Width and height of a PNG from its header chunk. */
export function pngSize(bytes: Buffer): { width: number; height: number } {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!bytes.subarray(0, 8).equals(signature) || bytes.toString("latin1", 12, 16) !== "IHDR") {
    throw new Error("not a PNG");
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** The chunk types of a PNG, in order. */
export function pngChunks(bytes: Buffer): string[] {
  const types: string[] = [];
  let at = 8;
  while (at + 8 <= bytes.length) {
    const length = bytes.readUInt32BE(at);
    types.push(bytes.toString("latin1", at + 4, at + 8));
    at += 12 + length;
  }
  return types;
}
