import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { listVaultPages } from "../vault.ts";
import { hostPathFreeReason } from "../brain/host-path-free.ts";
import type { BrainLogEntry } from "../brain/log.ts";
import { brainDirs } from "../brain/paths.ts";
import { vaultRelative } from "../path-safety.ts";
import { BRAIN_LOG_EVENT_KIND_SET } from "../brain/types.ts";
import { memoryFromStore, memorySource } from "../store/read/memory-ids.ts";
import {
  DEFAULT_SCHEMA_VOCAB,
  SCHEMA_VOCAB_CATEGORIES,
  resolveSchemaVocabulary,
  type BrainSchemaVocabulary,
  type SchemaVocabularyCategory,
} from "../paths/index.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { readStoreLogEventsReport } from "../store/read/log-events.ts";
import { fencedLineMask, normalizeSchemaToken, type FrontmatterMap } from "../text/index.ts";
import type { BrainSchemaDeclarations } from "../paths/index.ts";
import { MAINTENANCE_LANE_REACH } from "../paths/index.ts";

export interface SchemaTokenUsage {
  readonly token: string;
  readonly count: number;
}

export type SchemaReportFinding =
  | {
      readonly kind: "unknown-token";
      readonly category: SchemaVocabularyCategory;
      readonly token: string;
      readonly path: string;
    }
  | {
      readonly kind: "unused-declaration";
      readonly category: SchemaVocabularyCategory;
      readonly token: string;
    }
  | {
      /**
       * A typed edge whose endpoint page types violate the schema
       * pack's `link_constraints`; the indexer's materialization
       * post-pass blocked it (write-time-integrity-governance).
       */
      readonly kind: "link-constraint-violation";
      readonly relation: string;
      readonly source: string;
      readonly target: string;
      readonly source_type: string | null;
      readonly target_type: string | null;
    }
  | {
      /**
       * An artifact this report could not read or parse
       * (a-label-is-not-a-boundary, U12).
       *
       * The scans used to let a parse failure escape the whole report,
       * so ONE malformed file cost the caller every finding in the
       * vault - from the two views (`lint`, `orphans`) whose entire
       * purpose is to report malformed files. The log scan had the
       * opposite failure and the same effect: a bare `catch { continue }`
       * over the read, so an unreadable shard contributed nothing and
       * said nothing.
       *
       * It is a FINDING rather than a raise because it is also a caveat
       * on the rest of the report: a token used only inside an artifact
       * that could not be read is invisible to the usage maps, so an
       * `unused-declaration` verdict computed beside one of these is not
       * final. Both views carry these for that reason.
       *
       * `path` is vault-relative like every other finding's, which is
       * also what keeps the absolute host path out of a payload that
       * lands in model context; `detail` is the failure with no location
       * in it, so a renderer supplies the location once.
       */
      readonly kind: "unreadable-artifact";
      readonly category: SchemaVocabularyCategory;
      readonly path: string;
      readonly detail: string;
    };

export interface BrainSchemaUsage {
  readonly preference_types: ReadonlyArray<SchemaTokenUsage>;
  readonly signal_types: ReadonlyArray<SchemaTokenUsage>;
  readonly page_types: ReadonlyArray<SchemaTokenUsage>;
  readonly log_event_kinds: ReadonlyArray<SchemaTokenUsage>;
}

export interface BrainSchemaReport {
  readonly schema_version: 1;
  readonly vocabulary: BrainSchemaVocabulary;
  readonly usage: BrainSchemaUsage;
  readonly findings: ReadonlyArray<SchemaReportFinding>;
}

/** One store memory page, the fields the report reads of a `StoreMemoryPage`. */
export interface SchemaReportPage {
  /** The basename without `.md`. */
  readonly id: string;
  /** Absolute path the page has, or would have, in the legacy tree. */
  readonly path: string;
  /** The frontmatter as the legacy parser reads the page. */
  readonly meta: FrontmatterMap;
  readonly body: string;
}

/** A parsed memory artifact, as far as the report reads it. */
export interface SchemaTypedArtifact {
  readonly schema_type?: string;
}

/**
 * The memory pages and their parsers the report counts schema types
 * through. They belong to later modules (the memory pages and the rule
 * lifecycle), so the command that builds the report supplies them:
 * `storePagesIn` and `signalPageRaw` of `memory-pages.ts`, the
 * preference parsers of `preference.ts` and the signal parsers of
 * `signal.ts`, each called where the report called it before.
 */
export interface SchemaReportReads {
  readonly storePagesIn: (vault: string, dir: string) => ReadonlyArray<SchemaReportPage>;
  readonly signalPageRaw: (page: { readonly body: string }) => string | null;
  readonly parsePreference: (path: string) => SchemaTypedArtifact;
  readonly parsePreferenceMeta: (meta: FrontmatterMap, path: string) => SchemaTypedArtifact;
  readonly parseRetired: (path: string) => SchemaTypedArtifact;
  readonly parseRetiredMeta: (meta: FrontmatterMap, path: string) => SchemaTypedArtifact;
  readonly parseSignal: (path: string) => SchemaTypedArtifact;
  readonly parseStoreSignal: (
    path: string,
    frontmatter: Readonly<Record<string, unknown>>,
    raw: string | null,
  ) => SchemaTypedArtifact;
  /**
   * The settings read of the policy module (`loadBrainConfig` of the
   * settings group of a policy handle), for the vault's declared schema.
   */
  readonly loadBrainConfig: (
    vault: string,
    configPath: string,
  ) => { readonly schema?: BrainSchemaDeclarations | undefined };
  /** The reader the report is for. Absent, every page and event counts. */
  readonly reader?: SchemaReportReader;
}

/** What a reader who may not read every record lets the report count. */
export interface SchemaReportReader {
  /** May the reader see the page at this vault-relative path? */
  readonly visible: (path: string) => boolean;
  /** The form of a log entry the reader may see, or `null` for none. */
  readonly entryAtReach: (entry: BrainLogEntry) => BrainLogEntry | null;
  /** The parsed log entries of the vault's day files, each with its page. */
  readonly dayFileEntries: (
    vault: string,
  ) => Iterable<{ readonly path: string; readonly entry: BrainLogEntry }>;
}

const SCHEMA_REPORT_READS_KEYS: ReadonlyArray<keyof SchemaReportReads> = Object.freeze([
  "storePagesIn",
  "signalPageRaw",
  "parsePreference",
  "parsePreferenceMeta",
  "parseRetired",
  "parseRetiredMeta",
  "parseSignal",
  "parseStoreSignal",
  "loadBrainConfig",
]);

/** Refuse a missing or malformed {@link SchemaReportReads} by name, before any read. */
export function requireSchemaReportReads(reads: SchemaReportReads | undefined): SchemaReportReads {
  if (
    reads === undefined ||
    reads === null ||
    SCHEMA_REPORT_READS_KEYS.some((key) => typeof reads[key] !== "function")
  ) {
    throw new TypeError("schema report: the memory page reads and parsers are required");
  }
  return reads;
}

export function buildSchemaReport(
  vault: string,
  memoryReads: SchemaReportReads,
  configPath: string,
): BrainSchemaReport {
  const reads = requireSchemaReportReads(memoryReads);
  const cfg = reads.loadBrainConfig(vault, configPath);
  const vocabulary = resolveSchemaVocabulary(cfg.schema);
  const usageMaps = emptyUsageMaps();
  const findings: SchemaReportFinding[] = [];

  scanPreferences(vault, reads, vocabulary, usageMaps.preference_types, findings);
  scanSignals(vault, reads, vocabulary, usageMaps.signal_types, findings);
  scanPageTypes(vault, vocabulary, usageMaps.page_types, findings, reads.reader);
  scanLogEventKinds(vault, vocabulary, usageMaps.log_event_kinds, findings, reads.reader);
  addUnusedDeclarationFindings(cfg.schema ?? {}, usageMaps, findings);

  return deepFreezeReport({
    schema_version: 1,
    vocabulary,
    usage: {
      preference_types: freezeUsage(usageMaps.preference_types),
      signal_types: freezeUsage(usageMaps.signal_types),
      page_types: freezeUsage(usageMaps.page_types),
      log_event_kinds: freezeUsage(usageMaps.log_event_kinds),
    },
    findings: Object.freeze(findings.toSorted(compareFindings)),
  });
}

/**
 * The failure text with no host location in it.
 *
 * A {@link BrainParseError} already separates the two - `detail` is the
 * prose, `path` is the location - but the scans also meet plain
 * `node:fs` and YAML errors, and those carry the absolute path INSIDE
 * the message (`ENOENT: … open '/home/…/Brain/log/x.md'`). This report
 * states its locations as vault-relative paths in a `path` field, so the
 * detail is rewritten to match rather than trusted to be clean.
 *
 * The rewrite itself is {@link hostPathFreeReason}: the export collector
 * needs the identical guarantee for the identical reason, and two copies
 * would let one of them go stale on the next error shape.
 */
function locationFreeDetail(
  err: unknown,
  vault: string,
  absolutePath: string,
  rel: string,
): string {
  return hostPathFreeReason(err, vault, absolutePath, rel);
}

/**
 * Read one artifact, or record why it could not be read and move on.
 *
 * The scans reach files whose bytes this report does not control, which
 * is the point of the two views built on it: `lint` and `orphans` exist
 * to REPORT malformed artifacts. Letting the parse escape made one bad
 * file cost the caller every finding in the vault; swallowing it (the
 * log scan's `catch { continue }`) made the same file invisible. Neither
 * is an answer, so the failure becomes a row.
 */
function readArtifact<T>(
  vault: string,
  path: string,
  category: SchemaVocabularyCategory,
  findings: SchemaReportFinding[],
  read: () => T,
): T | undefined {
  try {
    return read();
  } catch (err) {
    const rel = vaultRelative(path, vault);
    findings.push({
      kind: "unreadable-artifact",
      category,
      path: rel,
      detail: locationFreeDetail(err, vault, path, rel),
    });
    return undefined;
  }
}

function scanPreferences(
  vault: string,
  reads: SchemaReportReads,
  vocabulary: BrainSchemaVocabulary,
  counts: Map<string, number>,
  findings: SchemaReportFinding[],
): void {
  const dirs = brainDirs(vault);
  const fromStore = memoryFromStore(vault);
  for (const { path, read } of artifactReads(
    vault,
    reads,
    fromStore,
    dirs.preferences,
    "pref-",
    reads.parsePreference,
    (page) => reads.parsePreferenceMeta(page.meta, page.path),
  )) {
    const pref = readArtifact(vault, path, "preference_types", findings, read);
    if (pref === undefined) continue;
    recordSchemaType(
      vault,
      path,
      "preference_types",
      pref.schema_type,
      vocabulary,
      counts,
      findings,
    );
  }
  for (const { path, read } of artifactReads(
    vault,
    reads,
    fromStore,
    dirs.retired,
    "ret-",
    reads.parseRetired,
    (page) => reads.parseRetiredMeta(page.meta, page.path),
  )) {
    const retired = readArtifact(vault, path, "preference_types", findings, read);
    if (retired === undefined) continue;
    recordSchemaType(
      vault,
      path,
      "preference_types",
      retired.schema_type,
      vocabulary,
      counts,
      findings,
    );
  }
}

function scanSignals(
  vault: string,
  reads: SchemaReportReads,
  vocabulary: BrainSchemaVocabulary,
  counts: Map<string, number>,
  findings: SchemaReportFinding[],
): void {
  const dirs = brainDirs(vault);
  const fromStore = memoryFromStore(vault);
  for (const dir of [dirs.inbox, dirs.processed, dirs.archived]) {
    for (const { path, read } of artifactReads(
      vault,
      reads,
      fromStore,
      dir,
      "sig-",
      reads.parseSignal,
      (page) => reads.parseStoreSignal(page.path, page.meta, reads.signalPageRaw(page)),
    )) {
      const signal = readArtifact(vault, path, "signal_types", findings, read);
      if (signal === undefined) continue;
      recordSchemaType(
        vault,
        path,
        "signal_types",
        signal.schema_type,
        vocabulary,
        counts,
        findings,
      );
    }
  }
}

function scanPageTypes(
  vault: string,
  vocabulary: BrainSchemaVocabulary,
  counts: Map<string, number>,
  findings: SchemaReportFinding[],
  reader: SchemaReportReader | undefined,
): void {
  for (const page of listVaultPages(vault, { reach: MAINTENANCE_LANE_REACH })) {
    const rel = vaultRelative(page.path, vault);
    if (rel === "Brain" || rel.startsWith("Brain/")) continue;
    if (reader?.visible(rel) === false) continue;
    const raw = page.metadata["schema_type"];
    if (typeof raw !== "string") continue;
    recordSchemaType(vault, page.path, "page_types", raw, vocabulary, counts, findings);
  }
}

// A day file's event header: the writer's `## HH:MM:SSZ — <kind>` (the
// log parser's form, hyphen accepted for hand edits) and the older bare
// `## HH:MM:SS <kind>`. The writer's form went uncounted for as long as
// only the bare one matched, so every kind read as unused.
const LOG_EVENT_HEADER_RE = /^##\s+\d{2}:\d{2}:\d{2}Z?\s+(?:[—-]\s+)?([\p{L}][\p{L}\p{N}_-]*)\s*$/u;

function scanLogEventKinds(
  vault: string,
  vocabulary: BrainSchemaVocabulary,
  counts: Map<string, number>,
  findings: SchemaReportFinding[],
  reader: SchemaReportReader | undefined,
): void {
  const source = memorySource(vault);
  if (source !== "legacy") {
    scanStoreLogEventKinds(vault, source, vocabulary, counts, findings, reader);
    return;
  }
  // The heading of an event says nothing about the records it names, so a
  // reader who may not read them all is counted over the parsed entries. The
  // parser knows the built-in kinds alone: an event of another kind is
  // judged below by the references its block spells.
  if (reader !== undefined) {
    for (const { path, entry } of reader.dayFileEntries(vault)) {
      const shown = reader.entryAtReach(entry);
      if (shown === null) continue;
      const kind = shown.eventType;
      recordSchemaType(vault, path, "log_event_kinds", kind, vocabulary, counts, findings);
    }
  }
  for (const path of listMarkdown(brainDirs(vault).log, "")) {
    const text = readArtifact(vault, path, "log_event_kinds", findings, () =>
      readFileSync(path, "utf8"),
    );
    if (text === undefined) continue;
    // An event body can quote a header in a fenced code block: content,
    // never an event (the fence rule the section readers share).
    const lines = text.split(/\r?\n/);
    const fenced = fencedLineMask(lines);
    for (const [i, line] of lines.entries()) {
      if (fenced[i]) continue;
      const match = LOG_EVENT_HEADER_RE.exec(line.trim());
      if (!match) continue;
      const kind = match[1]!;
      if (reader !== undefined) {
        if (BRAIN_LOG_EVENT_KIND_SET.has(kind)) continue;
        const next = lines.findIndex(
          (l, at) => at > i && !fenced[at] && EVENT_BLOCK_END_RE.test(l.trim()),
        );
        const block = lines.slice(i + 1, next === -1 ? undefined : next);
        if (reader.entryAtReach(unparsedEvent(kind, block)) === null) continue;
      }
      recordSchemaType(vault, path, "log_event_kinds", kind, vocabulary, counts, findings);
    }
  }
}

/** The value a bullet of an event block spells, its key left out. */
const EVENT_BULLET_VALUE_RE = /^\s*-\s+(?:[\w-]+\s*:\s*)?(.*)$/;
/** The next heading of the level an event has, spelled as loosely as the event's own. */
const EVENT_BLOCK_END_RE = /^##\s/;
const WIKILINK_RE = /\[\[[^\]]+\]\]/g;

/**
 * An event of a kind the log parser does not know, as far as a reader's view
 * judges one: every value its block spells, and every wikilink inside them.
 */
function unparsedEvent(kind: string, block: ReadonlyArray<string>): BrainLogEntry {
  const named = block.flatMap((line) => [
    EVENT_BULLET_VALUE_RE.exec(line)?.[1]?.trim() ?? "",
    ...(line.match(WIKILINK_RE) ?? []),
  ]);
  return {
    timestamp: "",
    eventType: kind as BrainLogEntry["eventType"],
    body: { named: named.filter((ref) => ref !== "") },
  };
}

/** The whole stream: a store log read from its first day. */
const STORE_LOG_RANGE = { from: "1970-01-01", to: "9999-12-31" } as const;

/**
 * A store-only machine (design D14 item 1): the log is the store's
 * `log-event` records, read once, streamed by the log reader. Each event
 * is counted under the day page it would have had, so a finding names
 * the same `Brain/log/<date>.md` it names on an unswitched machine. A
 * store shard that could not be read, or a store that could not be
 * opened, is an `unreadable-artifact` finding: the usage it would have
 * added is missing, so an `unused-declaration` beside it is not final.
 */
function scanStoreLogEventKinds(
  vault: string,
  source: "store" | "none",
  vocabulary: BrainSchemaVocabulary,
  counts: Map<string, number>,
  findings: SchemaReportFinding[],
  reader: SchemaReportReader | undefined,
): void {
  if (source === "none") {
    findings.push({
      kind: "unreadable-artifact",
      category: "log_event_kinds",
      path: "store:log",
      detail: "this machine reads the brain store, and no store could be opened",
    });
    return;
  }
  const read = readArtifact(vault, brainDirs(vault).log, "log_event_kinds", findings, () =>
    readStoreLogEventsReport(STORE_LOG_RANGE, { vault }),
  );
  if (read === undefined || read === null) return;
  for (const shard of read.unreadable) {
    findings.push({
      kind: "unreadable-artifact",
      category: "log_event_kinds",
      path: `store:${shard}`,
      detail: "a store log shard could not be read",
    });
  }
  const logDir = brainDirs(vault).log;
  // A caller below local reach (a remote MCP transport) is not told the
  // kinds or days of the `private` partition's events (caller-reach.ts).
  const withheld = privateWithheld();
  for (const { entry, partition } of read.events) {
    if (withheld && partition === "private") continue;
    if (reader?.entryAtReach(entry) === null) continue;
    const day = entry.timestamp.slice(0, 10);
    recordSchemaType(
      vault,
      join(logDir, `${day}.md`),
      "log_event_kinds",
      entry.eventType,
      vocabulary,
      counts,
      findings,
    );
  }
}

function recordSchemaType(
  vault: string,
  path: string,
  category: SchemaVocabularyCategory,
  rawToken: string | undefined,
  vocabulary: BrainSchemaVocabulary,
  counts: Map<string, number>,
  findings: SchemaReportFinding[],
): void {
  if (rawToken === undefined) return;
  const token = normalizeSchemaToken(rawToken);
  counts.set(token, (counts.get(token) ?? 0) + 1);
  if (!vocabulary[category].includes(token)) {
    findings.push({
      kind: "unknown-token",
      category,
      token,
      path: vaultRelative(path, vault),
    });
  }
}

function addUnusedDeclarationFindings(
  declarations: Partial<Record<SchemaVocabularyCategory, ReadonlyArray<string>>>,
  usageMaps: Record<SchemaVocabularyCategory, Map<string, number>>,
  findings: SchemaReportFinding[],
): void {
  for (const category of SCHEMA_VOCAB_CATEGORIES) {
    const declared = declarations[category] ?? [];
    const builtin = new Set(DEFAULT_SCHEMA_VOCAB[category]);
    const used = usageMaps[category];
    for (const raw of declared) {
      const token = normalizeSchemaToken(raw);
      if (builtin.has(token)) continue;
      if (!used.has(token)) {
        findings.push({ kind: "unused-declaration", category, token });
      }
    }
  }
}

/**
 * The `<prefix>*.md` artifacts of `dir` in name order, each with its
 * parse: the files on an unswitched machine, the store's records whose
 * page sat in `dir` on a store-only one (task 2.10).
 */
function artifactReads<T>(
  vault: string,
  reads: SchemaReportReads,
  fromStore: boolean,
  dir: string,
  prefix: string,
  parseFile: (path: string) => T,
  parsePage: (page: SchemaReportPage) => T,
): ReadonlyArray<{ readonly path: string; readonly read: () => T }> {
  const { reader } = reads;
  const shown = ({ path }: { readonly path: string }): boolean =>
    reader === undefined || reader.visible(vaultRelative(path, vault));
  if (fromStore) {
    return reads
      .storePagesIn(vault, dir)
      .filter((page) => page.id.startsWith(prefix))
      .map((page) => ({ path: page.path, read: () => parsePage(page) }))
      .filter(shown);
  }
  return listMarkdown(dir, prefix)
    .map((path) => ({ path, read: () => parseFile(path) }))
    .filter(shown);
}

function listMarkdown(dir: string, prefix: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.startsWith(prefix) && name.endsWith(".md"))
    .toSorted()
    .map((name) => join(dir, name));
}

function emptyUsageMaps(): Record<SchemaVocabularyCategory, Map<string, number>> {
  return {
    preference_types: new Map<string, number>(),
    signal_types: new Map<string, number>(),
    page_types: new Map<string, number>(),
    log_event_kinds: new Map<string, number>(),
  };
}

function freezeUsage(counts: Map<string, number>): ReadonlyArray<SchemaTokenUsage> {
  return Object.freeze(
    [...counts.entries()]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([token, count]) => Object.freeze({ token, count })),
  );
}

function compareFindings(a: SchemaReportFinding, b: SchemaReportFinding): number {
  return (
    a.kind.localeCompare(b.kind) ||
    ("category" in a ? a.category : "").localeCompare("category" in b ? b.category : "") ||
    ("token" in a ? a.token : "").localeCompare("token" in b ? b.token : "") ||
    ("path" in a ? a.path : "").localeCompare("path" in b ? b.path : "")
  );
}

function deepFreezeReport(report: BrainSchemaReport): BrainSchemaReport {
  Object.freeze(report.usage);
  return Object.freeze(report);
}
