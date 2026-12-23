/**
 * Session references of observations, resolved (t_6cc80627).
 *
 * An observation signal carries `session_ref` - the portable session
 * coordinates the capture writer (`session:<id>#<event>`) and the import
 * writer (`<transcript basename>#<turn>`) stamp. The predicates here
 * resolve the ref against the two halves of the sessions/continuity
 * store, for both halves of the answer: the read-only doctor check
 * (`src/core/brain/doctor/orphan-session-check.ts`) and the repair verb
 * that detaches a dangling reference
 * (`src/core/brain/link-graph/orphan-repair.ts`). Both take the one
 * definition here, and neither imports the other.
 *
 * ## What resolves
 *
 * A ref's identity half (everything before the first `#`, with the
 * writer's `session:` prefix dropped) is resolved against:
 *
 *   - the continuity ledger, whose records carry `session_id` in their
 *     payload - the surface both writers also stamp; and
 *   - the Brain log's `session-lifecycle` events, whose body carries the
 *     session id of a captured host session.
 *
 * An imported transcript ref (`<transcript basename>#<turn>`, the only
 * writer form with a turn half and no `session:` prefix) is NOT judged.
 * Its parent is a transcript file outside the vault, and the import
 * leaves no record it is guaranteed to keep: the resume checkpoint is
 * cleared when the file drains, and the recall, skill-invocation and
 * dedup records are each conditional. A missing record therefore proves
 * nothing about such a ref, and a repair run on that report would strip
 * valid provenance. The capture form (`session:<id>#<event>`) and the
 * extract-signals form (the bare raw-turn session id, whose turns live
 * in the continuity ledger) are judged.
 *
 * `session:unknown` is the capture writer's stand-in for a payload that
 * named no session at all. It is a statement that there was no session,
 * not a pointer to a missing one, so it resolves by vocabulary: detaching
 * it would erase the honesty rather than repair a dangle.
 *
 * ## What may never be judged
 *
 * A resolution surface that could not be read is not an empty one.
 * Reading it as empty would name every observation an orphan, and a
 * repair run on that report would strip provenance off healthy signals -
 * so an incomplete universe names what it could not read in its
 * `uncertain` list and resolves nothing. The same holds for the signals
 * subtree itself: an unreadable directory is swept uncertainty (the
 * shared `vault-walk-entry-skipped` code), never silence.
 *
 * Signal files that fail to parse are skipped: the record check already
 * reports them under `signal-invalid`, and saying it twice says nothing
 * new.
 */

import { join } from "node:path";

import {
  readSweptDir,
  reportSweptFailure,
  reportSweptSkip,
  SWEEP_ORIGIN,
  type SweptPath,
  type UncertainEntry,
} from "../../integrity/index.ts";
import { readLogEventsReport } from "../../store/read/log-events.ts";
import { memoryFoldGap, memorySource } from "../../store/read/memory-ids.ts";
import type { StoreEntities } from "../../store/read/store-entities.ts";
import { isStoreOnly } from "../../store/store-only.ts";
import { continuityLogDir, listContinuityRecords } from "../../audit/continuity/store.ts";
import { CONTINUITY_SESSION_ID_KEY } from "../../audit/continuity/types.ts";
import type { BrainLogEntry } from "../log.ts";
import type { RulesPagesGroup, RulesSignalsGroup } from "../../rules/index.ts";
import type { UnreadableLogDay } from "../notes/index.ts";
import { brainDirs } from "../paths.ts";
import { isoDateAt, requirePolicyOperations } from "../../paths/index.ts";
import { BRAIN_LOG_EVENT_KIND } from "../types.ts";

/** Subsystem name the resolution sweeps report an unreadable path under. */
export const ORPHAN_SESSION_SITE = "brain.doctor.orphanSession";

/** What the resolution sweeps can no longer claim for a path they could not read. */
export const ORPHAN_SESSION_CONSEQUENCE =
  "session_ref values could not be resolved against it, so no orphan statement about them is trustworthy";

/** The capture writer's stand-in identity for a payload that named no session. */
const NO_SESSION_STAND_IN = "unknown";

/** Filename prefix of a signal file; every walked record carries it. */
const SIGNAL_FILE_PREFIX = "sig-";

/** The two halves of a `session_ref`, split the way both writers spell it. */
export interface ParsedSessionRef {
  /**
   * Everything before the first `#`, with the `session:` prefix the
   * capture writer puts on dropped. Empty only for a ref that never
   * named an identity at all.
   */
  readonly identity: string;
  /** The turn or event half, when the ref carried one. */
  readonly turn: string | null;
}

export function parseSessionRef(ref: string): ParsedSessionRef {
  const hash = ref.indexOf("#");
  const identityRaw = hash === -1 ? ref : ref.slice(0, hash);
  const turn = hash === -1 ? null : ref.slice(hash + 1);
  const identity = (
    identityRaw.startsWith("session:") ? identityRaw.slice("session:".length) : identityRaw
  ).trim();
  return { identity, turn: turn !== null && turn.trim().length > 0 ? turn.trim() : null };
}

/**
 * True for the import writer's `<transcript basename>#<turn>` form: a
 * turn half and no `session:` prefix. See the module docblock for why
 * such a ref is never judged.
 */
export function isImportedTranscriptRef(ref: string): boolean {
  const trimmed = ref.trim();
  return !trimmed.startsWith("session:") && parseSessionRef(trimmed).turn !== null;
}

/**
 * The session-id universe one vault's store holds.
 *
 * `complete` is the load-bearing half: a surface that could not be read
 * makes the set PARTIAL, and a partial universe resolves nothing - every
 * judgement taken from it would be a guess dressed as a finding. What
 * could not be read is named in `uncertain` (the shared swept-path
 * shape) so the caller reports the gap rather than inferring it.
 */
export interface SessionUniverse {
  readonly ids: ReadonlySet<string>;
  /** False when a surface could not be read; `uncertain` names it unless it is withheld. */
  readonly complete: boolean;
  readonly uncertain: ReadonlyArray<UncertainEntry>;
}

/**
 * The pass's pre-parsed log snapshot, as the doctor context carries it:
 * the entries it read and the days it could not.
 */
export interface SessionLogSnapshot {
  readonly entries: ReadonlyArray<BrainLogEntry>;
  readonly unreadableDays: ReadonlyArray<UnreadableLogDay>;
  /**
   * What the caller's own log walk reported unreadable, in the shape of
   * this sweep. Each entry makes the universe partial and is named in
   * `uncertain` after the continuity ledger and before the log days.
   */
  readonly readFailures?: ReadonlyArray<UncertainEntry>;
}

/** Who the answer is for. */
export interface SessionRefReach {
  /**
   * Below local reach: a gap that lies in the `private` partition alone
   * still leaves every reference unjudged, and is not reported.
   */
  readonly withholdPrivate?: boolean;
}

/**
 * Read both resolution surfaces.
 *
 * `logSnapshot` is the caller's pre-parsed log snapshot. A log day that
 * could not be read makes the universe partial, exactly like an
 * unreadable directory: the session whose lifecycle lived in it would
 * otherwise read as an orphan. `nowMs` is the observation instant: the
 * store-only lifecycle read ends on its UTC day, inclusive, and an
 * instant that is not a finite number throws before any surface is read.
 */
export function collectKnownSessionIds(
  vault: string,
  logSnapshot: SessionLogSnapshot,
  nowMs: number,
  reach: SessionRefReach = {},
): SessionUniverse {
  // The inclusive last day of the store-only lifecycle read; an instant
  // that is not a finite number refuses here, before any surface is read.
  const throughDay = isoDateAt({ nowMs });
  const uncertain: UncertainEntry[] = [];
  const swept: SweptPath = {
    site: ORPHAN_SESSION_SITE,
    consequence: ORPHAN_SESSION_CONSEQUENCE,
    uncertain,
  };
  // The stand-in is vocabulary, not a session: see the module docblock.
  const ids = new Set<string>([NO_SESSION_STAND_IN]);
  let complete = true;
  // The listing is probed through the swept reader, NOT through
  // `listShardedFiles`' own `existsSync` gate: that gate answers false
  // for a permission denial exactly as it does for an absent directory,
  // and a denial read as "no continuity records" would name every
  // observation an orphan.
  const before = uncertain.length;
  // A store-only machine (design D14 item 1) holds its continuity records
  // and lifecycle events in the store, so the legacy directory says
  // nothing about which sessions exist; both are read through the store.
  const storeOnly = isStoreOnly({ vault });
  const continuityEntries = storeOnly
    ? []
    : readSweptDir(continuityLogDir(vault), swept, SWEEP_ORIGIN.root);
  if (continuityEntries !== null) {
    try {
      for (const record of listContinuityRecords(vault)) {
        const sid = record.payload[CONTINUITY_SESSION_ID_KEY];
        if (typeof sid === "string" && sid.trim().length > 0) ids.add(sid.trim());
      }
    } catch (err) {
      reportSweptFailure(
        continuityLogDir(vault),
        "continuity ledger read failed",
        err,
        swept,
        SWEEP_ORIGIN.root,
      );
    }
  }
  for (const failure of logSnapshot.readFailures ?? []) uncertain.push(failure);
  for (const day of logSnapshot.unreadableDays) {
    reportSweptSkip(
      join(brainDirs(vault).log, day.date),
      `log day ${day.date} could not be read: ${day.detail}`,
      swept,
    );
  }
  const stored = storeOnly
    ? readStoreLifecycleEvents(vault, swept, throughDay, reach.withholdPrivate === true)
    : NO_STORE_EVENTS;
  if (stored.withheldGap) complete = false;
  for (const entry of [...logSnapshot.entries, ...stored.entries]) {
    if (entry.eventType !== BRAIN_LOG_EVENT_KIND.sessionLifecycle) continue;
    const sid = entry.body["session_id"];
    if (typeof sid === "string" && sid.trim().length > 0) ids.add(sid.trim());
  }
  if (uncertain.length > before) complete = false;
  return { ids, complete, uncertain };
}

const LIFECYCLE_EVENTS: ReadonlySet<string> = new Set([BRAIN_LOG_EVENT_KIND.sessionLifecycle]);

/** The lifecycle events of the store, and whether a gap in them is withheld from the caller. */
interface StoreLifecycleEvents {
  readonly entries: ReadonlyArray<BrainLogEntry>;
  readonly withheldGap: boolean;
}

const NO_STORE_EVENTS: StoreLifecycleEvents = Object.freeze({
  entries: Object.freeze([]),
  withheldGap: false,
});

const isPrivateShard = (shard: string): boolean => shard.startsWith("private/");

/**
 * Every lifecycle event of the store, for a store-only machine; a failed
 * read is reported, not silent. `withholdPrivate` names `shared` shards only.
 */
function readStoreLifecycleEvents(
  vault: string,
  swept: SweptPath,
  throughDay: string,
  withholdPrivate: boolean,
): StoreLifecycleEvents {
  try {
    // Only the lifecycle events, the one type the sweep reads: a store
    // log holds every event the store ever recorded.
    const read = readLogEventsReport(
      { from: STORE_LOG_EPOCH, to: throughDay },
      { vault },
      { eventTypes: LIFECYCLE_EVENTS },
    );
    // A shard that could not be read may hold the lifecycle event that
    // closes a session: report the gap rather than call a live one orphaned.
    const named = withholdPrivate
      ? read.unreadable.filter((shard) => !isPrivateShard(shard))
      : read.unreadable;
    if (named.length > 0) {
      throw new Error(`store log shards could not be read: ${named.join(", ")}`);
    }
    return { entries: read.entries, withheldGap: read.unreadable.length > 0 };
  } catch (err) {
    reportSweptFailure(STORE_LOG_SITE, "store log read failed", err, swept, SWEEP_ORIGIN.root);
    return NO_STORE_EVENTS;
  }
}

/** The first day a store log read covers: the whole stream. */
const STORE_LOG_EPOCH = "1970-01-01";

/** The name a failed store log read is reported under. */
const STORE_LOG_SITE = "store:log";

/** The signal readers the scan takes from its caller, one per storage mode. */
export type SessionRefPolicy = Pick<RulesPagesGroup, "storeMemoryRead"> &
  Pick<RulesSignalsGroup, "parseSignal">;

/** The members of {@link SessionRefPolicy}, asserted before any read. */
export const SESSION_REF_MEMBERS = Object.freeze([
  "storeMemoryRead",
  "parseSignal",
] as const satisfies ReadonlyArray<keyof SessionRefPolicy>);

/** The orphan scan and the signal readers it takes, as a synchronous caller receives them. */
export interface OrphanSessionPort extends SessionRefPolicy {
  readonly ORPHAN_SESSION_SITE: typeof ORPHAN_SESSION_SITE;
  readonly collectKnownSessionIds: typeof collectKnownSessionIds;
  readonly scanOrphanedSessionRefs: typeof scanOrphanedSessionRefs;
}

/** One observation whose parent session could not be found. */
export interface OrphanFinding {
  /**
   * Vault-absolute path of the signal file; on a store-only machine the
   * path its page would have (the signal is a store record there).
   */
  readonly path: string;
  /**
   * The signal's id when the signal is a store record (a store-only
   * machine): the repair detaches the reference with a `signal-state`
   * record of that id, never a file write. Absent for a legacy file.
   */
  readonly id?: string;
  /** The dangling value, verbatim - the repair's decision quotes it. */
  readonly session_ref: string;
  readonly identity: string;
}

/**
 * Walk the signal store and resolve every `session_ref` against
 * `universe`. Unreadable signal directories report through `swept`;
 * unparseable signal files are skipped (the record check owns them).
 */
export function scanOrphanedSessionRefs(
  vault: string,
  universe: SessionUniverse,
  swept: SweptPath,
  policy: SessionRefPolicy,
  reach: SessionRefReach = {},
): ReadonlyArray<OrphanFinding> {
  // Asserted here, before the reads below: each of them answers a failed
  // read by skipping a signal or by naming an uncertainty.
  requirePolicyOperations(policy, SESSION_REF_MEMBERS, "scanOrphanedSessionRefs");
  const source = memorySource(vault);
  if (source !== "legacy") {
    return scanStoreSignals(vault, source, universe, swept, policy, reach.withholdPrivate === true);
  }
  const dirs = brainDirs(vault);
  const findings: OrphanFinding[] = [];
  for (const dir of [dirs.inbox, dirs.processed, dirs.archived]) {
    const entries = readSweptDir(dir, swept, SWEEP_ORIGIN.root);
    if (entries === null) continue;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!entry.name.endsWith(".md") || !entry.name.startsWith(SIGNAL_FILE_PREFIX)) continue;
      const path = join(dir, entry.name);
      let sig;
      try {
        sig = policy.parseSignal(path);
      } catch {
        // Parse failures are `signal-invalid`'s findings, not this
        // check's; a file with no readable frontmatter has no ref to
        // resolve either way.
        continue;
      }
      const ref = sig.session_ref;
      if (ref === undefined) continue;
      if (isImportedTranscriptRef(ref)) continue;
      const { identity } = parseSessionRef(ref);
      if (universe.ids.has(identity)) continue;
      findings.push({ path, session_ref: ref, identity });
    }
  }
  return findings;
}

/** The inbox folders whose signals the scan judges, in both modes. */
const SIGNAL_FOLDERS = ["inbox", "processed", "archived"] as const;

/** Where a store that could not be read is reported. */
const STORE_SIGNALS_SITE = "store:signals";

/**
 * A store-only machine (design D14 item 1): the signals are records of
 * the store's signal fold, rebuilt as the pages of the three inbox
 * folders, so the scan judges those (the legacy folders are absent or
 * stale there). A store this machine cannot open is reported as swept
 * uncertainty, never read as "no observations".
 */
function scanStoreSignals(
  vault: string,
  source: "store" | "none",
  universe: SessionUniverse,
  swept: SweptPath,
  policy: SessionRefPolicy,
  withholdPrivate: boolean,
): ReadonlyArray<OrphanFinding> {
  if (source === "none") {
    reportSweptFailure(
      STORE_SIGNALS_SITE,
      "store signal read failed",
      new Error("this machine reads the brain store, and no store could be opened"),
      swept,
      SWEEP_ORIGIN.root,
    );
    return [];
  }
  // One read of the signal fold, judged whole on that same read: a
  // signal lifecycle record it could not read (an events shard unreadable
  // or gone, a body still a pending blob) may be the one that relinked or
  // already detached a reference, so while one is missing no reference is
  // known to dangle. The scan answers an uncertainty and a repair writes
  // nothing (design D14, fail closed).
  let read;
  try {
    read = policy.storeMemoryRead(vault, SIGNAL_FOLDERS);
  } catch (err) {
    reportSweptFailure(
      STORE_SIGNALS_SITE,
      "store signal read failed",
      err,
      swept,
      SWEEP_ORIGIN.root,
    );
    return [];
  }
  const gap =
    read === null
      ? "this machine reads the brain store, and no store could be opened"
      : signalFoldGap(read.entities);
  if (withholdPrivate && gap !== null && read !== null && !sharedFoldGap(read.entities)) return [];
  if (gap !== null || read === null) {
    reportSweptFailure(
      STORE_SIGNALS_SITE,
      "store signal read incomplete",
      new Error(
        withholdPrivate && read !== null
          ? "records of the shared partition could not be read"
          : (gap ?? "no store read"),
      ),
      swept,
      SWEEP_ORIGIN.root,
    );
    return [];
  }
  const findings: OrphanFinding[] = [];
  for (const page of read.pages) {
    if (page.kind !== "signal") continue;
    const raw = page.meta["session_ref"];
    if (typeof raw !== "string" || raw.trim() === "") continue;
    const ref = raw.trim();
    if (isImportedTranscriptRef(ref)) continue;
    const { identity } = parseSessionRef(ref);
    if (universe.ids.has(identity)) continue;
    // The store keys a signal by the id it carries, which the page
    // name need not be (a migrated page named by date and slug).
    const id =
      typeof page.meta["id"] === "string" && page.meta["id"] !== "" ? page.meta["id"] : page.id;
    findings.push({ path: page.path, id, session_ref: ref, identity });
  }
  return findings;
}

/**
 * Why the signal fold of `entities` may miss a lifecycle record, or `null`
 * when that read is whole. Judged on the read a decision is made on.
 */
export function signalFoldGap(entities: StoreEntities): string | null {
  return memoryFoldGap(entities);
}

/** Whether the gap of `entities` lies, at least in part, in the `shared` partition. */
function sharedFoldGap(entities: StoreEntities): boolean {
  return [...entities.unreadable, ...entities.pendingBlobs].some((at) => !isPrivateShard(at));
}
