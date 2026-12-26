/**
 * O2B's two entries in the JSON config file of a host (Cursor, opencode,
 * kiro, Gemini CLI, Copilot CLI fallback): what they say, whether they were
 * changed by hand, and their safe merge into the file and out of it.
 *
 * Invariants:
 *   - User-authored keys (other than the two O2B names) are preserved
 *     byte-for-byte at the JSON-value level. Stringification uses the
 *     same indentation detected from the original.
 *   - An O2B entry that is there keeps its place and the keys the host
 *     keeps in it; a new one lands at the end of the chosen top-level
 *     object (`mcpServers` by default).
 *   - A text whose entries already say what they should is returned as it
 *     is, whatever its layout.
 *   - Empty / whitespace-only input yields a minimal valid document.
 *   - Malformed JSON, and a top-level key that holds something other than
 *     an object, throw `JsonMergeError`.
 */

import { hostFileExists, readHostFile } from "../fs-atomic.ts";
import { O2B_KEY_FULL, O2B_KEY_WRITER } from "../paths/index.ts";
import type { WrittenPart } from "./manifest.ts";
import { ownEntries, plainEntry, serversOf, sortedJson, type PlainEntry } from "./payload-host.ts";
import type { McpPayload, McpServerEntry } from "./types.ts";

export class JsonMergeError extends Error {
  constructor(
    message: string,
    public override readonly cause?: unknown,
  ) {
    super(message);
    this.name = "JsonMergeError";
  }
}

export { O2B_KEY_FULL, O2B_KEY_WRITER };
const OUR_KEYS = [O2B_KEY_FULL, O2B_KEY_WRITER] as const;
const DEFAULT_TOP_KEY = "mcpServers";
/** The name the hash of our entries is kept under. */
export const ENTRIES = "entries";

/** How one host writes an entry, and what it keeps in one itself. */
export interface EntryForm {
  /**
   * Maps the canonical `McpServerEntry` to the runtime's on-disk entry
   * shape. Default emits `{command, args, env?}` (Cursor, kiro,
   * Gemini CLI). opencode injects `{type, command: [bin, ...args],
   * environment?}` here.
   */
  readonly serializeEntry?: (entry: McpServerEntry) => Record<string, unknown>;
  /** The way back: `command`, `args` and `env` of an entry on disk, and every other key as it is. */
  readonly readEntry?: (entry: Record<string, unknown>) => Record<string, unknown>;
  /**
   * The keys the host documents and its user may set in an entry. A write
   * keeps them, and no comparison looks at them. A `type` counts only while
   * it names a local server ({@link LOCAL_TYPES}).
   */
  readonly hostKeys?: ReadonlyArray<string>;
  /** Host keys written into an entry that was not there before. */
  readonly newEntryKeys?: Readonly<Record<string, unknown>>;
}

export interface MergeOpts extends EntryForm {
  /** Top-level object key under which MCP servers live. Default `mcpServers`. */
  readonly topLevelKey?: string;
}

type Block = Readonly<Record<string, unknown>>;

/** What hosts call a server they start themselves; another `type` goes with an address. */
const LOCAL_TYPES: ReadonlyArray<unknown> = ["stdio", "local"];

/** The host keys of `form` as they count in `entry`. */
const hostKeysIn = (entry: unknown, { hostKeys = [] }: EntryForm): ReadonlyArray<string> =>
  isObject(entry) && !LOCAL_TYPES.includes(entry["type"])
    ? hostKeys.filter((key) => key !== "type")
    : hostKeys;

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** The servers in `text` under the top-level key, null when the file has none yet. */
export function serversIn(text: string, opts: MergeOpts = {}): Block | null {
  return blockOf(parseRoot(text), opts.topLevelKey ?? DEFAULT_TOP_KEY);
}

function blockOf(root: Record<string, unknown>, topKey: string): Block | null {
  const block = root[topKey];
  if (block === undefined) return null;
  if (isObject(block)) return block;
  throw new JsonMergeError(`${topKey} is not a JSON object`);
}

/** Our entries in `block`, by name, each as {@link plainEntry} compares it. */
export function plainEntries(
  block: Block | null,
  form: EntryForm = {},
): Readonly<Record<string, PlainEntry>> {
  const read = (value: unknown) =>
    isObject(value) && form.readEntry !== undefined ? form.readEntry(value) : value;
  return Object.fromEntries(
    OUR_KEYS.filter((key) => block !== null && Object.hasOwn(block, key)).map((key) => [
      key,
      plainEntry(read(block![key]), hostKeysIn(block![key], form)),
    ]),
  );
}

/** The entries of `payload` as `form` writes them. */
export function writtenEntries(payload: McpPayload, form: EntryForm): Record<string, Block> {
  const serialize = form.serializeEntry ?? serializeEntry;
  return Object.fromEntries(serversOf(payload).map(([name, entry]) => [name, serialize(entry)]));
}

const textOf = (entries: Readonly<Record<string, PlainEntry>>): string =>
  Object.keys(entries).length === 0 ? "" : sortedJson(entries);

/**
 * Our entries in `block` for the rule of a hand edit (`editedByHand` in
 * `manifest.ts`), their hash kept under `name`. Unrecorded they count as
 * ours when they are the entries of a seat ({@link ownEntries}).
 */
export function entriesPart(
  name: string,
  block: Block | null,
  payload: McpPayload,
  form: EntryForm = {},
): WrittenPart {
  const present = plainEntries(block, form);
  return {
    name,
    present: textOf(present),
    next: textOf(plainEntries(writtenEntries(payload, form), form)),
    ours: () => ownEntries(present),
  };
}

/** The entry to write over `before`: ours, and what the host keeps in it. */
export function entryOver(before: unknown, entry: Block, form: EntryForm = {}): Block {
  if (!isObject(before)) return { ...entry, ...form.newEntryKeys };
  const hostKeys = hostKeysIn(before, form);
  const kept = Object.entries(before).filter(([key]) => hostKeys.includes(key));
  return { ...entry, ...Object.fromEntries(kept) };
}

export function mergeMcpServers(
  current: string,
  payload: McpPayload,
  opts: MergeOpts = {},
): string {
  const topKey = opts.topLevelKey ?? DEFAULT_TOP_KEY;
  const root = parseRoot(current);
  const block = blockOf(root, topKey);
  const { present, next } = entriesPart("", block, payload, opts);
  if (present === next) return current;
  const merged = { ...block };
  const entries = writtenEntries(payload, opts);
  for (const [key, entry] of Object.entries(entries)) {
    merged[key] = entryOver(merged[key], entry, opts);
  }
  for (const key of OUR_KEYS) if (!Object.hasOwn(entries, key)) delete merged[key];
  return serialized({ ...root, [topKey]: merged }, current);
}

export function removeMcpServers(current: string, opts: MergeOpts = {}): string {
  const topKey = opts.topLevelKey ?? DEFAULT_TOP_KEY;
  const root = parseRoot(current);
  const block = root[topKey];
  // A value that is no object holds nothing of ours, and stays.
  if (!isObject(block) || !OUR_KEYS.some((key) => Object.hasOwn(block, key))) return current;
  const left = { ...block };
  for (const key of OUR_KEYS) delete left[key];
  return serialized({ ...root, [topKey]: left }, current);
}

function serialized(root: Record<string, unknown>, before: string): string {
  return JSON.stringify(root, null, detectIndent(before) ?? 2) + "\n";
}

/** The object a config file holds; an empty one for an empty file. */
export function parseRoot(text: string): Record<string, unknown> {
  // Strip a leading UTF-8 BOM if the editor saved one. `JSON.parse` does
  // not accept BOM at the head of input — silently dropping it lets the
  // adapter survive files saved by Windows-side editors.
  const stripped = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (stripped.trim().length === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch (e) {
    throw new JsonMergeError("failed to parse JSON: " + (e as Error).message, e);
  }
  if (isObject(parsed)) return parsed;
  const kind = parsed === null ? "null" : Array.isArray(parsed) ? "array" : typeof parsed;
  throw new JsonMergeError(`expected JSON object at root, got ${kind}`);
}

function serializeEntry(e: McpServerEntry): Record<string, unknown> {
  const out: Record<string, unknown> = {
    command: e.command,
    args: [...e.args],
  };
  if (e.env && Object.keys(e.env).length > 0) {
    out["env"] = { ...e.env };
  }
  return out;
}

/**
 * Best-effort indent detection. Looks at the first indented JSON line.
 * Returns the indent itself, or `null` if not detectable.
 */
function detectIndent(text: string): string | null {
  const lines = text.split("\n");
  for (const line of lines) {
    const m = /^([ \t]+)\S/.exec(line);
    if (m) return m[1]!;
  }
  return null;
}

/** `run`, whose refusal of the JSON in the file at `path` names that file. */
export function naming<T>(path: string, run: () => T): T {
  try {
    return run();
  } catch (e) {
    if (e instanceof JsonMergeError) throw new JsonMergeError(`${path}: ${e.message}`, e);
    throw e;
  }
}

/** Whether the file is there; one that cannot be looked at counts, and its read says why. */
export function isThere(path: string): boolean {
  try {
    return hostFileExists(path);
  } catch {
    return true;
  }
}

/** The servers in the file of the host, or why it has none that can be read. */
export function serversOnDisk(
  spec: MergeOpts,
  path: string,
): { readonly servers: Readonly<Record<string, unknown>> } | { readonly problem: string } {
  try {
    return { servers: serversIn(readHostFile(path), spec) ?? {} };
  } catch (e) {
    if (e instanceof JsonMergeError) {
      const why = e.cause === undefined ? e.message : "config file is not valid JSON";
      return { problem: `${path}: ${why}` };
    }
    return { problem: `config file cannot be read: ${(e as Error).message}` };
  }
}
