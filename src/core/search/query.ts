/**
 * Read-only query helpers over Brain state (design doc §9.2).
 *
 * Four callable shapes, all returning frozen result objects so the
 * surfaces consuming them (CLI `o2b brain query`, MCP `brain_query`,
 * future agent introspection) cannot accidentally mutate vault state:
 *
 *   - {@link queryByPreference} — one preference (active or retired)
 *     plus every `apply-evidence` log entry that references it.
 *
 *   - {@link queryByIds} — several preferences, retired rules and signals
 *     by id in one call.
 *
 *   - {@link queryByRuleTopic} — every signal under a topic (active +
 *     processed), the current preference for that topic (active or
 *     retired), and every log entry mentioning the preference.
 *
 *   - {@link queryByLogSince} — every log entry across all days whose
 *     `timestamp >= since`. Cron / digest / debugging entry point.
 *
 * All four are pure reads. They do not touch the inbox `processed/`
 * holding area, the snapshots/, or the `_brain.yaml` config — those are
 * dream's job.
 *
 * Wikilink resolution rule: a preference is "referenced" by a log entry
 * when the entry's `preference` payload contains either the bare id or
 * the `[[id]]` wikilink form. We strip both forms so a hand-typed entry
 * (`preference: pref-foo`) and a properly-rendered entry
 * (`preference: [[pref-foo]]`) both match.
 */

import type { BrainLogEntry } from "../brain/log.ts";
import type { MemoryFolder, RulesRecordReadsGroup } from "../rules/index.ts";
import { logDayReader } from "../audit/log-days.ts";
import { ownerScopeView } from "../sources/owner-scope-view.ts";
import {
  UNFILTERED_ARTIFACT_REFS,
  everyArtifactRefView,
  type ArtifactRefView,
} from "../brain/artifact-ref-view.ts";
import { reachView } from "../sources/reach-view.ts";
import { resolvedTransportReach, type TransportReach } from "../paths/index.ts";
import {
  chainVerdict,
  requirePolicyOperations,
  SUPERSEDED_BY_KEY,
  isTombstoned,
  resolveChainTip,
} from "../paths/index.ts";
import { vaultRelative } from "../path-safety.ts";
import { basename } from "node:path";
import { normaliseWikilinkTarget } from "../brain/wikilink.ts";
import { BRAIN_LOG_EVENT_KIND } from "../paths/index.ts";
import type { BrainPreference, BrainRetired, BrainSignal } from "../brain/types.ts";

// ----- Operations ------------------------------------------------------------

/** The reads of memory records a query takes from its caller (rules group `recordReads`). */
export type RecordReads = Pick<
  RulesRecordReadsGroup,
  | "buildChainLookup"
  | "filterExpired"
  | "isExpired"
  | "memoryFolderPages"
  | "memoryPageNamed"
  | "parsePreferenceMeta"
  | "parseRetiredMeta"
  | "parseSignalPage"
>;

/** The supersession lookup a topic query walks to the tip of a chain. */
type ChainLookup = ReturnType<RecordReads["buildChainLookup"]>;

/** The members of {@link RecordReads} both queries require before the first read. */
export const RECORD_READ_MEMBERS: ReadonlyArray<keyof RecordReads> = Object.freeze([
  "buildChainLookup",
  "filterExpired",
  "isExpired",
  "memoryFolderPages",
  "memoryPageNamed",
  "parsePreferenceMeta",
  "parseRetiredMeta",
  "parseSignalPage",
]);

// ----- Errors ---------------------------------------------------------------

/**
 * Raised when {@link queryByPreference} is asked for a `pref-` id (or
 * `ret-` id) that resolves to no file in either `preferences/` or
 * `retired/`. The CLI translates this to exit code `2` per design doc
 * §9.2 "not an error condition".
 */
export class BrainNotFoundError extends Error {
  readonly id: string;

  constructor(id: string) {
    super(`brain query: no preference or retired entry found for id '${id}'`);
    this.name = "BrainNotFoundError";
    this.id = id;
  }
}

// ----- Result shapes --------------------------------------------------------

export interface QueryByPreferenceResult {
  /** The active preference (`preferences/`) or retired one (`retired/`). */
  readonly preference: BrainPreference | BrainRetired;
  /**
   * Every `apply-evidence` log entry referencing this preference,
   * sorted ascending by `timestamp`. Empty when the preference exists
   * but has never been applied (common for freshly-promoted
   * unconfirmed entries).
   */
  readonly evidence: ReadonlyArray<BrainLogEntry>;
  /**
   * The vault-relative page the rule was read from: the one its text is
   * prepared for, whatever id the page declares.
   */
  readonly readFrom: string;
}

/** A signal with the vault-relative page it was read from. */
export interface QueriedSignal {
  readonly signal: BrainSignal;
  readonly readFrom: string;
}

export interface QueryByTopicResult {
  /**
   * All signals for the topic — active (`inbox/sig-*.md`) and processed
   * (`inbox/processed/sig-*.md`). Sorted by `created_at` ascending so
   * the caller sees a chronological trail.
   */
  readonly signals: ReadonlyArray<BrainSignal>;
  /**
   * The current state of the topic's rule:
   *   - active preference if one exists in `preferences/`
   *   - retired preference if one exists in `retired/`
   *   - null if the topic has signals but never reached promotion
   *
   * A topic can plausibly have *both* an active and a retired entry
   * (the active rule supersedes a prior retired one). In that case we
   * return the active version — it is the current truth — and the
   * caller can find the historical retired one via `queryByPreference`
   * by id.
   */
  readonly preference: BrainPreference | BrainRetired | null;
  /**
   * Every log entry mentioning the topic's preference id. Sorted by
   * `timestamp` ascending. Includes `apply-evidence`, `promote`,
   * `retire`, `pin` / `unpin`, etc. — anything whose `preference`
   * payload field resolves to the same id.
   */
  readonly all_log_events: ReadonlyArray<BrainLogEntry>;
  /** The vault-relative page each signal and the rule was read from. */
  readonly readFrom: ReadonlyMap<BrainSignal | BrainPreference | BrainRetired, string>;
}

/**
 * Read-path options for the list surfaces (C5 / t_a82b674e). Default
 * behaviour drops any signal / preference past its `expiration_date`;
 * `showExpired` re-includes them for audit / recall of lapsed memories.
 */
export interface QueryByTopicOptions {
  /** When true, expired memories are kept in the result. Default false. */
  readonly showExpired?: boolean;
  /** Wall clock the expiration is compared against. Defaults to `new Date()`. */
  readonly now?: Date;
  /**
   * Owner scope the topic's CURRENT RULE is selected under
   * (a-label-is-not-a-boundary, U3). Absent / `null` selects as before.
   *
   * It has to reach the selection rather than filter the result,
   * because a topic resolves to exactly one preference - the first
   * match by filename - and several preferences may carry the topic.
   * Filtering afterwards would drop the row and report the topic as
   * having no rule at all, so one owner's private preference sorting
   * ahead of the shared one would HIDE the shared one from everybody
   * else. Skipping the invisible candidates during the walk returns the
   * rule this caller actually has.
   */
  readonly ownerScope?: string | null;
  /**
   * Transport reach the topic's CURRENT RULE is selected under
   * (private-is-not-a-suggestion, unit 5). Absent resolves to the
   * narrowest.
   *
   * It reaches the SELECTION for the same reason the owner scope above
   * does: a topic resolves to exactly one preference, so filtering the
   * result afterwards would report the topic as having no rule at all
   * whenever a reserved preference happened to sort ahead of a readable
   * one - hiding the readable rule from every caller.
   */
  readonly transportReach?: TransportReach;
}

/** One id of {@link queryByIds}: what it names, or why nothing is answered for it. */
export type MemoryById = QueryByPreferenceResult | QueriedSignal | "unparseable" | null;

/** The folders a signal lives in, in the order they are read. */
const SIGNAL_FOLDERS: ReadonlyArray<MemoryFolder> = Object.freeze([
  "inbox",
  "processed",
  "archived",
]);

// ----- Public API -----------------------------------------------------------

/**
 * Look up one preference (active or retired) and its evidence trail.
 *
 * Resolution rules:
 *   - A `pref-...` id is searched in `preferences/`. If absent, we also
 *     accept a fallback to `retired/ret-<slug>` (same slug stem) so an
 *     agent that asked for the active id of a now-retired preference
 *     still gets a useful answer.
 *   - A `ret-...` id is searched in `retired/` only.
 *   - Any other prefix raises {@link BrainNotFoundError} immediately.
 *
 * A page `view` hides is not found, before it is read. It is judged by its
 * path: an id that ends like a file name can resolve to another page. A page
 * that holds the id of another rule is not found either ({@link holdsOtherRule}).
 */
export function queryByPreference(
  vault: string,
  pref_id: string,
  records: RecordReads,
  view: ArtifactRefView = UNFILTERED_ARTIFACT_REFS,
): QueryByPreferenceResult {
  requirePolicyOperations(records, RECORD_READ_MEMBERS, "queryByPreference");
  const parseRule = ruleNamed(records, vault, pref_id.trim(), view);
  const rule = parseRule === null ? null : parseRule();
  if (rule === null) throw new BrainNotFoundError(pref_id);
  return withEvidence(rule, readAllLogEntries(vault));
}

/**
 * Look up several memories by id: preferences and retired rules as
 * {@link queryByPreference} finds them, signals in the three folders a
 * topic is read from. One entry per id, in the given order, `null` for an
 * id of another form or one that names nothing. A page that does not parse
 * is an entry of its own and never fails the others. A page `view` hides is
 * one that does not exist, as in {@link queryByPreference}. The log is read
 * once, and only when a rule was found.
 */
export function queryByIds(
  vault: string,
  ids: ReadonlyArray<string>,
  records: RecordReads,
  view: ArtifactRefView,
): ReadonlyArray<MemoryById> {
  requirePolicyOperations(records, RECORD_READ_MEMBERS, "queryByIds");
  let log: ReadonlyArray<BrainLogEntry> | undefined;
  const memories = ids.map((id): MemoryById => {
    if (id.startsWith("sig-")) return signalNamed(records, vault, id, view);
    const parseRule = ruleNamed(records, vault, id, view);
    if (parseRule === null) return null;
    let rule: ReadRule | null;
    try {
      rule = parseRule();
    } catch {
      return "unparseable";
    }
    return rule === null ? null : withEvidence(rule, (log ??= readAllLogEntries(vault)));
  });
  return Object.freeze(memories);
}

/**
 * Aggregate every artifact under a topic. Includes signals across both
 * `inbox/` and `inbox/processed/`, the current rule (active or
 * retired), and every log entry mentioning the preference id (active
 * or retired form). Unknown topic → empty result with `preference: null`.
 */
export function queryByRuleTopic(
  vault: string,
  topic: string,
  records: RecordReads,
  options: QueryByTopicOptions = {},
): QueryByTopicResult {
  requirePolicyOperations(records, RECORD_READ_MEMBERS, "queryByRuleTopic");
  const want = topic.trim();
  if (!want) {
    return Object.freeze({
      signals: Object.freeze([]),
      preference: null,
      all_log_events: Object.freeze([]),
      readFrom: new Map(),
    });
  }

  const now = options.now ?? new Date();
  const showExpired = options.showExpired ?? false;

  let signals: BrainSignal[] = [];

  // Collect signals from inbox/, inbox/processed/ and inbox/archived/.
  // We do not recurse — those two are the only allowed sub-folders of
  // `inbox/` and `readdirSync` with `withFileTypes` lets us pick file
  // vs directory entries deterministically.
  const reach = reachView(vault, resolvedTransportReach(options.transportReach));
  const readFrom = new Map<BrainSignal | BrainPreference | BrainRetired, string>();
  // By time and then by page: a folder is listed in another order than the store.
  const reads = SIGNAL_FOLDERS.flatMap((folder) =>
    collectSignals(records, vault, folder, want, reach),
  ).toSorted(
    (a, b) =>
      a.signal.created_at.localeCompare(b.signal.created_at) || (a.readFrom < b.readFrom ? -1 : 1),
  );
  for (const read of reads) {
    signals.push(read.signal);
    readFrom.set(read.signal, read.readFrom);
  }
  // Expiration filter (C5): drop signals past their expiration_date
  // unless the caller opts into showExpired. The files stay on disk —
  // this is a read-path filter, orthogonal to dream retirement.
  signals = records.filterExpired(signals, { now, showExpired });

  // Current rule — prefer the active preference; fall back to retired.
  // Both selection rules, ANDed. They are independent questions and
  // neither is folded into the other; a candidate survives the walk only
  // when both keep it.
  const view = everyArtifactRefView(ownerScopeView(vault, options.ownerScope ?? null), reach);
  // Expiration filter (C5): an active preference past its expiration_date
  // is passed over (surfaced only under showExpired), so one that sorts first
  // does not stand for a live rule of its topic. A topic whose active rules
  // have all lapsed has no current rule: a retired one does not take their
  // place. A retired preference carries no live expiration and is never
  // filtered here, it is already out of the loop.
  let lapsed = false;
  const isLive = (rule: BrainPreference | BrainRetired): boolean => {
    const live =
      showExpired ||
      rule.kind !== "brain-preference" ||
      rule.expiration_date === undefined ||
      !records.isExpired(rule.expiration_date, now);
    lapsed ||= !live;
    return live;
  };
  const find = (folder: "preferences" | "retired"): ReadRule | null =>
    findPreferenceForTopic(records, vault, folder, want, view, isLive);
  const active = find("preferences");
  const current = active ?? (lapsed ? null : find("retired"));
  const preference = current?.rule ?? null;
  if (current !== null) readFrom.set(current.rule, current.readFrom);

  // All log events whose `preference` payload resolves to the topic's
  // pref id (both `pref-` and `ret-` forms, since the slug stem is
  // shared after retirement).
  let all_log_events: ReadonlyArray<BrainLogEntry> = Object.freeze([]);
  if (preference) {
    const slug = preference.id.startsWith("pref-")
      ? preference.id.slice("pref-".length)
      : preference.id.slice("ret-".length);
    const matchIds = new Set<string>([`pref-${slug}`, `ret-${slug}`]);
    const all = readAllLogEntries(vault);
    all_log_events = Object.freeze(
      all
        .filter((e) => matchPreferencePayload(e.body["preference"], matchIds))
        .toSorted(byTimestampAsc),
    );
  }

  return Object.freeze({
    signals: Object.freeze(signals),
    preference,
    all_log_events,
    readFrom,
  });
}

/**
 * Return every log entry across `Brain/log/*.md` whose `timestamp` is
 * `>= since` (inclusive lower bound — same semantics as the digest's
 * window). Entries are returned in chronological order. Malformed log
 * entries are silently skipped (their warnings are the doctor's
 * concern, not this surface's).
 */
export function queryByLogSince(vault: string, since: Date): ReadonlyArray<BrainLogEntry> {
  if (!(since instanceof Date) || Number.isNaN(since.getTime())) {
    throw new TypeError("queryByLogSince: `since` must be a valid Date");
  }
  const sinceIso = since.toISOString();
  const entries = readAllLogEntries(vault).filter((e) => e.timestamp >= sinceIso);
  entries.sort(byTimestampAsc);
  return Object.freeze(entries);
}

// ----- Internals ------------------------------------------------------------

/**
 * What may follow the prefix of an id: the alphabet validateSlug() enforces.
 * It is asked before a path is formed, so an id of a caller that holds
 * folder separators never names a file outside its folder.
 */
const SLUG_RE = /^[A-Za-z0-9._-]+$/;

/** A rule with the vault-relative page it was read from. */
interface ReadRule {
  readonly rule: BrainPreference | BrainRetired;
  readonly readFrom: string;
}

/**
 * The parse of the active or retired rule `id` names, which throws on a
 * damaged page and gives `null` for one that holds the id of another rule, or
 * `null` when the id names none that `view` shows.
 */
function ruleNamed(
  records: RecordReads,
  vault: string,
  id: string,
  view: ArtifactRefView,
): (() => ReadRule | null) | null {
  const active = id.startsWith("pref-");
  if (!active && !id.startsWith("ret-")) return null;
  const slug = id.slice(id.indexOf("-") + 1);
  if (!SLUG_RE.test(slug)) return null;
  const named = active ? records.memoryPageNamed(vault, "preferences", `${id}.md`) : null;
  // Also the fallback for an active id: the retired rule with the same slug.
  const page = named ?? records.memoryPageNamed(vault, "retired", `ret-${slug}.md`);
  if (page === null) return null;
  const readFrom = vaultRelative(page.path, vault);
  if (!view.visible(readFrom)) return null;
  return () => {
    const [meta] = page.read();
    const rule =
      named === null
        ? records.parseRetiredMeta(meta, page.path)
        : records.parsePreferenceMeta(meta, page.path);
    return holdsOtherRule(records, vault, page.path, rule.id) ? null : { rule, readFrom };
  };
}

/**
 * Whether the page at `path` declares, as its own, the id of a rule that has
 * another page. Such a page is not answered as a rule: the log is read for
 * both prefixes of the slug, so it would be served with the uses of the other.
 */
function holdsOtherRule(records: RecordReads, vault: string, path: string, id: string): boolean {
  if (basename(path, ".md") === id) return false;
  const slug = id.slice(id.indexOf("-") + 1);
  return [`pref-${slug}`, `ret-${slug}`].some((name) => {
    const page = pageNamed(records, vault, name);
    return page !== null && page.path !== path;
  });
}

/** The first page named `id`, in the order its folders are read, or `null`. */
function pageNamed(
  records: RecordReads,
  vault: string,
  id: string,
): ReturnType<RecordReads["memoryPageNamed"]> {
  if (!SLUG_RE.test(id)) return null;
  const folders: ReadonlyArray<MemoryFolder> = id.startsWith("sig-")
    ? SIGNAL_FOLDERS
    : [id.startsWith("ret-") ? "retired" : "preferences"];
  for (const folder of folders) {
    const page = records.memoryPageNamed(vault, folder, `${id}.md`);
    if (page !== null) return page;
  }
  return null;
}

/**
 * Does `view` show the memory read from `path`, which declares the id `id`?
 * The one judge of a page a topic was read from. Its answer gives both names,
 * so both are asked: the page that was read, and the first one named by the
 * id, which is another when a later folder holds a copy or when a page
 * declares the id of another. An id no page has withholds nothing.
 */
function pageShown(
  records: RecordReads,
  vault: string,
  view: ArtifactRefView,
  path: string,
  id: string,
): boolean {
  if (view.filtersNothing) return true;
  const named = pageNamed(records, vault, id);
  return [path, ...(named === null ? [] : [named.path])].every((each) =>
    view.visible(vaultRelative(each, vault)),
  );
}

/**
 * The signal `id` names, a corrected one left out. Its expiry is not asked.
 * The first folder that holds a page of that name decides, and `view` judges
 * that page by its path: a copy in a later folder answers nothing. A page that
 * holds another id than its name is not the signal asked for.
 */
function signalNamed(
  records: RecordReads,
  vault: string,
  id: string,
  view: ArtifactRefView,
): QueriedSignal | "unparseable" | null {
  const page = pageNamed(records, vault, id);
  if (page === null) return null;
  const readFrom = vaultRelative(page.path, vault);
  if (!view.visible(readFrom)) return null;
  try {
    const [meta, body] = page.read();
    if (isTombstoned(meta)) return null;
    const signal = records.parseSignalPage(meta, body, page.path);
    return signal.id === id ? { signal, readFrom } : null;
  } catch {
    return "unparseable";
  }
}

/**
 * A rule with its evidence out of `log`. The trail is keyed off the active
 * id (`pref-<slug>`): the log records `preference: [[pref-<slug>]]` even
 * after retirement.
 */
function withEvidence(
  { rule: preference, readFrom }: ReadRule,
  log: ReadonlyArray<BrainLogEntry>,
): QueryByPreferenceResult {
  const slug = preference.id.slice(preference.id.indexOf("-") + 1);
  const matchIds = new Set<string>([`pref-${slug}`, `ret-${slug}`]);
  const evidence = log
    .filter(
      (e) =>
        e.eventType === BRAIN_LOG_EVENT_KIND.applyEvidence &&
        matchPreferencePayload(e.body["preference"], matchIds),
    )
    .toSorted(byTimestampAsc);
  return Object.freeze({ preference, evidence: Object.freeze(evidence), readFrom });
}

/**
 * Read every log file under `Brain/log/`, parse it via {@link parseLogDay},
 * and concatenate the entries in chronological order (each file is
 * already in-order; we glue them by date prefix). Missing log directory
 * → empty array.
 */
export function readAllLogEntries(vault: string): BrainLogEntry[] {
  // Shard-aware (Memory Integrity Suite): dates from the single
  // discovery helper, entries merged across device shards.
  const out: BrainLogEntry[] = [];
  const log = logDayReader(vault);
  for (const date of log.dates) {
    const { entries } = log.day(date);
    for (const e of entries) out.push(e);
  }
  return out;
}

function collectSignals(
  records: RecordReads,
  vault: string,
  folder: MemoryFolder,
  topic: string,
  reach: ArtifactRefView,
): QueriedSignal[] {
  const out: QueriedSignal[] = [];
  for (const entry of records.memoryFolderPages(vault, folder, { regularFilesOnly: true })) {
    if (!entry.name.startsWith("sig-") || !entry.name.endsWith(".md")) {
      continue;
    }
    const path = entry.path;
    // Belief lifecycle suite (t_7d5a3589): a tombstoned signal is
    // excluded from recall.
    const [meta, body] = entry.read();
    if (isTombstoned(meta)) continue;
    let sig: BrainSignal;
    try {
      sig = records.parseSignalPage(meta, body, path);
    } catch {
      // Unit F, deliberately NOT converted: this catch does not swallow a
      // frontmatter read. `parseSignal` is the typed validator and its
      // throw is a real, reachable signal (missing required field, bad
      // status/folder pairing) that `o2b brain doctor` already reports as
      // an ERROR against this exact path. Emitting a degradation notice
      // here would duplicate an existing finding at a lower severity.
      // The line-level drops underneath it are reported by the doctor's
      // Brain sweep - see src/core/vault.ts.
      continue;
    }
    if (sig.topic === topic && pageShown(records, vault, reach, path, sig.id)) {
      out.push({ signal: sig, readFrom: vaultRelative(path, vault) });
    }
  }
  return out;
}

/**
 * Matches on RAW topic bytes, deliberately and not yet reconciled with the
 * consolidation path: the dream pass resolves a topic through the folded
 * `topicKey`, so a caller asking for `Api-Key` finds nothing here while the
 * pass would treat it as the rule on `api-key`. Folding this lookup changes
 * which record a read returns - a recall-path behaviour change with its own
 * blast radius - so it is named rather than smuggled into a fix. The
 * condition is findable meanwhile: `o2b brain doctor` reports
 * `topic-key-collision` for preferences whose topics fold together.
 */
function findPreferenceForTopic(
  records: RecordReads,
  vault: string,
  folder: "preferences" | "retired",
  topic: string,
  view: ArtifactRefView,
  isLive: (rule: BrainPreference | BrainRetired) => boolean,
): ReadRule | null {
  const prefix = folder === "preferences" ? "pref-" : "ret-";
  // Sort by filename so the "first match" is deterministic across runs
  // and filesystems. `readdirSync` order is platform-dependent (it is
  // explicitly unspecified by POSIX and by Node) — without an explicit
  // sort, two preferences with the same topic could be returned in
  // different orders on different machines.
  const entries = records
    .memoryFolderPages(vault, folder, { regularFilesOnly: true })
    .toSorted((a, b) => a.name.localeCompare(b.name));
  // The serve-with-correction chain index, built on the first
  // pointer-bearing record and reused for the rest of the walk: a vault
  // whose records carry no pointer never pays for it.
  let chainLookup: ChainLookup | null = null;
  for (const entry of entries) {
    if (!entry.name.startsWith(prefix) || !entry.name.endsWith(".md")) {
      continue;
    }
    const path = entry.path;
    // Belief lifecycle suite (t_7d5a3589): a tombstoned entry is excluded
    // from recall while remaining on disk for audit.
    const [meta] = entry.read();
    if (isTombstoned(meta)) continue;
    try {
      const parsed =
        folder === "preferences"
          ? records.parsePreferenceMeta(meta, path)
          : records.parseRetiredMeta(meta, path);
      // Skipped, not returned-then-dropped: see `ownerScope` on
      // {@link QueryByTopicOptions}.
      if (
        parsed.topic === topic &&
        pageShown(records, vault, view, path, parsed.id) &&
        !holdsOtherRule(records, vault, path, parsed.id)
      ) {
        // Serve-with-correction coupling (truth-correctable-time-aware,
        // contract item 3): a record whose frontmatter declares a
        // successor but which survived the tombstone filter - the
        // serveable-retired regime the correct verb's validity-close
        // writes - is recallable by topic only beside its resolved,
        // readable chain-tip correction, and is skipped fail-closed
        // otherwise. A record with no pointer is not in the predicate's
        // regime and keeps today's behavior.
        const pointer = meta[SUPERSEDED_BY_KEY];
        if (typeof pointer === "string" && pointer.trim() !== "") {
          chainLookup ??= records.buildChainLookup(vault, (rel) => view.visible(rel));
          const verdict = chainVerdict(
            vaultRelative(path, vault),
            resolveChainTip(pointer, chainLookup),
          );
          if (verdict.action === "drop") continue;
        }
        // Asked last: only a rule that would be served leaves its topic lapsed.
        if (!isLive(parsed)) continue;
        return { rule: parsed, readFrom: vaultRelative(path, vault) };
      }
    } catch {
      // Unit F, deliberately NOT converted - same reasoning as
      // collectSignals above: `parsePreference` / `parseRetired` throw on
      // typed validation, which the doctor already reports as an error
      // against this path. Not a swallowed frontmatter read.
      continue;
    }
  }
  return null;
}

/**
 * The `preference` payload field of an `apply-evidence` (or `promote`,
 * `retire`, …) log entry is typically a wikilink (`[[pref-foo]]`) but
 * we tolerate the bare id form and even a sub-path/alias suffix. Strip
 * brackets, drop everything after `|` or `#`, then compare against the
 * caller's set of allowed ids.
 */
function matchPreferencePayload(
  payload: string | ReadonlyArray<string> | undefined,
  matchIds: ReadonlySet<string>,
): boolean {
  if (payload === undefined) return false;
  const values = Array.isArray(payload) ? payload : [payload as string];
  for (const v of values) {
    const id = normaliseWikilinkTarget(v);
    if (id && matchIds.has(id)) return true;
  }
  return false;
}

function byTimestampAsc(a: BrainLogEntry, b: BrainLogEntry): number {
  return a.timestamp.localeCompare(b.timestamp);
}
