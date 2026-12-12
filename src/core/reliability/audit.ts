import { closeSync, fsyncSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import {
  endsWithLabel as redactorEndsWithLabel,
  privateRegionSpans,
  REDACTION_PLACEHOLDER,
  redactRawOutput,
  SECRET_KEYS,
} from "../redactor.ts";
import {
  JSONL_LEDGER_EXT,
  resolveAppendShardId,
  shardedFileName,
  type LedgerShardGrammar,
} from "../brain/ledger-shards.ts";
import {
  auditRowRecord,
  DUAL_WRITE_LEDGERS,
  ledgerRowRecord,
} from "../store/dual-write-records.ts";
import { isRecordLabel } from "../store/envelope.ts";
import { logRefsNamePrivatePage } from "../store/reference-privacy.ts";
import { isStoreOnly } from "../store/store-only.ts";
import { isPathInsideResolved } from "../store/store-paths.ts";
import { routeWrite } from "../store/store-write.ts";
import { resolveVault } from "../config.ts";
// The one value this module reads at module-evaluation time is declared in
// the leaf `path-constants.ts` and re-exported by `ledger-shards.ts` (see
// that constant's docblock for the import cycle that motivated the move).
// Reading it through the re-export is what keeps this module safe: a
// re-exported binding resolves to the declaring leaf module, so it is
// initialized even when `ledger-shards.ts` itself is still mid-cycle.

/**
 * The file-name layout of every per-device ISO-week audit directory:
 * `<YYYY-Www>[.<deviceId>].jsonl`, the base being what {@link isoWeekLabel}
 * produces. The writer below and every reader that lists the week files
 * share this one grammar, so the two cannot disagree on what a week shard
 * is, and a `*.sync-conflict-*` copy is never one.
 */
export const AUDIT_WEEK_SHARD_GRAMMAR: LedgerShardGrammar = Object.freeze({
  base: "\\d{4}-W\\d{2}",
  extensions: Object.freeze([JSONL_LEDGER_EXT]),
});

export interface AuditRecord {
  readonly timestamp: string;
  readonly actor: string;
  readonly action: string;
  readonly target: string;
  readonly ok: boolean;
  readonly details?: Record<string, unknown>;
}

/**
 * The directory name of the hook audit trail (`hookAuditDir` in
 * `brain/paths.ts`), whose rows are written from hooks only.
 */
const HOOK_AUDIT_TRAIL = "hook-audit";

/**
 * The name a store-only write reports for its row: the ledger every audit
 * trail shares, never the device path of a store shard (which holds store
 * envelopes, not audit lines, and must not reach a remote caller).
 */
export const AUDIT_STORE_LEDGER_NAME = `store:ledgers/${DUAL_WRITE_LEDGERS.reliabilityAudit}`;

/** Options of {@link appendAuditRecord}. */
export interface AppendAuditRecordOptions {
  /**
   * Hooks and other best-effort trails (design D14 item 1): on a
   * store-only machine a store failure is counted in the device-local
   * store-write status and the call returns instead of throwing. The
   * hook audit trail (`hook-audit`) is always fail-open.
   */
  readonly failOpen?: boolean;
  /**
   * The row attests records of the `shared` partition (a schema apply
   * attests the shared `brain.schema.*` settings records it wrote), so on a
   * store-only machine it goes to `shared`, the partition of what it
   * attests: a machine that holds only `shared` can then check the
   * attestation (task 3.11). The caller has judged the row's privacy once
   * and left out what is private; no per-row privacy judgment runs.
   */
  readonly attestsShared?: boolean;
}

/**
 * Append `record` to the audit trail `auditRoot` names. `vault` is the vault
 * the trail belongs to: the store-only switch and the privacy judge look
 * at it (the configured vault when absent), and the brain store refuses a
 * store root inside it.
 *
 *  - Unswitched machine: one line in the trail's week shard under
 *    `auditRoot`, then the phase 1 dual write. Returns the shard path.
 *  - Store-only machine (design D14 item 1): one `reliability-audit`
 *    ledger row and nothing under the vault. Returns
 *    {@link AUDIT_STORE_LEDGER_NAME} (the empty string when a fail-open
 *    write did not land).
 *  - A trail outside the vault (the device-local hook audit) stays a file
 *    on a store-only machine; that branch is what keeps the hook audit
 *    off the store, and its file append can still throw (hooks catch it).
 */
export function appendAuditRecord(
  auditRoot: string,
  record: AuditRecord,
  vault?: string,
  options: AppendAuditRecordOptions = {},
): string {
  const timestamp = new Date(record.timestamp);
  if (!Number.isFinite(timestamp.getTime())) {
    throw new Error(`invalid audit timestamp: ${record.timestamp}`);
  }
  const line = redactedAuditLine(record);
  // A trail outside the vault is device-local (the store's hook audit,
  // design D14 item 1): a store-only machine keeps writing it as a file,
  // since it is no part of the legacy tree and no other machine reads it.
  // The vault is resolved once (the configured one when none is given)
  // for the trail check and the store-only switch. The privacy judge sees
  // only the vault the caller named: a row written without its vault
  // cannot be judged against one and goes to `private` (fail closed).
  const effectiveVault = vault ?? configuredVaultOrUndefined();
  const context = vault !== undefined ? { vault } : {};
  if (
    !trailInsideVault(auditRoot, effectiveVault) &&
    isStoreOnly(effectiveVault !== undefined ? { vault: effectiveVault } : {})
  ) {
    return appendLegacyAuditLine(auditRoot, timestamp, line);
  }
  // The redacted row, exactly as written, with the trail it belongs to.
  // Every audit trail (hygiene, secret custody, hook audit, watchdog,
  // schema mutations, ...) shares this one store ledger, so the directory
  // name is what maps a row back to its trail. Audit rows go to `private`
  // when this machine holds it, else `shared`; a row whose target or
  // details name a private page goes to `private` only, judged by the rule
  // the Brain log events use.
  const routed = routeWrite({
    legacy: () => appendLegacyAuditLine(auditRoot, timestamp, line),
    store: () => {
      const written = JSON.parse(line) as AuditRecord;
      const row = { audit_dir: basename(auditRoot), record: written };
      const agent = isRecordLabel(written.actor) ? written.actor : undefined;
      if (options.attestsShared === true) {
        return ledgerRowRecord(DUAL_WRITE_LEDGERS.reliabilityAudit, row, "shared", agent);
      }
      return auditRowRecord(
        DUAL_WRITE_LEDGERS.reliabilityAudit,
        row,
        agent,
        auditRowNamesPrivatePage(vault, written),
      );
    },
    context,
    // The hook audit is written from hooks only, which never fail the
    // agent's turn over their own record keeping.
    ...(options.failOpen === true || basename(auditRoot) === HOOK_AUDIT_TRAIL
      ? { failOpen: true }
      : {}),
  });
  if (routed.mode === "legacy") return routed.value;
  return routed.records.length > 0 ? AUDIT_STORE_LEDGER_NAME : "";
}

/** No scan window: an audit row is redacted whole. */
const WHOLE = { maxInput: Number.POSITIVE_INFINITY } as const;

/**
 * The fields of an audit record ({@link AuditRecord}): their names are the
 * row's structure and stay as they are. `timestamp` (checked to be a date)
 * and `ok` (a flag) also keep their place, so a reader can always order and
 * count rows: no reading across strings hides them ({@link keptField}).
 */
const RECORD_FIELDS: ReadonlySet<string> = new Set([
  "timestamp",
  "actor",
  "action",
  "target",
  "ok",
  "details",
]);
const KEPT_FIELDS: ReadonlySet<string> = new Set(["timestamp", "ok"]);

/**
 * Whether a record field keeps its place out of every reading across
 * strings: a kept field ({@link KEPT_FIELDS}) holding a scalar. Its text
 * still goes through the redactor; a kept field holding a list or an
 * object (no record the types allow) is read like any other.
 */
function keptField(top: boolean, key: string, value: unknown): boolean {
  return top && KEPT_FIELDS.has(key) && (value === null || typeof value !== "object");
}

/**
 * The words of a key, split at separators and at camel-case humps
 * (`githubToken`, `APIKey`, `x-api-key`), lower-cased.
 */
function keyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/gu, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/gu, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((word) => word !== "");
}

/** Whether `words` end with `tail`. */
function endsWithWords(words: readonly string[], tail: readonly string[]): boolean {
  return (
    tail.length <= words.length &&
    tail.every((word, k) => words[words.length - tail.length + k] === word)
  );
}

/**
 * Whether a key's words end with a credential word ({@link SECRET_KEYS}),
 * in any case and spelling (`api_key`, `apiKey`, `APIKEY`), with any words
 * in front (`githubToken`, `db.password`) and optionally the secret half
 * of a key pair after it (`secretKey`, `secret_access_key`).
 */
function credentialKeyWords(key: string): boolean {
  const words = keyWords(key);
  for (const tail of [[], ["key"], ["access", "key"]]) {
    if (!endsWithWords(words, tail)) continue;
    const head = words.slice(0, words.length - tail.length);
    for (const secret of SECRET_KEYS) {
      const parts = secret.split("_");
      if (endsWithWords(head, parts) || head.at(-1) === parts.join("")) return true;
    }
  }
  return false;
}

/**
 * Whether a JSON entry under `key` holds a credential: the raw redactor
 * hides its value in a serialised row (`"token": …`, `"db_password": …`),
 * or the key's words end with a credential word ({@link credentialKeyWords}).
 */
function keyHidesValue(key: string): boolean {
  const entry = JSON.stringify({ [key]: 0 });
  return redactRawOutput(entry, WHOLE) !== entry || credentialKeyWords(key);
}

/**
 * Whether a string ends with a label whose value is what follows it in the
 * row ({@link redactorEndsWithLabel}, whose probe word is one the string
 * does not hold).
 */
function endsWithLabel(text: string): boolean {
  return redactorEndsWithLabel(text, WHOLE);
}

/**
 * Whether a string with line breaks holds a reading across them, and so
 * its value runs on past a line break: a line that ends with a label
 * ({@link endsWithLabel}) names the lines after it, as a label at the end
 * of a string names the next value; and in the row a line break is the two
 * characters `\\n`, so a reading of the row runs from one line into the
 * next. The string, redacted on its own, is read once more with its line
 * breaks written as the row writes them; a reading that still finds
 * something to hide there crosses them.
 */
function readsAcrossLines(text: string): boolean {
  const lines = text.split(/\r\n|\n|\r/u);
  if (lines.length === 1) return false;
  if (lines.slice(0, -1).some((line) => endsWithLabel(line))) return true;
  const joined = redactRawOutput(text, WHOLE).replace(/\r\n|\n|\r/gu, "\\n");
  return redactRawOutput(joined, WHOLE) !== joined;
}

/** The text of a JSON scalar as a row shows it: a string itself, else its JSON. */
function scalarText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

/**
 * One key or value of the record, in the order its JSON row holds them:
 * its text, whether it is a key, and its depth (the keys and the scalar
 * values of an object, and the scalar items of a list, share the depth of
 * their container; what a nested list or object holds is one deeper).
 */
interface RowText {
  readonly text: string;
  readonly key: boolean;
  readonly depth: number;
}

/**
 * Every key and value of the record, in the order its JSON row holds them:
 * the record's own field names and the values of the kept fields left out.
 */
function rowTexts(value: unknown, top: boolean, depth = 0, out: RowText[] = []): RowText[] {
  if (value === null || typeof value !== "object") {
    out.push({ text: scalarText(value), key: false, depth });
  } else if (Array.isArray(value)) {
    for (const item of value) {
      rowTexts(item, false, item !== null && typeof item === "object" ? depth + 1 : depth, out);
    }
  } else {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (keptField(top, key, child)) continue;
      if (!(top && RECORD_FIELDS.has(key))) out.push({ text: key, key: true, depth });
      const nested = child !== null && typeof child === "object";
      rowTexts(child, false, nested ? depth + 1 : depth, out);
    }
  }
  return out;
}

/**
 * The places of the value a key at `at` names: its scalar right after it,
 * or every key and value of the list or object it holds (none for an
 * empty one).
 */
function valueOfKey(texts: readonly RowText[], at: number): number[] {
  const depth = texts[at]!.depth;
  const next = texts[at + 1];
  if (next === undefined) return [];
  if (!next.key && next.depth === depth) return [at + 1];
  const out: number[] = [];
  for (let k = at + 1; k < texts.length && texts[k]!.depth > depth; k += 1) out.push(k);
  return out;
}

/**
 * The places of the next value in the row after the string at `at`, the
 * value a label at its end names: for a key, the value it names; else the
 * next item whole - a scalar, an entry (its key and its value), or a list
 * or an object with everything it holds - wherever in the row it stands.
 */
function nextValue(texts: readonly RowText[], at: number): number[] {
  const here = texts[at]!;
  if (here.key) return valueOfKey(texts, at);
  const next = texts[at + 1];
  if (next === undefined) return [];
  if (next.depth > here.depth) {
    const out: number[] = [];
    for (let k = at + 1; k < texts.length && texts[k]!.depth > here.depth; k += 1) out.push(k);
    return out;
  }
  return next.key ? [at + 1, ...valueOfKey(texts, at + 1)] : [at + 1];
}

/**
 * The keys and values (by their place in {@link rowTexts}) hidden whole
 * because a reading of the row crosses into them from another string, or
 * across a line break of their own: a private region opened in one string
 * and closed in a later one (or never closed, which hides everything after
 * it), every string it touches; the whole next value after a string that
 * ends with a label ({@link endsWithLabel}, {@link nextValue}); and a
 * string whose lines a reading joins ({@link readsAcrossLines}). Read on
 * the raw strings: redacted one by one first, an open tag alone would
 * already be gone, and so would the region it opens.
 */
function crossedTexts(rows: readonly RowText[]): Set<number> {
  const texts = rows.map((row) => row.text);
  const hidden = new Set<number>();
  const starts: number[] = [];
  let at = 0;
  for (const text of texts) {
    starts.push(at);
    at += text.length + 1;
  }
  for (const span of privateRegionSpans(texts.join("\n"))) {
    texts.forEach((text, k) => {
      const start = starts[k]!;
      const end = start + text.length;
      const overlaps = span.start < end + 1 && span.end > start;
      const inside = span.start >= start && span.end <= end;
      if (overlaps && !inside) hidden.add(k);
    });
  }
  texts.forEach((text, k) => {
    if (readsAcrossLines(text)) hidden.add(k);
    if (k + 1 < texts.length && endsWithLabel(text)) {
      for (const place of nextValue(rows, k)) hidden.add(place);
    }
  });
  return hidden;
}

/** `name`, or `name (2)`, `name (3)`, …: the first one `taken` does not hold. */
function freeName(name: string, taken: Record<string, unknown>): string {
  if (!Object.hasOwn(taken, name)) return name;
  let n = 2;
  while (Object.hasOwn(taken, `${name} (${n})`)) n += 1;
  return `${name} (${n})`;
}

/**
 * The record rebuilt with every value and key in {@link rowTexts} order:
 * one in `hidden`, or any value under a key that names a credential (at
 * any depth below it, a list's items and a nested object's values
 * included, whatever their type), replaced by the placeholder; every other
 * string, key or value, through the raw redactor; numbers, flags and nulls
 * kept. Keys that come out the same are told apart, so no value is lost.
 */
function rebuilt(
  value: unknown,
  hidden: ReadonlySet<number>,
  place: { next: number },
  top: boolean,
  underCredential: boolean,
): unknown {
  if (value === null || typeof value !== "object") {
    const k = place.next++;
    if (underCredential || hidden.has(k)) return REDACTION_PLACEHOLDER;
    return typeof value === "string" ? redactRawOutput(value, WHOLE) : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => rebuilt(item, hidden, place, false, underCredential));
  }
  // No prototype: an entry named `__proto__` is an own entry, never the
  // object's prototype, so it is written and no entry is lost.
  const out = Object.create(null) as Record<string, unknown>;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (keptField(top, key, child)) {
      out[key] = typeof child === "string" ? redactRawOutput(child, WHOLE) : child;
      continue;
    }
    let name = key;
    if (!(top && RECORD_FIELDS.has(key))) {
      const k = place.next++;
      name = freeName(hidden.has(k) ? REDACTION_PLACEHOLDER : redactRawOutput(key, WHOLE), out);
    }
    out[name] = rebuilt(child, hidden, place, false, underCredential || keyHidesValue(key));
  }
  return out;
}

/**
 * Whether `scanned` (a value the whole-row scan's result parsed to) has the
 * shape of `row`: the same lists of the same lengths, objects with as
 * many entries, the same numbers, flags and nulls, and strings where the
 * row has strings. A scan result of that shape changed only the text
 * inside strings, so it hides more and loses nothing; any other result
 * (entries merged into one string, a list cut short) is no row to keep.
 */
function sameShape(row: unknown, scanned: unknown): boolean {
  if (row === null || typeof row !== "object") {
    return typeof row === "string" ? typeof scanned === "string" : Object.is(row, scanned);
  }
  if (scanned === null || typeof scanned !== "object") return false;
  if (Array.isArray(row)) {
    return (
      Array.isArray(scanned) &&
      row.length === scanned.length &&
      row.every((item, k) => sameShape(item, scanned[k]))
    );
  }
  if (Array.isArray(scanned)) return false;
  const own = Object.values(row);
  const theirs = Object.values(scanned);
  return own.length === theirs.length && own.every((value, k) => sameShape(value, theirs[k]));
}

/**
 * The audit row as written: one JSON line with every credential hidden.
 *
 * The record is first made the plain JSON tree its row is (`toJSON`
 * applied, functions and `undefined` dropped; a record JSON cannot hold,
 * or one whose JSON is no object, throws here, and nothing is written).
 * Redacting the serialised row alone is unsafe: a rule that reads a value
 * to the end of a word or a line runs on past the closing quote of a
 * string and takes the JSON around it, and the row is then no JSON, or JSON
 * with entries merged into one string. So every key and value is redacted
 * on its own, and a reading that crosses from one string into another (a
 * private region, a label whose value is the next value) or across a line
 * break inside a string hides what it crosses whole ({@link crossedTexts});
 * the tree is then serialised, which is always JSON with every entry. The
 * serialised row is scanned whole once more: that result is kept when it
 * has the row's shape ({@link sameShape}, the typed record fields
 * included); else the line stands, every crossing reading already
 * resolved in it.
 */
function redactedAuditLine(record: AuditRecord): string {
  const tree = JSON.parse(JSON.stringify(record)) as unknown;
  if (tree === null || typeof tree !== "object" || Array.isArray(tree)) {
    throw new Error("an audit record must be a JSON object");
  }
  const hidden = crossedTexts(rowTexts(tree, true));
  const row = rebuilt(tree, hidden, { next: 0 }, true, false);
  const line = JSON.stringify(row);
  const scanned = redactRawOutput(line, WHOLE);
  if (scanned === line) return line;
  try {
    const parsed = JSON.parse(scanned) as Record<string, unknown>;
    const kept = [...KEPT_FIELDS].every((field) =>
      Object.is(parsed[field], (row as Record<string, unknown>)[field]),
    );
    if (kept && sameShape(row, parsed)) return scanned;
  } catch {
    // The scan took JSON delimiters with a value; every reading across
    // strings is resolved in the line already.
  }
  return line;
}

/** The configured vault, or `undefined` when none resolves. */
function configuredVaultOrUndefined(): string | undefined {
  try {
    const vault = resolveVault();
    return vault !== null && vault.trim() !== "" ? vault : undefined;
  } catch {
    return undefined;
  }
}

/** Whether `auditRoot` lies inside the trail's vault. */
function trailInsideVault(auditRoot: string, vault: string | undefined): boolean {
  return (
    vault !== undefined &&
    vault.trim() !== "" &&
    isPathInsideResolved(auditRoot, vault, process.platform)
  );
}

/** The legacy week-shard append; returns the shard path. */
function appendLegacyAuditLine(auditRoot: string, timestamp: Date, line: string): string {
  mkdirSync(auditRoot, { recursive: true });
  // Per-device week shard (t_774dea61): two synced machines appending to
  // one `<week>.jsonl` produce `*.sync-conflict-*` copies no reader
  // merges. Each device now appends to its own `<week>[.<deviceId>].jsonl`
  // through the shared ledger-shard grammar; the empty device id keeps the
  // legacy un-sharded name, so existing vaults need no migration.
  const path = join(
    auditRoot,
    shardedFileName(isoWeekLabel(timestamp), resolveAppendShardId(), JSONL_LEDGER_EXT),
  );
  const fileDescriptor = openSync(path, "a", 0o600);
  try {
    writeFileSync(fileDescriptor, line + "\n", "utf8");
    fsyncSync(fileDescriptor);
  } finally {
    closeSync(fileDescriptor);
  }
  return path;
}

/** Every string in `value`, nested arrays and objects included. */
function stringsIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringsIn(v, out);
  else if (value !== null && typeof value === "object") {
    for (const v of Object.values(value)) stringsIn(v, out);
  }
  return out;
}

/**
 * Whether an audit row names a private page through its target or the
 * strings in its details. Without the vault nothing can be judged, so the
 * row counts as private (fails closed).
 */
export function auditRowNamesPrivatePage(vault: string | undefined, record: AuditRecord): boolean {
  if (vault === undefined) return true;
  return logRefsNamePrivatePage(vault, [record.target, ...stringsIn(record.details)]);
}

export function isoWeekLabel(input: Date): string {
  const date = new Date(Date.UTC(input.getUTCFullYear(), input.getUTCMonth(), input.getUTCDate()));
  const dayNumber = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNumber);
  const year = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}
