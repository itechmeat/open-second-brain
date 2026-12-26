/**
 * Vault operations: frontmatter parse/write, slugify, wikilink extraction,
 * Markdown page listing.
 *
 * Mirrors `src/open_second_brain/vault.py`. Designed dependency-free; the small
 * YAML-like emitter handles only the scalar/inline-array shapes that round-trip
 * through Obsidian and the simple parser.
 *
 * ## Frontmatter diagnostics (unit F)
 *
 * The frontmatter reader is a line scanner, not a YAML parser, so it cannot
 * fail — it drops what it does not understand, and the field simply never
 * reaches the parsed map. That is how commit 426d06f8 (block-style lists
 * dropped, producing spurious "missing field" errors in the doctor) stayed
 * invisible until a human noticed the symptom.
 *
 * {@link parseFrontmatterTextWithNotices} is the diagnostic-carrying sibling:
 * same map, same body, plus the notices. The rule for what counts as a
 * dropped line — and what is legitimately skipped content that must stay
 * silent — is stated on that function and is the authority for it.
 * {@link parseFrontmatter} and {@link parseFrontmatterText} delegate to the
 * siblings and discard the notices, so every call site not yet converted is
 * byte-identical.
 *
 * ### Why most readers keep the two-tuple form
 *
 * Two consequences follow from the parser being a scanner rather than a
 * YAML parser, and they are the reason the conversion is deliberately
 * partial:
 *
 *   1. `parseFrontmatter` CANNOT throw. It reads inside its own `try` and
 *      everything after that is string work. Every `catch { … }` wrapped
 *      around nothing but a `parseFrontmatter` call is therefore
 *      unreachable, and the arm that "handles" the failure has never run.
 *      Those arms are removed where the `try` guards nothing else; the
 *      control flow is provably identical because the branch was dead.
 *   2. A reader that returns a plain value - a list of recipes, a graph
 *      node, a ranked candidate set - has nowhere to put a notice.
 *      Widening its return type would create a channel with no consumer,
 *      which is the same silence in a new shape.
 *
 * The condition itself is not lost, because it is observable centrally:
 * {@link listVaultPages}'s opt-in sink feeds `o2b brain doctor`, which
 * sweeps the whole `Brain/` tree unconditionally, and the search indexer
 * reports per-file notices through `IndexStats.frontmatterNotices`. A
 * per-call channel at every reader would duplicate that, not add to it.
 */

import { BRAIN_ROOT_REL, STORE_VAULT_DIR, inCoreFolder, CORE_FOLDERS } from "./fs/index.ts";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, isAbsolute, join, posix, relative, resolve } from "node:path";

import { WIKILINK_TARGET_RE, isLiveWikilinkSpan, maskCodeRegions } from "./brain/wikilink.ts";
import {
  FileAlreadyExistsError,
  FileDriftError,
  atomicCreateFileSyncExclusive,
  atomicWriteFileSync,
  isFileAlreadyExists,
} from "./fs-atomic.ts";
import { pathStem, stem } from "./fs-utils.ts";
import {
  DEGRADATION_CODE,
  type DegradationNotice,
  emitDegradationNotice,
} from "./integrity/index.ts";
import {
  assertOutsideCore,
  CoreFolderError,
  corePlaceOf,
  pathIsInside,
  vaultRelative,
} from "./path-safety.ts";
import { resolveNotePath, TRANSPORT_REACH, type TransportReach } from "./paths/index.ts";
import {
  BRAIN_SKILLS_REL,
  isGeneratedListRel,
  SKILL_FILE_NAME,
  SWITCHED_SKILLS_DIR,
} from "./brain/path-constants.ts";
import {
  judgedFrontmatter,
  misspelledVisibilityKey,
  type MisspelledVisibilityKey,
  pageVisibility,
  remoteDenyVisibilityTokens,
  visibilityIsUnclear,
} from "./paths/index.ts";
import { REMOTE_DENY_VISIBILITY_TOKEN, isRemotelyReadable } from "./paths/index.ts";
import type { FrontmatterMap, FrontmatterValue } from "./text/index.ts";
import type { VaultPage } from "./types.ts";
import {
  SLUG_FALLBACK_HASH_LEN,
  SLUG_FALLBACK_PREFIX,
  SLUG_MAX_LEN,
  slugify,
  titleKeySlug,
  titleSlug,
  jaccard,
  tokenise,
} from "./text/index.ts";

import {
  FRONTMATTER_KEY_RE,
  KEY_VALUE_RE,
  matchFrontmatterBlock,
  noteTextStart,
} from "./paths/index.ts";

export { matchFrontmatterBlock } from "./paths/index.ts";

// The title slugs are facts of the kernel text module, re-exported here so
// every importer of the vault layer keeps its path.
export { SLUG_MAX_LEN, hasTitleWords, slugify, titleKeySlug, titleSlug } from "./text/index.ts";

/** U+FEFF, which may precede a page's opening fence. */
const BYTE_ORDER_MARK = 0xfeff;
// Block-sequence dash item: `- item` or a bare `-` (empty item). The
// leading whitespace is required so `-foo` (a dash-prefixed string, not a
// list item) is NOT matched. Captures the item text after the whitespace.
const DASH_ITEM_RE = /^-(?:\s+(.*))?$/;
const PLAIN_SCALAR_RE = /^[A-Za-z0-9_./-](?:[A-Za-z0-9_./ -]*[A-Za-z0-9_./-])?$/;
const MEDIA_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".svg",
  ".webp",
  ".bmp",
  ".tiff",
  ".avif",
  ".mp4",
  ".webm",
  ".ogv",
  ".mov",
  ".mkv",
  ".avi",
  ".mp3",
  ".wav",
  ".ogg",
  ".flac",
  ".m4a",
  ".pdf",
]);

// The brain store's reserved folder (`STORE_VAULT_DIR`) holds machine
// records, never notes: no note walk, wikilink resolution or page list
// enters it.
const DEFAULT_SKIP_DIRS = [".git", ".obsidian", ".trash", ".stversions", STORE_VAULT_DIR] as const;
const DEFAULT_SKIP_FILES = ["index.md", "log.md"] as const;

/**
 * Whether the page the note resolver opens for `rel`, a path relative to the
 * vault or an absolute one inside it, lies in a folder of the fixed core, by
 * its name or by the place a link leads to. No writer changes a page there.
 * Throws where the path cannot be resolved on disk.
 */
export function leadsIntoCore(vault: string, rel: string): boolean {
  return corePlaceOf(vault, resolve(vault, rel)) !== null;
}

/**
 * {@link assertOutsideCore} for a pass that edits pages: the refusal is the
 * one of a page left as it was, which such a pass names and goes on from.
 */
export function assertEditable(vault: string, path: string): void {
  try {
    assertOutsideCore(vault, path);
  } catch (err) {
    if (!(err instanceof CoreFolderError)) throw err;
    throw new FrontmatterEditError(err.message, { cause: err });
  }
}

/**
 * The real path of the page of `vault` at the vault-relative `relPath`, for
 * a repair that writes to a path it did not find itself.
 *
 * @throws {FrontmatterEditError} when it is no page inside the vault, or
 * lies in the fixed core of the vault.
 */
export function editablePage(vault: string, relPath: string): string {
  let path: string;
  try {
    path = resolveNotePath(vault, relPath);
  } catch (err) {
    throw new FrontmatterEditError((err as Error).message, { cause: err });
  }
  assertEditable(vault, resolve(vault, relPath));
  return path;
}

/**
 * Whether a walk goes into the folder `name`. A walk that judges what a text
 * names still reads the core, but for the two folders no walk ever entered:
 * a private note there stays a private note when a text names it.
 */
function entersFolder(name: string, skipDirs: ReadonlySet<string>, judging: boolean): boolean {
  if (!inCoreFolder(name)) return !skipDirs.has(name);
  return judging && !(DEFAULT_SKIP_DIRS as ReadonlyArray<string>).includes(name);
}

/**
 * Parse YAML-like frontmatter from a Markdown file. Returns `[metadata, body]`.
 * Only simple `key: value` lines are recognized — values are returned as strings,
 * with surrounding quotes stripped. Inline arrays `[a, b]` are parsed into arrays
 * of strings. Lines that don't match are silently skipped.
 *
 * Delegates to {@link parseFrontmatterWithNotices} and DISCARDS its
 * diagnostics, so this signature and its output stay exactly as they were.
 * Prefer the `WithNotices` sibling at any call site that has a report to
 * carry the trace.
 */
export function parseFrontmatter(path: string): readonly [FrontmatterMap, string] {
  const [metadata, body] = parseFrontmatterWithNotices(path);
  return [metadata, body];
}

/**
 * Same parse as {@link parseFrontmatter} but over an in-memory string,
 * so a caller that already holds the file content (e.g. the search
 * indexer) does not pay a second `readFileSync`.
 *
 * Delegates to {@link parseFrontmatterTextWithNotices} and discards its
 * diagnostics — see {@link parseFrontmatter}.
 */
export function parseFrontmatterText(text: string): readonly [FrontmatterMap, string] {
  const [metadata, body] = parseFrontmatterTextWithNotices(text);
  return [metadata, body];
}

/**
 * The misspelled key of a page head at the beginning of `body`
 * ({@link misspelledVisibilityKey}): such a head closes a page as the first
 * one does, so a slip in it leaves the page open the same way.
 */
export function misspelledKeyOfBody(body: string): MisspelledVisibilityKey | null {
  const found = misspelledVisibilityKey(parseFrontmatterText(body.trimStart())[0], body);
  if (found === null) return null;
  return { ...found, message: `in the page head at the beginning of the body, ${found.message}` };
}

/** Site recorded on a notice when the caller names none. */
const FRONTMATTER_SITE = "vault.parseFrontmatter";

/**
 * Longest run of a dropped source line reproduced in a notice `detail`.
 * A notice renders as ONE line in doctor / index output, so an unbounded
 * frontmatter line (a pasted blob, a minified payload) must not be able
 * to dominate a report.
 */
const NOTICE_LINE_MAX = 120;
const NOTICE_LINE_ELLIPSIS = "…";

/** Attribution for the notices a frontmatter parse emits. */
export interface FrontmatterNoticeOptions {
  /**
   * The subsystem to record as the notice `site`. Defaults to the parser
   * itself; a converted call site passes its own name so a reader can
   * tell WHICH walker hit the condition.
   */
  readonly site?: string;
  /**
   * The file the text came from, when the caller knows it. The path form
   * ({@link parseFrontmatterWithNotices}) supplies this itself.
   */
  readonly path?: string;
}

/** `[metadata, body, notices]` — the diagnostic-carrying parse result. */
export type FrontmatterParseWithNotices = readonly [
  FrontmatterMap,
  string,
  ReadonlyArray<DegradationNotice>,
];

/**
 * {@link parseFrontmatter} plus the diagnostics it would otherwise drop.
 *
 * An unreadable file yields one `frontmatter-unreadable` notice naming
 * the path, and the same `[{}, ""]` result the two-tuple form has always
 * returned — the read failure is reported, never raised.
 */
export function parseFrontmatterWithNotices(
  path: string,
  opts: FrontmatterNoticeOptions = {},
): FrontmatterParseWithNotices {
  const site = opts.site ?? FRONTMATTER_SITE;
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    const notices: DegradationNotice[] = [];
    emitDegradationNotice(notices, {
      code: DEGRADATION_CODE.frontmatterUnreadable,
      site,
      path,
      detail: `frontmatter read failed: ${err instanceof Error ? err.message : String(err)}`,
    });
    return [{}, "", notices];
  }
  return parseFrontmatterTextWithNotices(text, { site, path });
}

/**
 * {@link parseFrontmatterText} plus the diagnostics it would otherwise
 * drop. The map and body are byte-identical to the two-tuple form; the
 * third element is the new trace.
 *
 * ## What counts as a DROPPED line
 *
 * The scanner is line-based, not a YAML parser, so "unsupported grammar"
 * has to be defined structurally. A line inside the `---` block is
 * CONSUMED when it is one of:
 *
 *   - a `key: value` pair (`KEY_VALUE_RE`), including the empty-value
 *     form that opens a block sequence or records a null scalar;
 *   - a dash item (`DASH_ITEM_RE`) while a block sequence is open.
 *
 * It is legitimately SKIPPED, with no notice, when it is:
 *
 *   - blank, or whitespace-only — structural separation the format
 *     expects, and a notice per blank line would be noise, not signal;
 *   - a `#` comment — content the format explicitly discards.
 *
 * Everything else is a DROP and emits exactly one
 * `frontmatter-line-dropped` notice carrying the 1-based line number
 * within the block and the offending text. That covers the two shapes
 * seen in the field: grammar the scanner has no branch for (a folded or
 * literal block scalar, an indented nested mapping, a `-foo` string that
 * is not a list item) and a dash item with no open key to land in.
 *
 * Emitting a notice never changes the parse. A dropped line is still
 * dropped, exactly as before; only the trace is new.
 */
export function parseFrontmatterTextWithNotices(
  raw: string,
  opts: FrontmatterNoticeOptions = {},
): FrontmatterParseWithNotices {
  const notices: DegradationNotice[] = [];
  const site = opts.site ?? FRONTMATTER_SITE;
  // A byte-order mark before the opening fence (a spreadsheet export, an
  // editor's UTF-8 setting) must not hide the block: a hidden block is a
  // hidden `visibility`, and the page would read as open.
  const text = raw.charCodeAt(0) === BYTE_ORDER_MARK ? raw.slice(1) : raw;
  const block = matchFrontmatterBlock(text);
  if (!block) {
    return [judgedFrontmatter({}, text, block), text.trim(), notices];
  }

  const fmBlock = block.block;
  const body = text.slice(block.length).trim();
  const metadata: FrontmatterMap = {};

  // Block-sequence state: when a key is opened with an empty value
  // (`key:`) and the following lines are dash items (`- a`), we assemble
  // them into an array. This mirrors standard YAML block lists, which is
  // what Obsidian's Properties editor and several writers emit — the
  // original inline-array-only parser silently dropped such lists and
  // surfaced spurious "missing field" errors in `o2b brain doctor`.
  const lines = fmBlock.split("\n");
  let blockKey: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line || line.startsWith("#")) continue;

    const dash = DASH_ITEM_RE.exec(line);
    if (dash && blockKey !== null) {
      const arr = (metadata[blockKey] as string[] | undefined) ?? [];
      arr.push(stripQuotes(dash[1] ?? ""));
      metadata[blockKey] = arr;
      continue;
    }

    // Any non-dash line terminates an open block sequence.
    blockKey = null;

    const kv = KEY_VALUE_RE.exec(line);
    if (!kv) {
      emitDegradationNotice(notices, {
        code: DEGRADATION_CODE.frontmatterLineDropped,
        site,
        ...(opts.path !== undefined ? { path: opts.path } : {}),
        detail: `frontmatter line ${i + 1} is not a supported key/value or list item: ${clipNoticeLine(line)}`,
      });
      continue;
    }
    const key = kv[1]!;
    let value = kv[2]!.trim();

    if (value === "") {
      // Empty value. Peek at the next meaningful line: if it is a dash
      // item this is a block-sequence header, otherwise keep the original
      // empty-string behaviour so a genuine null scalar round-trips.
      let j = i + 1;
      let nextMeaningful: string | null = null;
      while (j < lines.length) {
        const cand = lines[j]!.trim();
        if (!cand || cand.startsWith("#")) {
          j++;
          continue;
        }
        nextMeaningful = cand;
        break;
      }
      if (nextMeaningful !== null && DASH_ITEM_RE.test(nextMeaningful)) {
        metadata[key] = [];
        blockKey = key;
      } else {
        metadata[key] = "";
      }
      continue;
    }

    if (value.startsWith("[") && value.endsWith("]")) {
      const inner = value.slice(1, -1).trim();
      metadata[key] = inner ? splitInlineArray(inner) : [];
      continue;
    }
    metadata[key] = stripQuotes(value);
  }

  return [judgedFrontmatter(metadata, text, block), body, notices];
}

/** Bound one source line to {@link NOTICE_LINE_MAX} for a one-line notice. */
function clipNoticeLine(line: string): string {
  return line.length <= NOTICE_LINE_MAX
    ? line
    : line.slice(0, NOTICE_LINE_MAX) + NOTICE_LINE_ELLIPSIS;
}

/**
 * Whether `key` is a frontmatter key this format can round-trip: one the
 * emitter may write and the scanner will read back as the same key.
 *
 * Exported so a boundary that wants to reject a bad key as the CALLER's
 * fault, naming the argument, can ask the same question the emitter asks
 * rather than restating the grammar.
 */
export function isFrontmatterKey(key: string): boolean {
  return FRONTMATTER_KEY_RE.test(key);
}

/** A frontmatter key this emitter will not write. See {@link formatFrontmatter}. */
export class FrontmatterKeyError extends Error {
  /** The offending key, verbatim, so a caller can point at which one. */
  readonly key: string;
  constructor(key: string) {
    super(
      `frontmatter key ${JSON.stringify(key)} is not a key this format can round-trip; ` +
        "keys are a letter or underscore followed by letters, digits, '_' or '-'",
    );
    this.name = "FrontmatterKeyError";
    this.key = key;
  }
}

/**
 * Render a Markdown file with YAML-like frontmatter to a string. Pure
 * function — exposed so callers can decide *how* to persist (atomic,
 * exclusive, plain) without duplicating the YAML formatter.
 *
 * ## Keys are checked, not escaped
 *
 * The value side was already sound: {@link formatYamlScalar} quotes and
 * escapes any scalar that would break the scanner, so no VALUE has ever
 * been able to add a line to the block. Keys were emitted raw, which
 * made the same guarantee false in the other direction — a key
 * containing a newline emitted extra frontmatter lines, and because the
 * scanner is last-wins and `update_note` merges `{...existing,
 * ...caller}`, a caller could overwrite a key it was never asked to
 * touch. That reach was bounded by the `Brain/` machinery-root refusal,
 * so it was latent rather than live; it is fixed here, at the emitter,
 * so every writer in the tree inherits the guarantee rather than each
 * entry point having to remember it.
 *
 * Escaping is not the fix, because the reader has no quoted-key form to
 * escape INTO: a quoted key would fail `KEY_VALUE_RE` and be dropped on
 * the next parse, which trades an injection for a silent loss. So a key
 * outside the grammar is a typed {@link FrontmatterKeyError}, raised
 * before a single byte is rendered.
 *
 * An empty map still writes the empty fence pair (`---\n---\n\n<body>`),
 * never a body-only file: a body whose first line is `---` would be read
 * back as frontmatter, and the empty pair is the only spelling that
 * keeps the body where the body belongs (and {@link matchFrontmatterBlock}
 * now reads that pair back as the empty block it is).
 *
 * Fields that were read from a page whose reservation the parser could not
 * read ({@link visibilityIsUnclear}) are written with a plain one: what the
 * parser dropped is not in the map, and a page printed from it would be open.
 *
 * With `asNote` the values keep their type for a reader of YAML
 * ({@link editNoteText}).
 */
export function formatFrontmatter(metadata: FrontmatterMap, body: string, asNote = false): string {
  const lines: string[] = ["---"];
  for (const [key, value] of Object.entries(withReservation(metadata))) {
    if (!isFrontmatterKey(key)) throw new FrontmatterKeyError(key);
    lines.push(`${key}: ${formatYamlValue(value, asNote)}`);
  }
  lines.push("---");
  if (body) {
    lines.push("");
    lines.push(body);
  }
  return lines.join("\n") + "\n";
}

/** A `tags` value the product writes itself; a page's other tags are its owner's. */
function isProductTag(tag: string): boolean {
  return tag === "brain" || tag.startsWith("brain/");
}

function tagList(value: FrontmatterMap[string] | undefined): string[] {
  if (Array.isArray(value)) return value.map(String);
  return typeof value === "string" && value.trim() !== "" ? [value] : [];
}

/** A page that is there and cannot be read: what it holds is unknown, so nothing is written over it. */
export class HeldPageUnreadableError extends Error {
  readonly path: string;
  /** The code of the failed read (`EACCES`, `EISDIR`). */
  readonly code: string;

  constructor(path: string, cause: unknown) {
    const code = (cause as NodeJS.ErrnoException | undefined)?.code ?? "unknown error";
    super(`the page ${path} exists and cannot be read (${code}), so it was left as it is`, {
      cause,
    });
    this.name = "HeldPageUnreadableError";
    this.path = path;
    this.code = code;
  }
}

/**
 * The fields and text of the page at `path`, for a writer about to replace
 * it whole. A page that does not exist holds nothing. Unlike
 * {@link parseFrontmatter}, a failed read is never an empty page here: the
 * writer would drop the reservation it did not see. The fields are those of
 * {@link parseReservedFrontmatter}.
 *
 * @throws {HeldPageUnreadableError} when the page exists and cannot be read.
 */
export function readPageToReplace(path: string): readonly [FrontmatterMap, string] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [{}, ""];
    throw new HeldPageUnreadableError(path, err);
  }
  return parseReservedFrontmatter(text);
}

/**
 * {@link parseFrontmatterText} for a writer whose page takes over the
 * visibility of this one: a reservation in a form the parser does not read is
 * returned as a plain one ({@link withReservation}).
 */
export function parseReservedFrontmatter(text: string): readonly [FrontmatterMap, string] {
  const [fields, body] = parseFrontmatterText(text);
  return [withReservation(fields), body];
}

/**
 * `fields`, reserved by a field of its own when only the verdict on the head
 * reserves them. The page counts as withheld while its head is there, and a
 * writer that renders the parsed fields alone would write it open.
 */
function withReservation(fields: FrontmatterMap): FrontmatterMap {
  if (!visibilityIsUnclear(fields)) return fields;
  const declared = pageVisibility(fields);
  if (declared.includes(REMOTE_DENY_VISIBILITY_TOKEN)) return fields;
  return { ...fields, visibility: [...declared, REMOTE_DENY_VISIBILITY_TOKEN] };
}

/**
 * `rendered` with what the page it replaces holds and the writer does not
 * write: every key of `held` that `rendered` lacks (a hand-set `visibility`
 * or `owner`, a key no writer knows), and the tags that are not the
 * product's own. A writer that renders a page whole from a parsed record
 * passes its fields through here, so a change of one field never strips the
 * reservation of the page. `own` names the keys the writer writes only at
 * times: their absence from `rendered` means they are gone. The same map is
 * returned when there is nothing to keep.
 */
export function keepHeldFields(
  held: FrontmatterMap,
  rendered: FrontmatterMap,
  own: ReadonlyArray<string> = [],
): FrontmatterMap {
  const kept: FrontmatterMap = {};
  for (const [key, value] of Object.entries(held)) {
    if (!Object.hasOwn(rendered, key) && !own.includes(key) && isFrontmatterKey(key)) {
      kept[key] = value;
    }
  }
  const tags = tagList(rendered["tags"]);
  // A `tags` rendered as a scalar is the writer's own value (the git digest's count), no tag list.
  const handTags = Array.isArray(rendered["tags"])
    ? tagList(held["tags"]).filter((tag) => !isProductTag(tag) && !tags.includes(tag))
    : [];
  if (Object.keys(kept).length === 0 && handTags.length === 0) return rendered;
  return {
    ...rendered,
    ...(handTags.length > 0 ? { tags: [...tags, ...handTags] } : {}),
    ...kept,
  };
}

/** {@link keepHeldFields} for a page rendered as text; the writer's own lines stay byte for byte. */
export function keepHeldFieldsInText(
  held: FrontmatterMap,
  text: string,
  own: ReadonlyArray<string> = [],
): string {
  const [rendered] = parseFrontmatterText(text);
  const next = keepHeldFields(held, rendered, own);
  if (next === rendered) return text;
  const lines = text.split("\n");
  const close = lines.indexOf("---", 1);
  if (lines[0] !== "---" || close < 0) return formatFrontmatter(next, text);
  const line = (key: string): string => `${key}: ${formatYamlValue(next[key] ?? "")}`;
  const retag = next["tags"] !== rendered["tags"];
  const written = lines
    .slice(1, close)
    .map((entry) => (retag && entry.startsWith("tags:") ? line("tags") : entry));
  const kept = Object.keys(next).filter((key) => !Object.hasOwn(rendered, key));
  return ["---", ...written, ...kept.map(line), ...lines.slice(close)].join("\n");
}

/**
 * Write a Markdown file with YAML-like frontmatter. Lists are serialized as
 * inline arrays. Scalars that would break the simple parser are quoted and
 * standard control chars are escaped.
 *
 * This variant is non-atomic — used for non-critical writes where a torn
 * file on crash is acceptable (the regenerated `index.md` would just be
 * rebuilt next run; the bootstrap files are templates that can be
 * re-emitted). For writes that must survive concurrent agents and
 * crashes, use `writeFrontmatterAtomic` instead.
 */
export function writeFrontmatter(path: string, metadata: FrontmatterMap, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, formatFrontmatter(metadata, body), "utf8");
}

export interface WriteFrontmatterAtomicOptions {
  /**
   * When `true`, overwrite an existing target atomically (`rename(2)`).
   * When `false` (default), fail with an `EEXIST`-shaped Error if the
   * target already exists, atomically (`link(2)` semantics).
   */
  readonly overwrite?: boolean;
  /**
   * Optional human-readable label for the artifact kind (e.g. `"receipt"`,
   * `"asset"`, `"pending request"`). When the underlying write hits
   * `EEXIST` and `overwrite` is false, the resulting error message becomes
   * `"<kind> already exists: <path>"` instead of the generic wording.
   * The label affects only the message and the error's `kind` field —
   * callers that don't supply it get the same
   * {@link FileAlreadyExistsError} with the same `EEXIST` code.
   */
  readonly existsErrorKind?: string;
  /**
   * The vault the page belongs to: a place in its fixed core is refused
   * ({@link assertOutsideCore}), and the EEXIST message names the page
   * relative to it.
   */
  readonly vaultForRelativePath?: string;
  /** The page is a note: its values keep their type for a reader of YAML ({@link editNoteText}). */
  readonly asNote?: boolean;
}

/**
 * Atomic frontmatter writer with optional exclusive-create semantics.
 *
 * Used by the Brain writers where:
 *   - the file must not be torn on crash → atomic rename/link;
 *   - "refuse to overwrite" must be race-free across concurrent processes
 *     (CLI + MCP server, multiple agents) → exclusive `link(2)` instead
 *     of the TOCTOU-prone `existsSync` + `writeFileSync` pair.
 *
 * Returns whether bytes were written. The overwrite branch skips a
 * byte-identical target: the rename pipeline lands a fresh inode on every
 * call, so a re-render that produced the exact bytes already on disk used
 * to bump the file's mtime anyway, and every mtime consumer downstream
 * (recency ranking, validity windows, vault-delta counts) read that
 * phantom bump as a change. Callers that ignore the return keep working
 * unchanged; the exclusive-create branch always writes or throws, so it
 * reports `true` and gains no compare step - a target that exists is a
 * refusal, never a skip.
 *
 * On a collision the function always throws a {@link FileAlreadyExistsError}
 * carrying `code === "EEXIST"`, the absolute path, and the `kind` when one
 * was supplied. Only the message differs between the two call shapes:
 * `"<kind> already exists: <vault-relative path>"` with a kind, the leaf's
 * generic wording without one.
 *
 * It re-wraps rather than re-throwing the leaf's error because the message
 * has to change (the kind, and a vault-relative path instead of an absolute
 * one that would leak the operator's home directory into CLI output and MCP
 * envelopes). The rejected alternative — the plain
 * `new Error(msg, { cause })` this used to throw — dropped `.code` on the
 * way out, leaving the errno reachable only through `.cause`; a caller that
 * wanted to retry a lost race then had nothing to key on but the message
 * string. Wrapping in the same class keeps the wording AND the type, and
 * `isFileAlreadyExists` recognises both shapes without a cause walk at the
 * call site.
 */
export function writeFrontmatterAtomic(
  path: string,
  metadata: FrontmatterMap,
  body: string,
  opts: WriteFrontmatterAtomicOptions = {},
): boolean {
  if (opts.vaultForRelativePath !== undefined) assertOutsideCore(opts.vaultForRelativePath, path);
  const contents = formatFrontmatter(metadata, body, opts.asNote);
  if (opts.overwrite) {
    return atomicWriteFileSync(path, contents, { skipIfUnchanged: true });
  }
  try {
    atomicCreateFileSyncExclusive(path, contents);
    return true;
  } catch (err) {
    if (opts.existsErrorKind && isFileAlreadyExists(err)) {
      // `vaultRelative` rather than a hand-rolled `startsWith(vault + "/")`
      // slice: the same rendering the rest of the tree uses, so a message
      // here and a message from any other reporting surface name the page
      // the same way, including on the Windows-separator input the manual
      // slice silently failed to strip.
      const rel = opts.vaultForRelativePath ? vaultRelative(path, opts.vaultForRelativePath) : path;
      throw new FileAlreadyExistsError(path, {
        kind: opts.existsErrorKind,
        displayPath: rel,
        cause: err,
      });
    }
    throw err;
  }
}

/**
 * A page left as it was, because the change could not be made without
 * losing something the parser does not keep. The message names no path:
 * the caller knows which page it asked about.
 */
export class FrontmatterEditError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "FrontmatterEditError";
  }
}

/** Fields to set, by key; `undefined` or `null` removes the key. */
export type FrontmatterChanges = Readonly<Record<string, FrontmatterValue | null | undefined>>;

/** The first line of a page that opens a frontmatter block. */
export const OPENING_FENCE_RE = /^---[^\S\n]*(?:\r?\n|$)/;
/** A list item that is a plain scalar: no map entry, block text or nested list. */
const COMPLEX_ITEM_RE = /^(?:[|>{&*!-]|\[(?!\[)|[^"'\s][^"']*:(?:\s|$))/;

/**
 * `raw` with the named fields changed and, when `body` is given, the text
 * after the block replaced. Every other byte stays: comments, nested
 * values, block text, quoting, line ends and a byte-order mark.
 *
 * {@link parseFrontmatter} reads a flat subset of YAML, so printing its map
 * back drops whatever the subset has no place for. A page this program does
 * not own is edited here instead. A page written by
 * {@link formatFrontmatter} comes out byte for byte as that function would
 * write the changed map.
 *
 * A `body` made from the page's own text keeps the indentation of its first
 * line, which the parser trims off. With `newText` it is a text of the
 * caller's, and that indentation stays only under an unchanged first line.
 *
 * @throws {FrontmatterEditError} when the changed field itself holds such
 *   content, or the result would not read back as asked.
 */
export function editFrontmatterText(
  raw: string,
  changes: FrontmatterChanges,
  body?: string,
  newText = false,
): string {
  return editedPage(raw, changes, body, { newText, asNote: false, emptyPair: true });
}

/**
 * {@link editFrontmatterText} for a note other programs read too. A text
 * keeps its type for a reader of YAML: `42` sent as a text is quoted, as a
 * number it stays bare, and a field whose type alone differs is written. A
 * block that loses its last field goes, and a page without one gets none; an
 * empty pair stands only where the text would be read as fields without it.
 */
export function editNoteText(raw: string, changes: FrontmatterChanges, body?: string): string {
  const how = { newText: true, asNote: true };
  try {
    return editedPage(raw, changes, body, { ...how, emptyPair: false });
  } catch (err) {
    if (!(err instanceof FrontmatterEditError)) throw err;
    return editedPage(raw, changes, body, { ...how, emptyPair: true });
  }
}

/**
 * `raw` with the text after its front matter block turned into what `change`
 * makes of it. The block, and a page `change` leaves alone, keep every byte.
 *
 * @throws {FrontmatterEditError} when the page would read with other fields.
 */
export function editNoteBody(raw: string, change: (text: string) => string): string {
  const mark = raw.charCodeAt(0) === BYTE_ORDER_MARK ? raw.slice(0, 1) : "";
  const text = raw.slice(mark.length);
  const block = matchFrontmatterBlock(text);
  if (opensUnclosedBlock(text)) throw unclosedBlock();
  let head = text.slice(0, noteTextStart(text));
  const held = text.slice(head.length);
  const next = change(held);
  if (next === held) return raw;
  const fields = JSON.stringify(parseFrontmatterText(text)[0]);
  const eol = lineEndOf(text);
  if (block !== null && held === "" && !head.endsWith("\n") && !/^\r?\n/.test(next)) head += eol;
  // An empty block reads back only with a blank line after it.
  const heads = block === null ? ["", `---${eol}---${eol}${eol}`] : [head, head + eol];
  for (const above of heads) {
    const page = above + next;
    if (opensUnclosedBlock(page)) continue;
    const [after, afterText] = parseFrontmatterText(page);
    if (JSON.stringify(after) === fields && afterText === next.trim()) return mark + page;
  }
  throw new FrontmatterEditError("its text would not read back as intended");
}

/** `text` with the line ends of `page`, when every one of them is CRLF. */
export function withLineEndsOf(page: string, text: string): string {
  const crlf = /\r\n/.test(page) && !/(?:^|[^\r])\n/.test(page);
  return crlf ? text.replace(/\r?\n/g, "\r\n") : text;
}

/** The line end of the first line of `text`. */
function lineEndOf(text: string): string {
  return /\r\n/.test(text.slice(0, text.indexOf("\n") + 1)) ? "\r\n" : "\n";
}

/** Whether `text` begins with the fence of a block that never closes: it reads as text, and no edit takes it. */
function opensUnclosedBlock(text: string): boolean {
  return OPENING_FENCE_RE.test(text) && matchFrontmatterBlock(text) === null;
}

function unclosedBlock(): FrontmatterEditError {
  return new FrontmatterEditError("its frontmatter block has no closing line");
}

interface PageEdit {
  /** `body` is a text of the caller's, not one made from the page's own. */
  readonly newText: boolean;
  /** Values keep their type for a reader of YAML ({@link editNoteText}). */
  readonly asNote: boolean;
  /** An empty block stands above a text without fields. */
  readonly emptyPair: boolean;
}

function editedPage(
  raw: string,
  changes: FrontmatterChanges,
  body: string | undefined,
  { newText, asNote, emptyPair }: PageEdit,
): string {
  const mark = raw.charCodeAt(0) === BYTE_ORDER_MARK ? raw.slice(0, 1) : "";
  const text = raw.slice(mark.length);
  const [current, currentBody] = parseFrontmatterText(text);
  const wanted: FrontmatterMap = { ...current };
  const names: string[] = [];
  for (const [key, value] of Object.entries(changes)) {
    if (!isFrontmatterKey(key)) throw new FrontmatterKeyError(key);
    if (value === undefined || value === null) {
      if (!Object.hasOwn(current, key)) continue;
      delete wanted[key];
    } else {
      // As it reads back, not as given: a number comes back as its text.
      const readBack = parseFrontmatterText(formatFrontmatter({ [key]: value }, "", asNote))[0][
        key
      ]!;
      if (
        Object.hasOwn(current, key) &&
        sameFrontmatterValue(current[key]!, readBack) &&
        !(asNote && typeDiffers(text, key, value))
      ) {
        continue;
      }
      wanted[key] = readBack;
    }
    names.push(key);
  }
  // The text reads back trimmed, so the space around it says nothing.
  const newBody = body?.trim();
  const changesBody = newBody !== undefined && newBody !== currentBody;
  if (names.length === 0 && !changesBody) return raw;

  const block = matchFrontmatterBlock(text);
  if (opensUnclosedBlock(text)) throw unclosedBlock();
  const eol = lineEndOf(text);
  let head = text.slice(0, noteTextStart(text));
  let rest = text.slice(head.length);
  if (names.length > 0) {
    const cr = eol === "\r\n" ? "\r" : "";
    let lines: string[] = [];
    let open = `---${eol}`;
    let close = `---${eol}${text === "" ? "" : eol}`;
    if (block !== null) {
      const from = text.indexOf("\n") + 1;
      open = text.slice(0, from);
      lines = block.block === "" && text.startsWith("---", from) ? [] : block.block.split("\n");
      close = text.slice(from + (lines.length === 0 ? 0 : block.block.length + 1), head.length);
    }
    for (const key of names) {
      const value = changes[key];
      const line =
        value === undefined || value === null
          ? null
          : `${key}: ${formatYamlValue(value, asNote)}${cr}`;
      lines = editFrontmatterLines(lines, key, line);
    }
    // An empty block reads back only with a blank line after it.
    if (lines.length === 0 && rest !== "" && !/\n[^\S\n]*\n/.test(close)) {
      const lineEnd = close.indexOf("\n");
      close =
        lineEnd < 0
          ? `${close}${eol}`
          : `${close.slice(0, lineEnd + 1)}${eol}${close.slice(lineEnd + 1)}`;
    }
    head = open + lines.map((line) => `${line}\n`).join("") + close;
    if (lines.length === 0 && !emptyPair) {
      head = "";
      // The blank lines set the text apart from the block that goes.
      rest = rest.replace(/^(?:[^\S\n]*\n)+/, "");
    }
  }
  if (changesBody) {
    const firstLine = (of: string): string => of.split("\n", 1)[0]!.trimEnd();
    const indented = !newText || firstLine(newBody) === firstLine(currentBody);
    const space = /^\s*/.exec(rest)![0];
    const lead = indented ? space : space.replace(/[^\n]*$/, "");
    const tail = rest.slice(rest.trimEnd().length);
    if (newBody === "") {
      head = head.trimEnd() + eol;
      rest = "";
    } else if (rest.trim() === "") {
      head = head === "" ? "" : `${head.trimEnd()}${eol}${eol}`;
      rest = `${newBody}${eol}`;
    } else {
      rest = lead + newBody + tail;
    }
  }
  if (asNote && emptyPair && head === "") head = `---${eol}---${eol}${eol}`;
  const edited = head + rest;
  if (asNote && opensUnclosedBlock(edited)) throw unclosedBlock();
  const [after, afterBody] = parseFrontmatterText(edited);
  const keys = new Set([...Object.keys(wanted), ...Object.keys(after)]);
  for (const key of keys) {
    if (
      !Object.hasOwn(wanted, key) ||
      !Object.hasOwn(after, key) ||
      !sameFrontmatterValue(wanted[key]!, after[key]!)
    ) {
      throw new FrontmatterEditError(`its field "${key}" would not read back as intended`);
    }
  }
  if (afterBody !== (newBody ?? currentBody)) {
    throw new FrontmatterEditError("its text would not read back as intended");
  }
  return mark + edited;
}

/** A plain scalar the core schema of YAML 1.2 reads as null, a truth value or a number. */
const OTHER_TYPE_RE =
  /^(?:|~|null|Null|NULL|true|True|TRUE|false|False|FALSE|[-+]?\d+|0o[0-7]+|0x[\da-fA-F]+|[-+]?(?:\.\d+|\d+(?:\.\d*)?)(?:[eE][-+]?\d+)?|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;
/** What an older reader of YAML takes for another type besides, and what would open a list. */
const RISKY_TEXT_RE =
  /^(?:null|true|false|yes|no|on|off|[-+]?0b[01_]+|[-+]?0x[\da-f_]+|[-+]?[\d.][\d_]*(?:\.[\d_]*)?(?:e[-+]?\d+)?|-(?:\s.*)?)$/i;

/** Whether the field `key` of the page `text` holds `value` as another type than it has. */
function typeDiffers(text: string, key: string, value: FrontmatterValue): boolean {
  const lines = (matchFrontmatterBlock(text)?.block ?? "").split("\n");
  const at = fieldLine(lines, key);
  // The parser also reads a nested field; its line belongs to another one.
  if (at < 0) return false;
  const held = KEY_VALUE_RE.exec(lines[at]!.trim())![2]!;
  const isText = typeof value === "string" || Array.isArray(value);
  let items = [held];
  if (held.startsWith("[")) items = inlineItems(held.slice(1, held.lastIndexOf("]")));
  else if (held === "" && Array.isArray(value)) {
    items = lines
      .slice(at + 1, fieldEnd(lines, at))
      .flatMap((line) => DASH_ITEM_RE.exec(line.trim())?.slice(1) ?? [])
      .map((item) => item ?? "");
  }
  return items.some(
    (item) => OTHER_TYPE_RE.test(item.replace(/(?:^|\s)#.*$/, "").trim()) === isText,
  );
}

const COMMENT_RE = /(?:^|\s)#/;

/** `value` without its quoted scalars. A quote inside a plain scalar (`Bob's`) opens none. */
function withoutQuoted(value: string): string {
  // Only in an inline list does a bracket or a comma come before a value.
  return value.startsWith("[")
    ? value.replace(/([[,])\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')/g, "$1")
    : value.replace(/^\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')/, "");
}

/** The line of the top-level field `key`, or -1. The last one counts, as in the parser. */
function fieldLine(lines: ReadonlyArray<string>, key: string): number {
  return lines.findLastIndex(
    (text) => !/^\s/.test(text) && KEY_VALUE_RE.exec(text.trim())?.[1] === key,
  );
}

/** The line after the last one that belongs to the field at `at`. */
function fieldEnd(lines: ReadonlyArray<string>, at: number): number {
  let end = at + 1;
  for (let i = end; i < lines.length; i++) {
    const text = lines[i]!;
    const trimmed = text.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    if (!/^\s/.test(text) && !DASH_ITEM_RE.test(trimmed)) break;
    end = i + 1;
  }
  return end;
}

/** Set (`line`) or remove (`null`) the top-level field `key` in the lines of a block. */
function editFrontmatterLines(lines: string[], key: string, line: string | null): string[] {
  const at = fieldLine(lines, key);
  if (at < 0) return line === null ? lines : [...lines, line];
  const end = fieldEnd(lines, at);
  const value = KEY_VALUE_RE.exec(lines[at]!.trim())![2]!;
  const held =
    /^[|>{&*!]/.test(value) ||
    // A comment after the value, or a map inside a list.
    COMMENT_RE.test(withoutQuoted(value)) ||
    (value.startsWith("[") && withoutQuoted(value).includes("{")) ||
    lines.slice(at + 1, end).some((text) => {
      const trimmed = text.trim();
      if (trimmed === "") return false;
      const item = value === "" ? DASH_ITEM_RE.exec(trimmed) : null;
      return (
        item === null ||
        COMPLEX_ITEM_RE.test(item[1] ?? "") ||
        COMMENT_RE.test(withoutQuoted(item[1] ?? ""))
      );
    });
  if (held) {
    throw new FrontmatterEditError(
      `its field "${key}" holds a comment, a nested value or block text that the change would lose`,
    );
  }
  return [...lines.slice(0, at), ...(line === null ? [] : [line]), ...lines.slice(end)];
}

function sameFrontmatterValue(a: FrontmatterValue, b: FrontmatterValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The exact text of the page at `path`, for a writer that will change it.
 * {@link parseFrontmatter} reads an unreadable page as an empty one, which
 * a writer must never print over the page.
 *
 * @throws {FrontmatterEditError} when it cannot be read or is not UTF-8.
 */
export function readPageForEdit(path: string): string {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? "unknown error";
    throw new FrontmatterEditError(`the page could not be read (${code})`, { cause: err });
  }
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch (err) {
    throw new FrontmatterEditError("the page is not valid UTF-8 text", { cause: err });
  }
}

/** How many hexadecimal digits of the hash a page checksum keeps. */
const PAGE_CHECKSUM_CHARS = 16;

/**
 * The checksum that names the state of a page: of its text as
 * {@link readPageForEdit} gives it, which is the bytes of the file, or of the
 * text a caller is shown when that is less.
 */
export function pageChecksum(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, PAGE_CHECKSUM_CHARS);
}

/**
 * Change fields, and with `body` the text, of the page at `path` in place
 * ({@link editFrontmatterText}). `body` gets the page's trimmed text as it
 * is now. Returns whether the page changed. `hold` as in
 * {@link writeEditedPage}.
 *
 * @throws {FrontmatterEditError} when the page is left as it was.
 */
export function editPageFrontmatter(
  path: string,
  changes: FrontmatterChanges,
  body?: (current: string) => string,
  hold?: PageHold,
): boolean {
  const raw = readPageForEdit(path);
  return writeEditedPage(
    path,
    raw,
    editFrontmatterText(raw, changes, body?.(parseFrontmatterText(raw)[1])),
    hold,
  );
}

/**
 * Runs the write of the page at `path` while its other writers wait
 * (`withNoteLock` of `store/local-lock.ts`), or throws an error with the
 * code `ELOCKED` and does not run it.
 */
export type PageHold = <T>(path: string, write: () => T) => T;

/**
 * Write `next` over a page that still holds `raw`; false when they are
 * equal. A writer of a page that others change too, a vault note above
 * all, passes `hold`: the comparison and the write then run under it.
 */
export function writeEditedPage(
  path: string,
  raw: string,
  next: string,
  hold: PageHold = (_path, write) => write(),
): boolean {
  try {
    return hold(path, () =>
      atomicWriteFileSync(path, next, { expectBefore: raw, skipIfUnchanged: true }),
    );
  } catch (err) {
    if (err instanceof FileDriftError) {
      throw new FrontmatterEditError("the page changed while it was being edited", { cause: err });
    }
    if ((err as NodeJS.ErrnoException | null)?.code === "ELOCKED") {
      throw new FrontmatterEditError(
        "another writer holds the page; nothing was written, try again shortly",
        { cause: err },
      );
    }
    throw err;
  }
}

/**
 * The form two titles are compared in when a title names a record: the
 * whitespace runs collapsed and trimmed (the pledge identity's own title
 * normalisation) and NFC, so a title typed in NFD on macOS is the stored
 * NFC title. Nothing else folds: case and punctuation stay, so "Ship the
 * parser to Ada" and "Ship the parser, to Ada" are two titles even though
 * their slugs key alike.
 */
export function titleIdentity(value: string): string {
  return value.replaceAll(/\s+/gu, " ").trim().normalize("NFC");
}

/**
 * The slug of the page a lookup by `value` names, for a lane whose pages
 * were once written under {@link slugify} and are never renamed: an older
 * release dropped a title's non-Latin words (a non-Latin word beside
 * "release" was `release`), gave a title with no Latin letter `unnamed-<hash>`, and kept
 * a bare Windows device name (`nul`). The {@link titleSlug} page is taken
 * when it is this record: one of its stored titles matches `value` under
 * `sameRecord` (by default, keys like it). Otherwise an old-slug page is
 * taken when it exists and is this record (`value` is that stored slug
 * itself, a listed slug passed back, or a stored title matches): the
 * value's own old slug, or the old slug of its new slug, where a record
 * whose new slug `value` takes was filed. So a different title that once
 * shared the old slug (another non-Latin word beside "release") does not
 * reach the page, and a page
 * at the new slug that holds another record does not hide this one. When
 * nothing matches the answer is the `titleSlug`, which a new record is
 * written under (and which a writer refuses while a page holds it).
 *
 * `storedTitles` answers the titles the page at a slug holds, or null when
 * there is no page there.
 */
export function resolveTitleSlug(
  value: string,
  storedTitles: (slug: string) => readonly string[] | null,
  sameRecord: (stored: string, value: string) => boolean = (stored) =>
    titleSlug(stored) === titleSlug(value),
): string {
  const slug = titleSlug(value);
  // The old slug of every form the value can have been typed in.
  const legacies = legacySlugsOf(value.trim(), slug);
  // An ASCII value (a device name aside) has one slug under both rules:
  // the answer is the old helper's, and nothing is read for it.
  if (legacies.length === 0) return slug;
  const atSlug = storedTitles(slug);
  if (atSlug !== null && atSlug.some((t) => sameRecord(t, value))) return slug;
  // The old slug of the value, then the old slug of the value's new slug:
  // a record an older release filed under `slugify(S)` whose own new slug
  // is `S` (a title with no ASCII letter at `unnamed-<hash of that title>`) is the record
  // a keying-alike value meets (the same title and an exclamation mark),
  // though the old hash of that value differs.
  for (const candidate of new Set([...legacies, slugify(slug)])) {
    if (candidate === slug) continue;
    const titles = storedTitles(candidate);
    if (titles === null) continue;
    if (value.trim() === candidate || titles.some((t) => sameRecord(t, value))) return candidate;
  }
  return slug;
}

/** How {@link locateTitledPage} reads the pages one lane holds. */
export interface TitledPageLookup<T> {
  /**
   * The page at `slug`, or null when there is none, when the caller's
   * reach withholds it, or when `slug` cannot name a page of this lane (a
   * bare device name a validated lane refuses). Asked before anything of
   * the page is parsed, so a withheld page is never read.
   */
  readonly read: (slug: string) => T | null;
  /** The title (statement) the page stores. */
  readonly titleOf: (page: T) => string;
  /**
   * Further stems that may hold the title, given the base slugs it keys
   * to (an identity-suffixed `<base>-<hex>` page). Asked only after the
   * bases missed.
   */
  readonly more?: (bases: readonly string[]) => Iterable<string>;
  /**
   * True for a slug this lane issues beyond the fixed points of
   * {@link titleSlug} and {@link slugify}: an identity-suffixed
   * `<base>-<hex>` stem, which is longer than {@link SLUG_MAX_LEN} when
   * its base is at the cap and so is no fixed point of either rule.
   */
  readonly issued?: (value: string) => boolean;
  /**
   * The stem of every page the lane holds, names only (`read` still
   * applies the caller's reach). With it, the slug a title keys to reaches
   * the record an older release filed under a hashed old slug, which no
   * value but the original title derives ({@link locateTitledPage}).
   */
  readonly stems?: () => Iterable<string>;
}

/** Where a lookup by a title or a listed slug landed. */
export interface TitledPageLocation<T> {
  /** The page's slug, or the {@link titleSlug} a refusal names when none matched. */
  readonly slug: string;
  readonly page: T | null;
}

/** The hex digits of the identity suffix (`<base>-<hex>`) a lane appends when its base slot is held. */
export const IDENTITY_SUFFIX_HEX_LENGTH = 6;

/**
 * True for an identity-suffixed stem `<base>-<6 hex>` whose base is a slug
 * either rule issues ({@link isTitleSlug}). At the slug cap such a stem is
 * longer than any slug a title keys to, so it is no fixed point of
 * {@link titleSlug} and is recognised by its shape.
 */
export function isIdentitySuffixedStem(value: string): boolean {
  const cut = value.length - IDENTITY_SUFFIX_HEX_LENGTH - 1;
  return (
    cut > 0 &&
    value[cut] === "-" &&
    /^[0-9a-f]+$/u.test(value.slice(cut + 1)) &&
    isTitleSlug(value.slice(0, cut))
  );
}

/** The identity-suffixed stems among `stems` whose base is one of `bases`, in the order given. */
export function identitySuffixedStemsOf(
  stems: Iterable<string>,
  bases: readonly string[],
): string[] {
  const out: string[] = [];
  for (const name of stems) {
    const cut = name.length - IDENTITY_SUFFIX_HEX_LENGTH - 1;
    if (cut <= 0 || name[cut] !== "-" || !/^[0-9a-f]+$/u.test(name.slice(cut + 1))) continue;
    if (bases.includes(name.slice(0, cut))) out.push(name);
  }
  return out;
}

/**
 * True when `value` is a slug a titled lane issues verbatim: a fixed point
 * of {@link titleSlug} or of the older {@link slugify} (every slug either
 * rule ever wrote, the capped, hashed and device-suffixed ones included).
 */
export function isTitleSlug(value: string): boolean {
  const normalized = value.normalize("NFC");
  return titleSlug(normalized) === normalized || slugify(normalized) === normalized;
}

/**
 * The page a caller's title or listed slug names, for a lane whose pages
 * were once written under {@link slugify} and are never renamed, and where
 * a title is matched as the record's identity, not merely by its slug.
 *
 * A title names only a page whose stored title has the same
 * {@link titleIdentity}: at its {@link titleSlug}, at the Latin-only slug
 * an older release gave it, or at a stem `more` adds (the identity-suffixed
 * page a title takes when its base slug was held). A value that is itself
 * a slug the lane issues ({@link isTitleSlug}, or `issued`) also names the
 * page stored at it, whatever title that page holds, unless a page at the
 * value's own slugs stores the value as its exact title: the title wins,
 * so a statement never selects a page that stores another statement. The
 * writers refuse to mint a record that would make the two meanings part
 * ({@link claimedTitleSlot}), so for records they wrote both hold.
 *
 * When nothing matches the answer is the `titleSlug` (the value itself
 * for an `issued` stem) with no page, which depends only on the value,
 * never on what `read` withheld. An absent slug both rules give alike
 * (every ASCII one) reads nothing more.
 */
export function locateTitledPage<T>(
  value: string,
  lookup: TitledPageLookup<T>,
): TitledPageLocation<T> {
  return locate(value, lookup, true);
}

/**
 * The page that stores exactly `value` as its title (a
 * {@link locateTitledPage} lookup that never answers a page by its slug
 * alone), or null.
 */
export function findTitledPage<T>(
  value: string,
  lookup: TitledPageLookup<T>,
): TitledPageLocation<T> | null {
  const located = locate(value, lookup, false);
  return located.page !== null ? located : null;
}

/**
 * The slug that makes writing a new record titled `value` ambiguous, or
 * null when its {@link titleSlug} may be written (the lane still refuses a
 * slot a page already occupies). Two cases:
 *
 * 1. `value` is itself a slug the lane issues and the page at it stores
 *    another title: a record titled `value` would make that listed slug
 *    name two records.
 * 2. A record whose exact title is `value`'s new slug `S` exists away from
 *    `S` (at the Latin-only slug an older release gave it, or at an
 *    identity-suffixed stem): `S` is that record's own new slug, and a
 *    record written there would answer a lookup by `S` while the title `S`
 *    names the other one.
 *
 * Asked through `read`, so a page the caller's reach withholds is not
 * there for it.
 */
export function claimedTitleSlot<T>(value: string, lookup: TitledPageLookup<T>): string | null {
  const trimmed = value.trim();
  const wanted = titleIdentity(trimmed);
  if (isIssued(trimmed, lookup)) {
    const page = lookup.read(trimmed);
    if (page !== null && titleIdentity(lookup.titleOf(page)) !== wanted) return trimmed;
  }
  const slot = titleSlug(trimmed);
  if (slot !== wanted && findTitledPage(slot, lookup) !== null) return slot;
  return null;
}

function isIssued<T>(value: string, lookup: TitledPageLookup<T>): boolean {
  return isTitleSlug(value) || (lookup.issued?.(value) ?? false);
}

function locate<T>(
  value: string,
  lookup: TitledPageLookup<T>,
  bySlug: boolean,
): TitledPageLocation<T> {
  const trimmed = value.trim();
  const slug = titleSlug(trimmed);
  const legacies = legacySlugsOf(trimmed, slug);
  const wanted = titleIdentity(trimmed);
  const seen = new Map<string, T | null>();
  const at = (candidate: string): T | null => {
    if (!seen.has(candidate)) seen.set(candidate, lookup.read(candidate));
    return seen.get(candidate) ?? null;
  };
  const holds = (page: T | null): page is T =>
    page !== null && titleIdentity(lookup.titleOf(page)) === wanted;
  // A slug spelled in NFD is the same slug: a macOS restore wrote the
  // record's file in NFD, and `list` gives that name back.
  const fixedPoint =
    slug === trimmed || slug === trimmed.normalize("NFC") || legacies.includes(trimmed);
  const issued = fixedPoint || (lookup.issued?.(trimmed) ?? false);
  const miss = { slug: fixedPoint || !issued ? slug : trimmed, page: null };
  let listed: T | null = null;
  let listedSlug = trimmed;
  if (issued) {
    listed = at(trimmed);
    // The same slug in the other Unicode form: a macOS restore writes a
    // record's file in NFD, so the slug the record was issued under (NFC)
    // and the one `list` now prints (NFD) both name it.
    for (const form of [trimmed.normalize("NFD"), trimmed.normalize("NFC")]) {
      if (listed !== null || form === trimmed) continue;
      listed = at(form);
      if (listed !== null) listedSlug = form;
    }
    if (holds(listed)) return { slug: listedSlug, page: listed };
    // An absent slug both rules give alike (every ASCII one) reads nothing
    // more: the old helper's answer, unless the lane files a title at more
    // stems than its slugs (an identity-suffixed pledge, whose base may
    // have been removed). A title that is its own `titleSlug` (a title
    // with no ASCII letter) may still sit under its old slug, so it goes on.
    if (listed === null && legacies.length === 0 && lookup.more === undefined) return miss;
  }
  // The old slug of every Unicode form of the value: a title stored as
  // "Caf\u00e9 plan" was filed at `caf-plan`, and the same title typed
  // with a decomposed accented letter gives `cafe-plan`.
  // The new slug in NFD too: a record whose file a macOS restore renamed
  // to NFD (and a vault synced from that Mac carries) sits there on a
  // filesystem that keeps the two forms apart.
  const nfd = slug.normalize("NFD");
  const bases = nfd === slug ? [slug, ...legacies] : [slug, nfd, ...legacies];
  for (const candidate of bases) {
    const page = at(candidate);
    if (holds(page)) return { slug: candidate, page };
  }
  // Every stem the title may be filed at is asked before the listed slug
  // answers a page that stores another title: the title wins.
  for (const candidate of lookup.more?.(bases) ?? []) {
    const page = at(candidate);
    if (holds(page)) return { slug: candidate, page };
  }
  // A title with no Latin letter was filed at `unnamed-<hash>` of its exact
  // spelling, spaces included, so the same title typed with other runs of
  // spaces (one space or three between two words) derives another
  // hash: the lane's
  // hashed old stems are read for the page that stores it. Only such a
  // title pays for the listing.
  if (lookup.stems !== undefined) {
    for (const name of hashedOldStemsFor(trimmed, lookup.stems)) {
      if (bases.includes(name)) continue;
      const page = at(name);
      if (holds(page)) return { slug: name, page };
    }
  }
  if (bySlug && listed !== null) return { slug: listedSlug, page: listed };
  // The slug a title keys to, typed while no page sits at it, names the
  // record an older release filed under an old slug, as it would if that
  // record sat at its new slug: the one record whose stored title keys to
  // the value. Two such records name neither.
  if (bySlug && issued && listed === null && slug === trimmed && slug !== slugify(slug)) {
    const keyed = recordsKeyedTo(slug, lookup, at);
    if (keyed.length === 1) return keyed[0]!;
  }
  return miss;
}

/**
 * Up to two records an older release filed away from `slug` whose stored
 * title's {@link titleSlug} is `slug`: at its Latin-only slug, at a hashed
 * `unnamed-<hex>` slug (a title with no Latin letter, whose hash no other
 * value derives), or, where `stems` lists the lane, at a longer old slug
 * the cap cut `slug` short of, or at a lane-issued stem of the Latin-only
 * slug (an identity-suffixed pledge). Only old slugs are read: a page under
 * a new slug is reached by that slug itself.
 */
function recordsKeyedTo<T>(
  slug: string,
  lookup: TitledPageLookup<T>,
  at: (candidate: string) => T | null,
): TitledPageLocation<T>[] {
  const legacies = [...new Set(legacySlugForms(slug))];
  const out: TitledPageLocation<T>[] = [];
  const consider = (candidate: string): void => {
    const page = at(candidate);
    if (page !== null && titleSlug(lookup.titleOf(page)) === slug) {
      out.push({ slug: candidate, page });
    }
  };
  for (const legacy of legacies) consider(legacy);
  const capped = slug.length >= SLUG_MAX_LEN - 1;
  // Only the hash fallback itself (`unnamed-<8 hex>`): an ordinary base
  // such as `unnamed-release` keeps its longer stems.
  const hashed = legacies.some((legacy) => HASHED_FALLBACK_RE.test(legacy));
  for (const name of lookup.stems?.() ?? []) {
    if (out.length >= 2) break;
    if (name === slug || legacies.includes(name) || !OLD_SLUG_STEM_RE.test(name)) continue;
    const longer =
      !hashed &&
      legacies.some(
        (legacy) => name.startsWith(`${legacy}-`) && (capped || (lookup.issued?.(name) ?? false)),
      );
    if (longer || HASHED_SLUG_STEM_RE.test(name)) consider(name);
  }
  return out.slice(0, 2);
}

/**
 * Every Latin-only {@link slugify} slug an older release may have filed
 * `value` under, in a fixed order, without repeats: one per Unicode form
 * the value can have been typed in (as given, NFC, NFD; "Caf\u00e9" typed
 * with a precomposed accented letter was `caf`, typed with a combining
 * mark `cafe`), and
 * the same for its whitespace-canonical spelling ({@link titleIdentity}):
 * a title with no Latin letter was `unnamed-<hash>` of its exact spaces,
 * and a title is the same record whatever runs of spaces it is typed
 * with. Every lane that looks for a record under its old slug asks all of
 * them; for an ASCII value they are one slug.
 */
export function legacySlugForms(value: string): string[] {
  const identity = titleIdentity(value);
  const out: string[] = [];
  for (const form of [
    value,
    value.normalize("NFC"),
    value.normalize("NFD"),
    identity,
    identity.normalize("NFD"),
  ]) {
    const legacy = slugify(form);
    if (!out.includes(legacy)) out.push(legacy);
  }
  return out;
}

/**
 * The hashed old stems (`unnamed-<hex>`, bare or with a lane's suffix)
 * among the lane's `stems` that may hold `value`, when `value` is a title
 * with no Latin letter: an older release filed such a title at the hash of
 * its exact spelling, spaces included, so the same title typed with other
 * runs of spaces derives another hash, and only reading the page tells.
 * Empty, and `stems` never listed, for any other value.
 */
export function hashedOldStemsFor(value: string, stems: () => Iterable<string>): string[] {
  const slug = titleSlug(value);
  if (!legacySlugsOf(value, slug).some((legacy) => HASHED_FALLBACK_RE.test(legacy))) return [];
  return [...stems()].filter((name) => HASHED_SLUG_STEM_RE.test(name));
}

/** {@link legacySlugForms} other than `slug` itself. */
function legacySlugsOf(value: string, slug: string): string[] {
  return legacySlugForms(value).filter((legacy) => legacy !== slug);
}

/** The bare hash fallback slug, `unnamed-<8 hex>`. */
const HASHED_FALLBACK_RE = new RegExp(
  `^${SLUG_FALLBACK_PREFIX}-[0-9a-f]{${SLUG_FALLBACK_HASH_LEN}}$`,
  "u",
);

/** A stem only the Latin-only {@link slugify} rule can have written. */
const OLD_SLUG_STEM_RE = /^[a-z0-9-]+$/u;
/** A hashed `unnamed-<hex>` slug, bare or with a lane's suffix. */
const HASHED_SLUG_STEM_RE = new RegExp(
  `^${SLUG_FALLBACK_PREFIX}-[0-9a-f]{${SLUG_FALLBACK_HASH_LEN}}(?:-[0-9a-f]+)?$`,
  "u",
);

/**
 * The file stem `<slug>-<suffix>` of a page keyed by `value` and an
 * identity suffix (a source path and its hash), for a lane whose pages
 * were once written under {@link slugify} and are never renamed. The
 * suffix alone names the record, so the old-slug page with the same suffix
 * IS this record: it is taken when it exists and the {@link titleKeySlug}
 * page does not, and a re-run updates that page instead of writing a
 * second one beside it. Otherwise the answer is the `titleKeySlug` stem.
 * The stem is prefixed and suffixed, so it is never a bare device name and
 * takes no device suffix: for an ASCII value (`CON` included) both stems
 * are equal to the old one and `exists` is never asked.
 */
export function resolveSuffixedTitleSlug(
  value: string,
  suffix: string,
  exists: (stem: string) => boolean,
): string {
  const fresh = `${titleKeySlug(value)}-${suffix}`;
  // The old slug of every form the value can have been typed in.
  const legacies = legacySlugForms(value)
    .map((legacy) => `${legacy}-${suffix}`)
    .filter((legacy) => legacy !== fresh);
  const nfdFresh = fresh.normalize("NFD");
  if (nfdFresh !== fresh && !legacies.includes(nfdFresh)) legacies.push(nfdFresh);
  if (legacies.length === 0 || exists(fresh)) return fresh;
  return legacies.find((legacy) => exists(legacy)) ?? fresh;
}

/** Where {@link locateSuffixedTitleStem} landed. */
export interface SuffixedTitleStem {
  /** The stem the caller reads, rewrites and names. */
  readonly stem: string;
  /**
   * True when the record's page exists but the caller's reach withholds
   * it: the caller then neither reads nor writes any page and answers as
   * for an absent one, under `stem` (the new slug's stem, so the name does
   * not tell which page exists either).
   */
  readonly withheld: boolean;
}

/**
 * {@link resolveSuffixedTitleSlug} with the caller's reach applied to the
 * stem it selects, before anything of that page is read or written: the
 * new-slug page, or the old-slug page that is the same record. A selected
 * page the caller may not read is withheld whichever slug it sits under,
 * so a rewrite in place never touches it and no second page is written
 * beside it.
 */
export function locateSuffixedTitleStem(
  value: string,
  suffix: string,
  exists: (stem: string) => boolean,
  readable?: (stem: string) => boolean,
): SuffixedTitleStem {
  const selected = resolveSuffixedTitleSlug(value, suffix, exists);
  if (readable === undefined || readable(selected) || !exists(selected)) {
    return { stem: selected, withheld: false };
  }
  return { stem: `${titleKeySlug(value)}-${suffix}`, withheld: true };
}

/**
 * Extract unique `[[wikilink]]` targets from Markdown content. Skips media
 * file extensions, links inside fenced or inline code blocks, and links
 * whose opening or closing bracket is backslash-escaped (an odd backslash
 * run before it - the same rule the neutralizer's detector applies, so a
 * `\[[literal]]` span is data here too and never joins the link graph).
 */
export function extractWikilinks(content: string): string[] {
  const masked = maskCodeRegions(content, () => " ");
  const seen = new Set<string>();
  const result: string[] = [];
  for (const m of masked.matchAll(WIKILINK_TARGET_RE)) {
    if (!isLiveWikilinkSpan(masked, m.index!, m.index! + m[0].length)) continue;
    const target = m[1]!;
    const dot = target.lastIndexOf(".");
    const ext = dot >= 0 ? target.slice(dot).toLowerCase() : "";
    if (MEDIA_EXTENSIONS.has(ext)) continue;
    if (!seen.has(target)) {
      seen.add(target);
      result.push(target);
    }
  }
  return result;
}

/**
 * What every walker in this module accepts. Separate from
 * {@link ListVaultPagesOptions} because only the walker that PARSES
 * frontmatter can answer the visibility question, and a shared type would
 * have let the cheap basename walkers claim an answer they cannot give.
 */
export interface VaultWalkOptions {
  readonly skipDirs?: ReadonlyArray<string>;
  readonly skipFiles?: ReadonlyArray<string>;
  /**
   * Opt-in diagnostic sink (unit F). When supplied, the walk appends a
   * notice for every directory it could not read and every frontmatter
   * line it dropped, each carrying the absolute path it happened to.
   *
   * The sink is OPT-IN rather than a widened return type so a caller
   * that has nowhere to report stays byte-identical and pays nothing.
   * The walk's control flow does not depend on it: an unreadable
   * subtree is skipped and a page with a dropped line is still listed,
   * exactly as before.
   */
  readonly notices?: DegradationNotice[];
  /** Site recorded on the notices; defaults to `vault.listVaultPages`. */
  readonly site?: string;
  /**
   * The walk serves a judge of privacy, which has to know that a note a text
   * names is private: it reads the folders of the fixed core too. Never set
   * for a list anyone is shown.
   */
  readonly judging?: boolean;
}

/** The notes of a vault, asked for by what a link calls them. */
export interface NoteNames {
  /** Every note, by its vault-relative path with `/` separators. */
  readonly paths: () => ReadonlyArray<string>;
  /** The notes with that name, or with that end of their path, else those with that alias. */
  readonly named: (name: string) => ReadonlyArray<string>;
  /** The notes with that name or that end of their path alone: no note is read for it. */
  readonly filed: (name: string) => ReadonlyArray<string>;
}

export interface ListVaultPagesOptions extends VaultWalkOptions {
  /**
   * How far the caller of this walk reached, minted by the transport
   * (`src/core/paths/transport-reach.ts`). REQUIRED, and deliberately so.
   *
   * This walker is one of the three roots every callable surface reaches
   * page content through, and the two ways to get it wrong fail in
   * opposite directions: a maintenance lane that quietly stopped seeing
   * reserved pages would corrupt the link graph it repairs, while a read
   * surface that quietly saw them would be the boundary failing. Neither
   * is a decision to make by omission, so there is no default to inherit
   * - every call site says which caller it is walking for.
   */
  readonly reach: TransportReach;
}

const LIST_VAULT_PAGES_SITE = "vault.listVaultPages";

/**
 * Fixed-locale, numeric-aware collation for the page listing sort. A bare
 * `localeCompare` answers to the host's default locale, so the same vault
 * lists in different orders on different machines - and a lexicographic
 * read of titles puts "note 10" before "note 2". Pinning the locale and
 * turning on `numeric` makes the listing order a property of the vault,
 * not of the machine reading it. The `toLowerCase` pre-pass stays at the
 * sort site: case-insensitivity is the long-standing contract, and the
 * `sensitivity` options would change more than the case handling promised.
 */
const COLLATOR = new Intl.Collator("en", { numeric: true });

/**
 * The tag list a page whose file could not be read answers with: the
 * reserved token, so a page nobody can measure is treated exactly as one
 * that reserved itself. The twin of `UNMEASURABLE_VISIBILITY` in
 * `core/search/result-filters.ts`, which makes the same substitution for
 * roots A and C - spelled from the same exported token so the two cannot
 * come to mean different things.
 */
const UNMEASURABLE_PAGE_VISIBILITY: ReadonlyArray<string> = Object.freeze([
  REMOTE_DENY_VISIBILITY_TOKEN,
]);

/**
 * The notes a page with this frontmatter quotes: a tension quotes two, a
 * pledge the page its promise was read from, any other page none.
 */
export function quotedNotes(meta: FrontmatterMap): ReadonlyArray<string> {
  const { type, subject_a: a, subject_b: b, source } = meta;
  if (type === "tension" && typeof a === "string" && typeof b === "string") return [a, b];
  if (typeof source !== "string" || !PLEDGE_KEYS.every((key) => key in meta)) return [];
  const page = pageNamedBy(source);
  return page === null ? [] : [page];
}

/** The keys every pledge page is written with, beside its `source`. */
const PLEDGE_KEYS: ReadonlyArray<string> = Object.freeze(["due", "evidence", "fulfilled"]);
/** The kinds of page that restate one source: a distillation and an ingest summary. */
const RESTATING_KINDS: ReadonlyArray<string> = Object.freeze([
  "brain-distillation",
  "brain-source",
]);

/**
 * The page a distillation or an ingest summary restates, or `null` for any
 * other page. The source may as well be an address, a file outside the vault
 * or a page named without its ending, so whether a page stands there is the
 * caller's to ask.
 */
export function restatedNote(meta: FrontmatterMap): string | null {
  const { kind, source_path: source } = meta;
  if (typeof kind !== "string" || !RESTATING_KINDS.includes(kind)) return null;
  if (typeof source !== "string" || source.trim() === "" || source.includes("://")) return null;
  return pageNamedBy(source) ?? pageNamedBy(`${unlinked(source)}.md`);
}

/** The name a recorded source holds, its link brackets taken off. */
function unlinked(source: string): string {
  return source
    .trim()
    .replace(/^\[\[(.*)\]\]$/u, "$1")
    .trim();
}

/** The Markdown page a recorded source names; `null` for free text. */
function pageNamedBy(source: string): string | null {
  const page = posix.normalize(unlinked(source).replaceAll("\\", "/"));
  return page.toLowerCase().endsWith(".md") ? page : null;
}

/**
 * May a remote caller read the notes a page quotes? A tension repeats a
 * sentence of each of its two subjects, and its own `visibility:` says what
 * theirs said when it was written. It is readable only while both are: a note
 * reserved, deleted or moved since takes its sentence back. A note is named by
 * its path, or by the `id:` it declares; an id that a withheld note declares
 * too is withheld. `readable` answers false for a page that quotes itself, so
 * two that name each other end the question.
 *
 * A page that restates a source ({@link restatedNote}) is asked the same while
 * the source is a page of the vault (`exists`); one that restates anything
 * else, or a page that is gone, is judged by its own frontmatter alone. A
 * source recorded as an absolute path into `vault` is the page there.
 */
export function quotesReadable(
  vault: string,
  meta: FrontmatterMap,
  readable: (rel: string) => boolean,
  declaring: (id: string) => ReadonlyArray<string>,
  exists: (rel: string) => boolean,
): boolean {
  const named = restatedNote(meta);
  const source = named !== null && isAbsolute(named) ? vaultRelative(named, vault) : named;
  if (source !== null && exists(source) && !readable(source)) return false;
  return quotedNotes(meta).every((subject) => {
    if (readable(subject)) return true;
    const notes = declaring(subject);
    return notes.length > 0 && notes.every(readable);
  });
}

/** What a page says of itself to a reader on another machine. */
export type PageMark = "open" | "withheld";

/** {@link pageMark} of the skill in `folder`; `null` when it holds no `SKILL.md`. */
export function skillFolderMark(folder: string): PageMark | null {
  return pageMark(join(folder, SKILL_FILE_NAME));
}

/**
 * Whether the page at the absolute path `file` is open to a reader on another
 * machine by its own head; `null` when no file is there. One that is there and
 * cannot be read is withheld.
 */
export function pageMark(file: string): PageMark | null {
  let text: string;
  try {
    // Most folders asked about hold none, and a failed read costs more.
    if (statSync(file, { throwIfNoEntry: false }) === undefined) return null;
    text = readFileSync(file, "utf8");
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return code === "ENOENT" || code === "ENOTDIR" ? null : "withheld";
  }
  const tokens = remoteDenyVisibilityTokens(parseFrontmatterText(text)[0]);
  return isRemotelyReadable(tokens, TRANSPORT_REACH.remote) ? "open" : "withheld";
}

/**
 * Whether the file at an absolute path lies in a skill that is withheld from a
 * reader on another machine, at any depth and in any folder: the files beside a
 * `SKILL.md` carry no mark of their own. The root of the vault is no skill. The
 * folders of the path as given are asked, and those of the place it really is,
 * so a link to such a file is judged as the file, and a file that is still to be
 * made by the folders that are there; a caller that knows its paths hold no link
 * passes `throughLinks` false. Each folder is asked once for the
 * life of the returned function. `markOf` says what the skill in a folder says
 * of itself, for a caller that keeps skills elsewhere than in files; `top` is
 * the vault as that folder spells it.
 */
export function insideWithheldSkill(
  vaultDir: string,
  throughLinks = true,
  markOf: (folder: string, top: string) => PageMark | null = skillFolderMark,
): (file: string) => boolean {
  const root = resolve(vaultDir);
  const asked = new Map<string, boolean>();
  const withheld = (folder: string, top: string): boolean => {
    if (folder === top || dirname(folder) === folder) return false;
    let answer = asked.get(folder);
    if (answer === undefined) {
      answer = withheld(dirname(folder), top) || markOf(folder, top) === "withheld";
      asked.set(folder, answer);
    }
    return answer;
  };
  const real = new Map<string, string | null>();
  const realPath = (path: string): string | null => {
    let found = real.get(path);
    if (found === undefined) {
      found = realPathOf(path);
      real.set(path, found);
    }
    return found;
  };
  const realPlace = (folder: string): string => {
    const found = realPath(folder);
    if (found !== null || dirname(folder) === folder) return found ?? folder;
    return join(realPlace(dirname(folder)), basename(folder));
  };
  const reallyWithheld = (file: string): boolean => {
    const folder = realPlace(dirname(file));
    const named = join(folder, basename(file));
    const target = unlessAbsent(() => lstatSync(named))?.isSymbolicLink()
      ? realPathOf(named)
      : named;
    // Where the path holds no link, its folders have been asked already.
    if (target === null || target === file) return false;
    const top = realPath(root);
    return top !== null && withheld(dirname(target), top);
  };
  return (path) => {
    const file = resolve(path);
    if (withheld(dirname(file), root)) return true;
    try {
      return throughLinks && reallyWithheld(file);
    } catch {
      // It cannot be told where the file is.
      return true;
    }
  };
}

/** The place `path` leads to; `null` when nothing is there. */
function realPathOf(path: string): string | null {
  return unlessAbsent(() => realpathSync.native(path));
}

/** What `look` finds; `null` when nothing is at the place, a file on the way to it included. */
function unlessAbsent<T>(look: () => T): T | null {
  try {
    return look();
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw error;
  }
}

/** The key by which a staged rewrite names the skill whose text it replaces. */
export const REWRITES_SKILL_KEY = "rewrites_skill";

/** The kind of a page that proposes a skill, a staged rewrite of one included. */
export const SKILL_PROPOSAL_KIND = "brain-skill-proposal";

/**
 * May a reader on another machine see a page with this frontmatter, for the
 * skill it rewrites? A staged rewrite repeats that skill, so it is shown only
 * beside an open one: not when the skill is withheld, and not when it is gone
 * and can no longer say. Any other page rewrites none. `alsoIn` are folders of
 * skills beside those of the vault.
 */
export function rewrittenSkillOpen(
  vaultDir: string | null,
  meta: FrontmatterMap,
  alsoIn: () => ReadonlyArray<string> = () => [],
): boolean {
  const name = meta[REWRITES_SKILL_KEY];
  if (meta["kind"] !== SKILL_PROPOSAL_KIND || name === undefined) return true;
  const marks = marksOfSkill(vaultDir, name, alsoIn);
  return marks !== null && marks.includes("open") && !marks.includes("withheld");
}

/**
 * Whether a page with this frontmatter rewrites a skill of the vault that is
 * withheld: what is written from it is private too. A skill that is gone, or
 * kept outside the vault, is no sign of a private one; a name that cannot be
 * judged is.
 */
export function rewritesWithheldSkill(vaultDir: string, meta: FrontmatterMap): boolean {
  if (meta["kind"] !== SKILL_PROPOSAL_KIND || meta[REWRITES_SKILL_KEY] === undefined) return false;
  return marksOfSkill(vaultDir, meta[REWRITES_SKILL_KEY])?.includes("withheld") ?? true;
}

/** The marks of the skills called `name`, by folder of skills; `null` for what is no name of one. */
function marksOfSkill(
  vaultDir: string | null,
  name: unknown,
  alsoIn: () => ReadonlyArray<string> = () => [],
): ReadonlyArray<PageMark | null> | null {
  if (typeof name !== "string" || !/^[^./\\][^/\\]*$/u.test(name)) return null;
  const own = [BRAIN_SKILLS_REL, SWITCHED_SKILLS_DIR].map((rel) => join(vaultDir ?? "", rel));
  return [...(vaultDir === null ? [] : own), ...alsoIn()].map((root) =>
    skillFolderMark(join(root, name)),
  );
}

/** Notes by the `id:` they declare. */
export function declaredNoteIds(
  notes: Iterable<{ readonly rel: string; readonly meta: FrontmatterMap }>,
): ReadonlyMap<string, ReadonlyArray<string>> {
  const byId = new Map<string, string[]>();
  for (const { rel, meta } of notes) {
    const id = typeof meta["id"] === "string" ? meta["id"].trim() : "";
    if (id === "") continue;
    const held = byId.get(id);
    if (held === undefined) byId.set(id, [rel]);
    else held.push(rel);
  }
  return byId;
}

/**
 * Walk the vault and return every Markdown page with parsed frontmatter
 * metadata. Pages are sorted by title (case-insensitive) with a
 * numeric-aware, fixed-locale collation — the order does not depend on
 * the host locale and "note 2" precedes "note 10" on every machine.
 * Excluded dirs/files mirror the Python defaults.
 *
 * Pass `opts.notices` to collect what the walk discarded — see
 * {@link VaultWalkOptions}.
 *
 * Root B of the visibility boundary: a page reserved against remote reads
 * is dropped at {@link TRANSPORT_REACH.remote}, over the frontmatter this
 * walk has already parsed, so a caller pays no extra read. The drop
 * happens BEFORE the sort and before the array leaves this function, so
 * no caller can count what it cannot see - a total that still included
 * the withheld page would answer "there is one more page here than I am
 * showing you". A vault that never wrote the token is byte-identical at
 * both reaches.
 *
 * The reservation is read through {@link remoteDenyVisibilityTokens}, so
 * an informal privacy marker (`access: private`, `confidentiality:
 * secret`, `sensitivity: confidential`) withholds the page exactly as a
 * `visibility: private` declaration does. The marker is not a
 * caller-scope token and this walk knows no scopes; it answers the reach
 * question only.
 *
 * FAILS CLOSED on a page whose file could not be read, which is the one
 * input the three roots must not disagree about. The parsed map resolves
 * an unreadable file to `{}`, and reading that as "declares nothing"
 * would admit at remote reach exactly the page
 * {@link isPathReadableAtReach} denies for roots A and C - so the walk
 * carries the read verdict beside the map (see {@link WalkedPage}) and
 * substitutes {@link UNMEASURABLE_PAGE_VISIBILITY} for it, which is the
 * same substitution those roots make.
 *
 * A page is dropped with any note it quotes or restates
 * ({@link quotesReadable}), over the same walk. Below local reach a page that
 * lists the notes of the vault ({@link isGeneratedListRel}) is dropped too: its
 * frontmatter alone may name a private one. So is a file of a skill that is
 * withheld ({@link insideWithheldSkill}) and a rewrite of one
 * ({@link rewrittenSkillOpen}).
 */
export function listVaultPages(vaultDir: string, opts: ListVaultPagesOptions): VaultPage[] {
  const skipDirs = new Set(opts.skipDirs ?? DEFAULT_SKIP_DIRS);
  const skipFiles = new Set((opts.skipFiles ?? DEFAULT_SKIP_FILES).map((f) => f.toLowerCase()));

  const walked: WalkedPage[] = [];
  // Below local reach a page is dropped with a private note it quotes, so the
  // walk has to know the notes of the core folders too; it lists none of them.
  const judging = opts.reach !== TRANSPORT_REACH.local;
  walk(vaultDir, vaultDir, skipDirs, skipFiles, walked, {
    sink: opts.notices,
    site: opts.site ?? LIST_VAULT_PAGES_SITE,
    judging,
  });
  // The walk follows no link.
  const inWithheldSkill = insideWithheldSkill(vaultDir, false);
  const readable = walked.filter(
    (w) =>
      isRemotelyReadable(
        w.unreadable ? UNMEASURABLE_PAGE_VISIBILITY : remoteDenyVisibilityTokens(w.page.metadata),
        opts.reach,
      ) &&
      (opts.reach === TRANSPORT_REACH.local ||
        (!inWithheldSkill(w.page.path) && rewrittenSkillOpen(vaultDir, w.page.metadata))),
  );
  const pages = withQuotesReadable(vaultDir, walked, readable, opts.reach)
    .filter(
      (w) =>
        opts.reach === TRANSPORT_REACH.local ||
        !isGeneratedListRel(vaultRelative(w.page.path, vaultDir)),
    )
    .filter((w) => !judging || !inCoreFolder(relative(vaultDir, w.page.path)))
    .map((w) => w.page);
  pages.sort((a, b) => COLLATOR.compare(a.title.toLowerCase(), b.title.toLowerCase()));
  return pages;
}

/** The pages of `kept` whose quoted notes are kept too ({@link quotesReadable}), over one walk. */
function withQuotesReadable(
  vaultDir: string,
  walked: ReadonlyArray<WalkedPage>,
  kept: ReadonlyArray<WalkedPage>,
  reach: TransportReach,
): ReadonlyArray<WalkedPage> {
  const quotes = (w: WalkedPage): boolean => quotedNotes(w.page.metadata).length > 0;
  const repeats = (w: WalkedPage): boolean => quotes(w) || restatedNote(w.page.metadata) !== null;
  if (isRemotelyReadable([REMOTE_DENY_VISIBILITY_TOKEN], reach) || !kept.some(repeats)) return kept;
  const relOf = (w: WalkedPage): string => vaultRelative(w.page.path, vaultDir);
  const keptByRel = new Map(kept.map((w) => [relOf(w), w]));
  const rels = new Set(walked.map(relOf));
  const ids = declaredNoteIds(walked.map((w) => ({ rel: relOf(w), meta: w.page.metadata })));
  const shown = (w: WalkedPage, asked: ReadonlySet<string>): boolean =>
    quotesReadable(
      vaultDir,
      w.page.metadata,
      (rel) => {
        const note = keptByRel.get(rel);
        if (note === undefined || quotes(note) || asked.has(rel)) return false;
        return shown(note, new Set([...asked, rel]));
      },
      (id) => ids.get(id) ?? [],
      (rel) => rels.has(rel),
    );
  return kept.filter((w) => shown(w, new Set()));
}

/** Where {@link walk} reports what it discarded, and under which name. */
interface WalkNoticeSink {
  readonly sink: DegradationNotice[] | undefined;
  readonly site: string;
  /** See {@link VaultWalkOptions.judging}. */
  readonly judging: boolean;
}

/**
 * Cheap basename-only walker over a vault directory. Returns the set
 * of `.md` basenames (without extension) — no frontmatter parsing.
 *
 * Used where callers only need existence-by-basename (Obsidian
 * wikilink resolution semantics) and the YAML parse cost of
 * {@link listVaultPages} is unwarranted.
 *
 * Honours `opts.notices` exactly as {@link listVaultPages} does. The
 * option has always been on this signature — it is the same options type
 * — and until now it was accepted and dropped, so a caller that asked
 * where the walk went blind was answered with silence.
 */
export function listVaultBasenames(vaultDir: string, opts: VaultWalkOptions = {}): Set<string> {
  return new Set(
    listVaultNotePaths(vaultDir, {
      ...opts,
      site: opts.site ?? LIST_VAULT_BASENAMES_SITE,
    }).map(pathStem),
  );
}

/**
 * The same walk as {@link listVaultBasenames}, reported as vault-relative
 * POSIX paths instead of basenames — no frontmatter parsing here either.
 *
 * Two callers need the two shapes for one reason: a basename is what a
 * wikilink resolves against, and a PATH is what the ownership and
 * visibility rules take. A caller that must ask "may this caller see it"
 * before publishing the basename needs both, and deriving the path back
 * from a basename is exactly the guess this project refuses.
 */
export function listVaultNotePaths(vaultDir: string, opts: VaultWalkOptions = {}): Array<string> {
  const skipDirs = new Set(opts.skipDirs ?? DEFAULT_SKIP_DIRS);
  const skipFiles = new Set((opts.skipFiles ?? DEFAULT_SKIP_FILES).map((f) => f.toLowerCase()));
  const out: string[] = [];
  walkBasenames(vaultDir, vaultDir, skipDirs, skipFiles, out, {
    sink: opts.notices,
    site: opts.site ?? LIST_VAULT_NOTE_PATHS_SITE,
    judging: opts.judging === true,
  });
  return out;
}

/**
 * The notes of a vault by name and by alias, whatever the case, as a person who
 * writes `[[name]]` means them. The writers that judge what a page cites and the
 * readers that judge what a page names share it, so neither knows a spelling the
 * other does not. A name that several notes have gives all of them. A file owns
 * its name: an alias is asked only where no note has it.
 *
 * The vault is walked when a name is first asked for, and the heads of its notes
 * are read when a name is first asked for that no file has. One value serves one
 * operation.
 */
export function vaultNoteNames(vault: string): NoteNames {
  const key = (name: string): string => name.trim().normalize("NFC").toLowerCase();
  let listed: ReadonlyArray<string> | undefined;
  let byStem: Map<string, string[]> | undefined;
  let byAlias: Map<string, string[]> | undefined;
  const pathKey = new Map<string, string>();
  const paths = (): ReadonlyArray<string> =>
    (listed ??= listVaultNotePaths(vault, { skipFiles: [], judging: true }));
  const stems = (): Map<string, string[]> => {
    if (byStem !== undefined) return byStem;
    byStem = new Map();
    for (const rel of paths()) {
      pathKey.set(rel, `/${key(rel)}`);
      heldUnder(byStem, key(pathStem(rel)), rel);
    }
    return byStem;
  };
  const aliases = (): Map<string, string[]> => {
    if (byAlias !== undefined) return byAlias;
    byAlias = new Map();
    for (const rel of paths()) {
      for (const alias of new Set(noteAliases(join(vault, rel)).map(key))) {
        heldUnder(byAlias, alias, rel);
      }
    }
    return byAlias;
  };
  const byName = (name: string): ReadonlyArray<string> => {
    if (key(name) === "") return [];
    const held = stems().get(key(name.slice(name.lastIndexOf("/") + 1))) ?? [];
    if (held.length === 0 || !name.includes("/")) return held;
    const asked = `/${key(name)}.md`;
    return held.filter((rel) => pathKey.get(rel)!.endsWith(asked));
  };
  return {
    paths,
    filed: byName,
    named: (name) => {
      if (key(name) === "") return [];
      const held = byName(name);
      return held.length > 0 ? held : (aliases().get(key(name)) ?? []);
    },
  };
}

/**
 * Where `file` is in `vault`, relative to it, or `null` outside it. The links
 * on the way are followed as far as they are there, on both sides: a vault
 * reached through a link holds what it holds by its own path, and a linked
 * page is the page it leads to. A link that leads out of the vault keeps its
 * place in it. A path on the share of another machine is not looked at.
 */
export function pathInVault(vault: string, file: string): string | null {
  const path = resolve(vault, file);
  if (machineOf(path) !== machineOf(resolve(vault))) return null;
  const [real, root] = [linksFollowed(path), linksFollowed(vault)];
  if (pathIsInside(real, root)) return vaultRelative(real, root);
  return pathIsInside(path, vault) ? vaultRelative(path, vault) : null;
}

function linksFollowed(path: string): string {
  for (let at = path; ; at = dirname(at)) {
    try {
      return join(realpathSync.native(at), relative(at, path));
    } catch {
      if (dirname(at) === at) return path;
    }
  }
}

/** The end of the name of a page in a text. */
const PAGE_NAME_END = /\.md(?![\p{L}\p{N}\p{M}])/giu;
/** Where a path may begin in a line: not inside a word and not after a separator. */
const PATH_BEGIN = /(?<=^|[^\p{L}\p{N}\p{M}/\\.%-])(?=\S)/gu;
/** No path is longer; what stands farther before the end of a name is not read. */
const PATH_MAX_CHARS = 1024;

/**
 * A path with no blank in it, whose page may be named without its ending:
 * with the marks a name may hold, and up to the first of them, which may as
 * well belong to the sentence.
 */
const PLAIN_PATHS = [/[^\s()[\]<>"`|*=:;,]+/gu, /[\p{L}\p{N}\p{M}/\\._%-]+/gu];
/** What stands around a path and is no part of it. */
const AROUND_PATH = /^['_]+|(?<![._/'!?-])[._/'!?-]+$/g;
/** A blank or a mark a shell or Markdown text writes a backslash before. */
const ESCAPED_MARK = /\\(?=[\s()[\]'"&*_])/g;

/**
 * Everything in `text` that may be meant as the path of a page: a text says
 * nowhere where a path with blanks begins, so each beginning in the line is
 * given, and a backslash is read as a separator and as an escape. A path
 * without its ending is known when no blank stands in it. Which of them is a
 * page only a look at its place can tell.
 */
function pagePathsIn(text: string): ReadonlyArray<string> {
  const paths = new Set<string>();
  for (const { index } of text.matchAll(PAGE_NAME_END)) {
    const from = Math.max(text.lastIndexOf("\n", index) + 1, index - PATH_MAX_CHARS);
    for (const line of readings(text.slice(from, index + ".md".length))) {
      for (const begin of line.matchAll(PATH_BEGIN)) {
        const path = line.slice(begin.index);
        paths.add(path);
        if (path.includes("%")) paths.add(percentDecoded(path));
      }
    }
  }
  for (const [plain] of PLAIN_PATHS.flatMap((shape) => [...text.matchAll(shape)])) {
    if (plain.length > PATH_MAX_CHARS) continue;
    for (const line of readings(percentDecoded(plain))) {
      const path = line.replace(AROUND_PATH, "");
      if (path.includes("/") && !/\.md$/i.test(path)) paths.add(`${path}.md`);
    }
  }
  return [...paths];
}

function readings(text: string): ReadonlySet<string> {
  return new Set([text, text.replace(ESCAPED_MARK, "")].map((line) => line.replaceAll("\\", "/")));
}

/**
 * The paths in `text` below the root of the brain, from there on and each to
 * the end of the first page it names. A page of the store is no file of the
 * vault, so only its path can be judged.
 */
export function brainPathsIn(text: string): ReadonlyArray<string> {
  const paths = pagePathsIn(text).flatMap((path) => {
    const place = posix.normalize(path);
    // A path from the vault begins with the root. In one from above it the last
    // counts, for the vault may lie in a folder of the same name.
    const root = `${BRAIN_ROOT_REL}/`;
    const fromVault = place.startsWith(root) && !place.startsWith(root + root);
    const at = fromVault ? 0 : `/${place}`.lastIndexOf(`/${root}`);
    if (at === -1) return [];
    const below = place.slice(at);
    return [below.slice(0, below.search(PAGE_NAME_END) + ".md".length)];
  });
  return [...new Set(paths)];
}

function percentDecoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * The targets of the links in `text`, those in code too: what a text says in
 * code it still says. The bar of a link in a table row carries a backslash.
 */
export function linkTargetsIn(text: string): ReadonlyArray<string> {
  return extractWikilinks(text.replace(/`|~{3,}/g, " ").replaceAll("\\|", "|")).map((target) =>
    target.replaceAll("\\", "/").replace(/^(?:\.{0,2}\/)+/, ""),
  );
}

/** The machine of a path on a share, which a look at the path would ask over the network. */
function machineOf(path: string): string | undefined {
  return /^[\\/]{2}([^\\/]+)/.exec(path)?.[1]?.toLowerCase();
}

/** The pages of `vault`, relative to it, that `text` names by a path. */
export function vaultPagesNamedIn(vault: string, text: string): ReadonlyArray<string> {
  const pages = new Set<string>();
  // A path may also begin above the vault: at the home folder, or beside it.
  const folder = `/${basename(vault)}/`;
  const machine = machineOf(resolve(vault));
  for (const path of pagePathsIn(text)) {
    const below = `/${path}`.split(folder).at(-1)!;
    for (const file of new Set([path, below])) {
      const at = resolve(vault, file);
      if (machineOf(at) !== machine || !existsSync(at)) continue;
      const page = pathInVault(vault, file);
      if (page !== null) pages.add(page);
    }
  }
  return [...pages];
}

function heldUnder(index: Map<string, string[]>, name: string, rel: string): void {
  const held = index.get(name);
  if (held === undefined) index.set(name, [rel]);
  else held.push(rel);
}

/** The aliases the head of a note declares, one or a list; none when it cannot be read. */
function noteAliases(path: string): ReadonlyArray<string> {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  const head = text.slice(0, matchFrontmatterBlock(text)?.length ?? 0);
  if (!head.includes("aliases")) return [];
  const declared: unknown = parseFrontmatterText(head)[0]["aliases"];
  return (Array.isArray(declared) ? declared : [declared]).filter(
    (alias): alias is string => typeof alias === "string",
  );
}

/**
 * Every file of the vault, notes included, by its vault-relative path with `/`
 * separators, for a judge of what a text names (see {@link VaultWalkOptions.judging}).
 */
export function listVaultFilePaths(vaultDir: string): Array<string> {
  const out: string[] = [];
  walkBasenames(vaultDir, vaultDir, new Set(DEFAULT_SKIP_DIRS), new Set(), out, {
    sink: undefined,
    site: LIST_VAULT_NOTE_PATHS_SITE,
    judging: true,
    anyFile: true,
  });
  return out;
}

const LIST_VAULT_BASENAMES_SITE = "vault.listVaultBasenames";
const LIST_VAULT_NOTE_PATHS_SITE = "vault.listVaultNotePaths";

function walkBasenames(
  root: string,
  dir: string,
  skipDirs: Set<string>,
  skipFiles: Set<string>,
  out: string[],
  notices: WalkNoticeSink & { readonly anyFile?: boolean },
): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    // Same branch, and the same fail-soft return, as {@link walk}: an
    // unreadable directory removes a whole subtree from the basename
    // universe, and a caller resolving links against that universe
    // cannot tell the missing pages from pages that never existed.
    if (notices.sink !== undefined) {
      emitDegradationNotice(notices.sink, {
        code: DEGRADATION_CODE.vaultWalkEntrySkipped,
        site: notices.site,
        path: dir,
        detail: `directory listing failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entersFolder(entry.name, skipDirs, notices.judging)) continue;
      walkBasenames(root, full, skipDirs, skipFiles, out, notices);
      continue;
    }
    if (!entry.isFile()) continue;
    if (notices.anyFile !== true && !entry.name.toLowerCase().endsWith(".md")) continue;
    if (skipFiles.has(entry.name.toLowerCase())) continue;
    // A folder of these names was passed over above; a file may carry one too
    // (the `.git` file of a linked checkout).
    if (skipDirs.has(entry.name)) continue;
    out.push(relative(root, full).split(/[\\/]/).join("/"));
  }
}

/**
 * A walked page plus the one fact the parsed map cannot carry: whether
 * its file could be READ at all.
 *
 * {@link VaultPage.metadata} resolves an unreadable file to `{}`, which is
 * byte-indistinguishable from a page that declares nothing - so root B
 * would read an unreadable page as untagged and admit it, while roots A
 * and C substitute the reserved token for exactly that state and deny it.
 * Two spellings of one rule, disagreeing in the fail direction. Internal
 * to this module: the flag exists to decide the walk's own filter, and
 * `VaultPage` stays the shape every caller already consumes.
 */
interface WalkedPage {
  readonly page: VaultPage;
  readonly unreadable: boolean;
}

function walk(
  root: string,
  dir: string,
  skipDirs: Set<string>,
  skipFiles: Set<string>,
  out: WalkedPage[],
  notices: WalkNoticeSink,
): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    // Unit F: an unreadable directory used to make an entire subtree
    // vanish from the listing with no trace. The walk still returns
    // (fail-soft, as before); the branch is now named.
    if (notices.sink !== undefined) {
      emitDegradationNotice(notices.sink, {
        code: DEGRADATION_CODE.vaultWalkEntrySkipped,
        site: notices.site,
        path: dir,
        detail: `directory listing failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entersFolder(entry.name, skipDirs, notices.judging)) continue;
      walk(root, full, skipDirs, skipFiles, out, notices);
      continue;
    }
    if (!entry.isFile()) continue;
    if (!entry.name.toLowerCase().endsWith(".md")) continue;
    if (skipFiles.has(entry.name.toLowerCase())) continue;
    if (skipDirs.has(entry.name)) continue;
    // The former `catch { continue }` here was unreachable: the parser
    // is a line scanner over a string it read inside its own try, so it
    // cannot throw. What it CAN do is drop a line or fail the read, and
    // both now reach the sink instead of vanishing. The page is still
    // listed either way - identical control flow.
    const [meta, , pageNotices] = parseFrontmatterWithNotices(full, { site: notices.site });
    if (notices.sink !== undefined) notices.sink.push(...pageNotices);
    const titleVal = meta["title"];
    const title = typeof titleVal === "string" && titleVal ? titleVal : stem(entry.name);
    out.push({
      page: { title, path: full, metadata: meta },
      // The same verdict `readCachedFrontmatterEntry` carries for roots A
      // and C, read off the notices this walk already produced.
      unreadable: pageNotices.some((n) => n.code === DEGRADATION_CODE.frontmatterUnreadable),
    });
  }
}

function stripQuotes(s: string): string {
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    // Symmetric inverse of `formatYamlScalar`: the formatter escapes
    // \ " \n \r \t inside double-quoted scalars, so the parser must
    // unescape the same set. Without this inverse every
    // parse -> format cycle doubled the backslashes (escape
    // amplification - the source of the \\\\\\" chains observed in
    // live preference frontmatter).
    return unescapeDoubleQuoted(s.slice(1, -1));
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    // The formatter never emits single quotes; treat them as plain
    // delimiters (hand-written YAML) without escape processing.
    return s.slice(1, -1);
  }
  return s;
}

const DOUBLE_QUOTED_ESCAPES: Readonly<Record<string, string>> = Object.freeze({
  "\\": "\\",
  '"': '"',
  n: "\n",
  r: "\r",
  t: "\t",
});

function unescapeDoubleQuoted(inner: string): string {
  // Single pass so `\\n` decodes to `\n` (backslash + n), not a
  // newline - sequential .replace calls would re-scan their own
  // output and corrupt exactly the chains we are trying to preserve.
  // The same pass decodes `\uXXXX` to its code unit, the escape the
  // vault board writes for `::`, U+0085, U+2028, U+2029 and control
  // characters, so `\\u003a` still reads as a backslash and `u003a`.
  // A `\u` without four hex digits stays as written.
  return inner.replace(/\\(?:([\\"nrt])|u([0-9A-Fa-f]{4}))/g, (all, ch?: string, hex?: string) =>
    hex !== undefined
      ? String.fromCharCode(Number.parseInt(hex, 16))
      : (DOUBLE_QUOTED_ESCAPES[ch ?? ""] ?? all),
  );
}

/**
 * Split the body of an inline YAML array on commas, but only on commas that
 * appear outside quoted runs. Without this, `[plain, "needs, comma"]` would
 * be split into three tokens (`plain`, `"needs`, `comma"`) — breaking the
 * round-trip with `formatYamlValue`, which already quotes any element that
 * contains a comma.
 */
function splitInlineArray(inner: string): string[] {
  return inlineItems(inner).map(stripQuotes);
}

/** The items of {@link splitInlineArray} as they are written. */
function inlineItems(inner: string): string[] {
  const out: string[] = [];
  let current = "";
  let inQuote = false;
  let quoteChar: '"' | "'" | "" = "";

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (inQuote) {
      current += ch;
      if (ch === quoteChar && inner[i - 1] !== "\\") {
        inQuote = false;
        quoteChar = "";
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = true;
      quoteChar = ch;
      current += ch;
      continue;
    }
    if (ch === ",") {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  // Trailing element (no trailing comma case).
  if (current.trim() !== "") {
    out.push(current.trim());
  }
  return out;
}

/** A character a reader of YAML would refuse, or read otherwise, even inside quotes. */
const UNSAFE_IN_QUOTES_RE = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\uFEFF]/gu;

/** With `asNote` a text is quoted where a reader of YAML would take it for another type. */
function formatYamlScalar(value: FrontmatterValue, asNote = false): string {
  const text = typeof value === "string" ? value : String(value);
  if (asNote && typeof value !== "string") return text;
  const plain = !asNote || !(OTHER_TYPE_RE.test(text) || RISKY_TEXT_RE.test(text));
  if (plain && text && PLAIN_SCALAR_RE.test(text) && !text.includes(": ") && !text.includes(" #")) {
    return text;
  }
  const escaped = text
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");
  const safe = asNote
    ? escaped.replace(
        UNSAFE_IN_QUOTES_RE,
        (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
      )
    : escaped;
  return `"${safe}"`;
}

function formatYamlValue(value: FrontmatterValue, asNote = false): string {
  if (Array.isArray(value)) {
    return "[" + value.map((item) => formatYamlScalar(item, asNote)).join(", ") + "]";
  }
  return formatYamlScalar(value, asNote);
}

/** Re-exported for callers that want the same exclusion lists in JS plugins. */
export const EXCLUDED_DIRS: ReadonlyArray<string> = Object.freeze([
  ...new Set([...DEFAULT_SKIP_DIRS, ...CORE_FOLDERS]),
]);
export const EXCLUDED_FILES = DEFAULT_SKIP_FILES;

export { isDir } from "./fs-utils.ts";

/**
 * The link-candidate manifest carried by note-producing envelopes
 * (nothing-writes-silently, unit E).
 *
 * Three of the six needs-llm-step lanes ask the calling agent for a note
 * that CITES the vault - the rollup ladder ("cite the items you fold
 * in"), the diarization profile, the design note. All three hand over a
 * prompt and no way to know which wikilink targets exist, so every link
 * the agent writes is a guess, and a guess that misses lands a dangling
 * link in a note nobody will re-read.
 *
 * This module is the answer they share: a bounded list of the basenames a
 * `[[wikilink]]` can actually resolve to, built from
 * {@link listVaultNotePaths} - the cheap readdir-only walker with
 * Obsidian's own resolution semantics. NOTHING here opens the search
 * index or contacts an embedding provider: which notes exist is an
 * existence question, and existence is answerable from directory entries
 * alone. `tests/core/brain/notes/link-candidates.test.ts` walks this
 * module's whole import closure to keep that true. (The visibility
 * predicate a lane hands in does read page frontmatter - see below - but
 * it is the LANE's dependency, which is the point of asking for it.)
 *
 * ## The manifest is not the field it carries
 *
 * A bare array of names would be the misleading shape this wave removes:
 * a forty-name list from a five-hundred-note vault reads exactly like a
 * complete one. So the manifest reports the TOTAL it measured beside the
 * subset it can carry, says whether it truncated, and names how the
 * subset was chosen. {@link linkCandidateSchemaHint} turns those numbers
 * into the one constraint line the envelope's `schema_hints` carries -
 * the DATA stays in `link_candidates`, because `schema_hints` is the
 * constraint channel and smuggling a payload into it makes both
 * unreadable.
 *
 * ## A candidate list is a disclosure, so it is filtered
 *
 * The basenames of `Brain/preferences/`, `Brain/retired/`, the inbox and
 * the entity registry are exactly the ids the ownership rule governs, so
 * an unfiltered manifest hands one agent the id of another agent's
 * private memory - the leak `a-label-is-not-a-boundary` closed on
 * fourteen report surfaces. This module therefore ASKS rather than
 * deciding: {@link LinkCandidateOptions.visible} is required and has no
 * default, and each lane binds it to the vault's one ownership rule
 * through `ownerScopeView`. Keeping the rule out of here is deliberate -
 * that adapter reaches the search layer, and a manifest that imported it
 * would no longer be the leaf the zero-embed proof rests on.
 *
 * A withheld basename is dropped BEFORE `total` is counted, following the
 * IDENTICAL TO ABSENT convention every owner-filtered surface obeys: a
 * total that included hidden pages would tell the caller how many
 * memories it may not see, which is the existence leak by arithmetic.
 *
 * ## Why the ranking is token overlap and not similarity
 *
 * The vault's own deterministic matcher (`tokenise`/`jaccard`, the same
 * pair `findSimilarDecisions` ranks with) is reused rather than
 * re-invented, so a lane that ranks candidates reaches them the same way
 * every other surface reaches related records - and no model is consulted
 * to decide relevance. The one adjustment is that basenames are SLUGS:
 * the shared tokeniser deliberately keeps hyphens (Brain principles are
 * prose, and `fail-closed` is one word there), which would make
 * `ada-lovelace` share no token with the query `Ada Lovelace`. Both sides
 * are split on the slug separators here, and only here.
 */

/**
 * How many candidates an envelope may carry.
 *
 * Bounded by the MCP tool-result preview budget rather than by taste:
 * `brain_diarize` and its siblings return their envelope through a
 * 2000-character budget, above which the whole result is parked in the
 * artifact store and the caller gets a preview instead. Forty basenames
 * is a kilobyte at most, so adding candidates never pushes a lane's own
 * answer out of the response - and a vault larger than that is reported
 * as truncated rather than trimmed in silence.
 */
export const LINK_CANDIDATE_LIMIT = 40;

/** How the carried subset was chosen. */
export type LinkCandidateSelection =
  /** The vault fits inside the bound; the list is every name there is. */
  | "all"
  /** Over the bound with a query: the subset is the highest token overlap. */
  | "relevance"
  /** Over the bound with no query: the subset is the first N by name. */
  | "alphabetical";

/** Wikilink targets an envelope offers the calling agent, and their bound. */
export interface LinkCandidateManifest {
  /** Note basenames a `[[wikilink]]` resolves to, in selection order. */
  readonly candidates: ReadonlyArray<string>;
  /**
   * DISTINCT visible basenames the walk found, before the bound - not a
   * note count: two notes in different folders share one basename, and
   * one a caller may not see is not in it at all.
   */
  readonly total: number;
  /** True when {@link candidates} is a subset of what {@link total} counts. */
  readonly truncated: boolean;
  readonly selection: LinkCandidateSelection;
}

export interface LinkCandidateOptions {
  /**
   * May the caller see the note at this VAULT-RELATIVE PATH? Required,
   * with no default: a manifest built without asking would offer another
   * owner's private artifact as a citation target. Lanes bind it to
   * `ownerScopeView(vault, scope).visible`, which is a no-op comparison
   * on every vault that has not enabled owner-scope delivery.
   *
   * The path, not the basename: the ownership rule reads a page's own
   * frontmatter, and a bare basename is only resolvable for the handful
   * of `Brain/` trees whose files are id-addressable. An owner-tagged
   * note under `notes/` would pass a basename check that found no
   * artifact of that id and fail open, which is the leak by a longer
   * route.
   */
  readonly visible: (relPath: string) => boolean;
  /**
   * What the note is about. Used ONLY to rank an over-bound vault; it
   * never filters, so a query that matches nothing still yields the
   * bound's worth of candidates.
   */
  readonly query?: string;
  /** Override for {@link LINK_CANDIDATE_LIMIT}; must be a positive integer. */
  readonly limit?: number;
}

/** A candidate manifest was asked for with a bound that cannot hold one. */
export class LinkCandidateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LinkCandidateError";
  }
}

/**
 * Build one manifest for `vault`. Read-only and deterministic: the same
 * vault and the same query give the same list, in the same order.
 */
export function buildLinkCandidateManifest(
  vault: string,
  opts: LinkCandidateOptions,
): LinkCandidateManifest {
  const limit = opts.limit ?? LINK_CANDIDATE_LIMIT;
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new LinkCandidateError(
      `link candidates: limit must be a positive integer, got ${String(limit)}`,
    );
  }

  // Basename, from the path the visibility question was asked about. Two
  // notes in different folders can share one - and a wikilink cannot tell
  // them apart either, so the manifest offers the name once.
  const all = [
    ...new Set(
      listVaultNotePaths(vault)
        .filter((rel) => opts.visible(rel))
        .map(pathStem),
    ),
  ].toSorted((a, b) => a.localeCompare(b));
  const total = all.length;
  if (total <= limit) return freezeManifest(all, total, false, "all");

  const query = opts.query?.trim() ?? "";
  if (query.length === 0) return freezeManifest(all.slice(0, limit), total, true, "alphabetical");

  const queryTokens = slugTokens(query);
  const ranked = all
    .map((name) => ({ name, score: jaccard(queryTokens, slugTokens(name)) }))
    // Name is the tie-break, so two candidates with the same score never
    // depend on the order the directory walk happened to return them in.
    .toSorted((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map((entry) => entry.name);
  return freezeManifest(ranked, total, true, "relevance");
}

/**
 * The one `schema_hints` line a lane adds for its manifest: a CONSTRAINT
 * on the artifact, stating what the list in `link_candidates` is and -
 * when it is a subset - that a target outside it may still exist. A hint
 * claiming the list is exhaustive over a truncated manifest would be the
 * confident-sounding falsehood this wave exists to remove.
 */
export function linkCandidateSchemaHint(manifest: LinkCandidateManifest): string {
  if (manifest.total === 0) {
    return "wikilinks: no note in this vault is available to cite, so link_candidates is empty and any wikilink you write will dangle";
  }
  if (manifest.truncated) {
    return (
      `wikilinks: link_candidates carries ${manifest.candidates.length} of the ${manifest.total} ` +
      "note names this vault offers; a target it does not name may still exist, so cite one only " +
      "when the note itself is in your grounding"
    );
  }
  return (
    `wikilinks: link_candidates carries all ${manifest.total} note names this vault offers; ` +
    "a name it does not carry is not one you can cite and the link will dangle"
  );
}

/**
 * Tokens of a slug. Hyphens and underscores are separators here even
 * though the shared tokeniser keeps them - see the module docblock.
 */
function slugTokens(text: string): ReadonlySet<string> {
  return tokenise(text.replace(/[-_]+/g, " "));
}

function freezeManifest(
  candidates: ReadonlyArray<string>,
  total: number,
  truncated: boolean,
  selection: LinkCandidateSelection,
): LinkCandidateManifest {
  return Object.freeze({
    candidates: Object.freeze([...candidates]),
    total,
    truncated,
    selection,
  });
}
