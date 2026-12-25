/**
 * Orphan-observation repair lane (t_6cc80627): detach dangling
 * `session_ref` values from observation signals, keeping the observation.
 *
 * The memory-graph repair lane (`repair-lane.ts`) writes ADDITIVE edges;
 * this lane's act looks destructive by contrast, which is exactly why it
 * inherits the whole discipline rather than part of it:
 *
 *   - dry-run is the DEFAULT and writes nothing - the report is the plan;
 *   - apply requires the exact confirmation phrase, checked before any
 *     scan runs, so a refused apply is a pure refusal;
 *   - a hard per-run write cap stops a run, because a repair loop that
 *     never stops is a bug with write access;
 *   - the vault-identity assertion fronts every write;
 *   - a rescan after apply converges to zero writes: the reference is
 *     gone from the frontmatter, so the second scan finds no finding.
 *
 * The one thing it does NOT do is delete. The detach removes the
 * `session_ref` key from the signal's frontmatter; the observation body,
 * its topic, and every other field are byte-identical, and the detached
 * value is quoted in the decision so the change is auditable and
 * recoverable by hand.
 *
 * ## Fail-closed on a partial store
 *
 * The lane resolves every candidate against the sessions/continuity
 * store first. A store that could not be read completely makes the id
 * set partial, and a partial set resolves nothing - so the lane REFUSES
 * rather than repair on a guess. The same holds for a signals subtree
 * the scan could not read. This is the narrower gate the design asks
 * for: an edge lane that mis-resolves writes a skip, a detach lane that
 * mis-resolves strips provenance.
 *
 * ## Never reachable from the doctor
 *
 * `runDoctor` reports orphans and carries the repair command on the
 * issue's `fix` field; this module is imported by the CLI verb only. A
 * scan-only pass and a write path share the detector
 * (`scanOrphanedSessionRefs`), never the invocation.
 */

import { acquireLockSync } from "../sync-lockfile.ts";
import {
  editFrontmatterText,
  FrontmatterEditError,
  parseFrontmatterText,
  readPageForEdit,
  writeEditedPage,
} from "../../vault.ts";
import { closedToWriters, vaultRelative } from "../../path-safety.ts";
import { assertVaultIdentityForWrite } from "../vault-identity.ts";
import type { RulesSignalsGroup } from "../../rules/index.ts";
import {
  collectKnownSessionIds,
  ORPHAN_SESSION_CONSEQUENCE,
  ORPHAN_SESSION_SITE,
  scanOrphanedSessionRefs,
  SESSION_REF_MEMBERS,
  signalFoldGap,
  type SessionLogSnapshot,
  type SessionRefPolicy,
} from "./session-refs.ts";
import type { NotesRecordReadsGroup } from "../notes/index.ts";
import { isoDateAt, requirePolicyOperations } from "../../paths/index.ts";
import { readStoreEntities } from "../../store/read/store-entities.ts";
import type { SweptPath, UncertainEntry } from "../../integrity/index.ts";

/** Exact phrase an apply must supply as confirmation. */
export const ORPHAN_REPAIR_CONFIRM_PHRASE = "apply orphan repair";

/** Hard cap on signals detached in a single run. */
export const ORPHAN_REPAIR_WRITE_CAP = 25;

/** Raised when an apply is requested without the exact confirmation phrase. */
export class OrphanRepairConfirmationError extends Error {
  constructor() {
    super(
      `orphan repair requires the exact confirmation phrase: ${JSON.stringify(
        ORPHAN_REPAIR_CONFIRM_PHRASE,
      )}`,
    );
    this.name = "OrphanRepairConfirmationError";
  }
}

/** Raised when the store could not be read completely enough to act on. */
export class OrphanRepairStoreUnreadableError extends Error {
  constructor(detail: string) {
    super(
      `the session store could not be read completely, so no orphan statement is trustworthy: ` +
        `${detail}. Nothing was detached`,
    );
    this.name = "OrphanRepairStoreUnreadableError";
  }
}

/** What the lane decided about one finding. */
export type OrphanRepairAction =
  | "detach"
  | "skip-cap"
  | "skip-changed"
  | "skip-locked"
  | "skip-incomplete"
  /** The page cannot be read or changed without losing something; it is left as it is. */
  | "skip-unsafe";

export interface OrphanRepairDecision {
  /** Vault-relative path of the signal file. */
  readonly path: string;
  /** The dangling reference, verbatim, for audit and manual recovery. */
  readonly session_ref: string;
  readonly action: OrphanRepairAction;
}

export interface OrphanRepairReport {
  readonly mode: "dry-run" | "apply";
  /** Count of references detached (or, in dry-run, that would be). */
  readonly detached: number;
  readonly decisions: readonly OrphanRepairDecision[];
}

/** The writer of a signal lifecycle record a store detach takes from its caller. */
export type SignalStatePolicy = Pick<RulesSignalsGroup, "routeSignalState">;

/** What the lane reads and writes through its caller's operations. */
export type OrphanRepairPolicy = SessionRefPolicy &
  SignalStatePolicy &
  Pick<NotesRecordReadsGroup, "readLogSnapshot">;

/** The members of {@link OrphanRepairPolicy}, asserted before any read or write. */
export const ORPHAN_REPAIR_MEMBERS = Object.freeze([
  ...SESSION_REF_MEMBERS,
  "routeSignalState",
  "readLogSnapshot",
] as const satisfies ReadonlyArray<keyof OrphanRepairPolicy>);

export interface OrphanRepairOptions {
  /** The log and signal operations the lane takes from its caller. */
  readonly policy: OrphanRepairPolicy;
  /** Observation instant in Unix milliseconds. */
  readonly nowMs: number;
  /** Apply the writes. Default false (dry-run). */
  readonly apply?: boolean;
  /** Exact confirmation phrase; required when `apply` is true. */
  readonly confirm?: string;
  /** Per-run cap override. Defaults to {@link ORPHAN_REPAIR_WRITE_CAP}. */
  readonly writeCap?: number;
}

function readLogEntries(
  vault: string,
  swept: SweptPath,
  policy: Pick<OrphanRepairPolicy, "readLogSnapshot">,
): SessionLogSnapshot {
  const snapshot = policy.readLogSnapshot(vault, swept);
  return {
    entries: snapshot.records.flatMap((record) => record.entries),
    unreadableDays: snapshot.unreadableDays,
    readFailures: swept.uncertain,
  };
}

/** What the repair's own signal sweep reports an unreadable path under. */
const REPAIR_SITE = "brain.orphan-repair";

/**
 * Run the lane over the vault's signals. Scans once, orders the findings
 * deterministically, and - only on a confirmed apply - detaches each one
 * until the cap stops the run.
 */
export function runOrphanRepair(vault: string, opts: OrphanRepairOptions): OrphanRepairReport {
  requirePolicyOperations(opts?.policy, ORPHAN_REPAIR_MEMBERS, "runOrphanRepair");
  const { policy } = opts;
  const apply = opts.apply === true;
  if (apply && opts.confirm !== ORPHAN_REPAIR_CONFIRM_PHRASE) {
    throw new OrphanRepairConfirmationError();
  }
  // Vault-identity write guard (context-integrity-gates, Unit J).
  // A dry run reports decisions and writes nothing.
  if (apply) assertVaultIdentityForWrite(vault);
  // The observation instant is checked before the log is read.
  isoDateAt({ nowMs: opts.nowMs });

  const logUncertain: UncertainEntry[] = [];
  const logSwept: SweptPath = {
    site: ORPHAN_SESSION_SITE,
    consequence: ORPHAN_SESSION_CONSEQUENCE,
    uncertain: logUncertain,
  };
  const logSnapshot = readLogEntries(vault, logSwept, policy);
  const universe = collectKnownSessionIds(vault, logSnapshot, opts.nowMs);
  if (!universe.complete) {
    throw new OrphanRepairStoreUnreadableError(
      universe.uncertain.map((entry) => entry.message).join("; ") ||
        "a resolution surface reported itself unreadable",
    );
  }

  const uncertain: UncertainEntry[] = [];
  const swept: SweptPath = {
    site: REPAIR_SITE,
    consequence:
      "signals in it were not scanned, so their session_ref values were not resolved and none " +
      "of them will be detached this run",
    uncertain,
  };
  const findings = [...scanOrphanedSessionRefs(vault, universe, swept, policy)].toSorted((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  if (uncertain.length > 0) {
    // A subtree the scan could not read makes the finding set partial in
    // exactly the way the docblock refuses to act on.
    throw new OrphanRepairStoreUnreadableError(uncertain.map((entry) => entry.message).join("; "));
  }

  const cap = Math.max(0, Math.floor(opts.writeCap ?? ORPHAN_REPAIR_WRITE_CAP));
  const decisions: OrphanRepairDecision[] = [];
  let detached = 0;
  for (const finding of findings) {
    const decision: Omit<OrphanRepairDecision, "action"> = {
      path: vaultRelative(finding.path, vault),
      session_ref: finding.session_ref,
    };
    if (detached >= cap) {
      decisions.push({ ...decision, action: "skip-cap" });
      continue;
    }
    if (finding.id === undefined && closedToWriters(vault, finding.path)) {
      decisions.push({ ...decision, action: "skip-unsafe" });
      continue;
    }
    const outcome =
      finding.id === undefined
        ? apply
          ? detachSessionRef(finding.path, finding.session_ref)
          : planDetach(finding.path, finding.session_ref)
        : apply
          ? detachStoreSessionRef(vault, finding.id, finding.session_ref, policy)
          : "detached";
    if (outcome !== "detached") {
      decisions.push({ ...decision, action: outcome });
      continue;
    }
    detached += 1;
    decisions.push({ ...decision, action: "detach" });
  }

  return {
    mode: apply ? "apply" : "dry-run",
    detached,
    decisions: Object.freeze(decisions),
  };
}

/**
 * Remove the `session_ref` key from a signal's frontmatter, atomically,
 * keeping the body and every other field - but only while the key still
 * holds `expected`, the value the scan resolved and the decision quotes.
 * The read, the compare and the write run under the signal's per-file
 * lock, the one every other repair of a Brain record takes, so no writer
 * can change the file in between. A contended lock is `skip-locked`
 * (left for a later run); a reference rewritten since the scan was never
 * judged, so it is `skip-changed`; a key already gone (a concurrent
 * repair did the work) is not a write either.
 */
export function detachSessionRef(
  absPath: string,
  expected: string,
): "detached" | "skip-changed" | "skip-locked" | "skip-unsafe" {
  let handle: ReturnType<typeof acquireLockSync>;
  try {
    handle = acquireLockSync(absPath);
  } catch {
    return "skip-locked";
  }
  try {
    return planDetach(absPath, expected, (raw, next) => writeEditedPage(absPath, raw, next));
  } finally {
    handle.release();
  }
}

/** What a detach of the page at `absPath` comes to; `write` gets the page as read and as changed. */
function planDetach(
  absPath: string,
  expected: string,
  write?: (raw: string, next: string) => void,
): "detached" | "skip-changed" | "skip-unsafe" {
  try {
    const raw = readPageForEdit(absPath);
    const current = parseFrontmatterText(raw)[0]["session_ref"];
    if (current === undefined) return "detached";
    if (current !== expected) return "skip-changed";
    const next = editFrontmatterText(raw, { session_ref: null });
    write?.(raw, next);
    return "detached";
  } catch (err) {
    // The page cannot be changed without losing something: left as it is.
    if (err instanceof FrontmatterEditError) return "skip-unsafe";
    throw err;
  }
}

/**
 * The store-only form of {@link detachSessionRef}: the signal is a store
 * record (design D14 item 1), so the detach is one `signal-state` record
 * removing the `session_ref` field (`null` removes a field in the signal
 * fold), the body and every other field untouched, and nothing under
 * `Brain/` is written. The same compare as the file form runs against the
 * fold first: a reference rewritten since the scan is `skip-changed`, a
 * reference already gone is not a write. The compare and the completeness
 * check run on one read of the fold: while that read may miss a signal
 * lifecycle record (an events shard unreadable or gone, a body still a
 * pending blob), the reference it shows may be stale, so the signal is
 * `skip-incomplete` and nothing is written.
 */
export function detachStoreSessionRef(
  vault: string,
  id: string,
  expected: string,
  policy: SignalStatePolicy,
): "detached" | "skip-changed" | "skip-incomplete" {
  requirePolicyOperations(policy, ["routeSignalState"], "detachStoreSessionRef");
  const entities = readStoreEntities();
  if (entities === null || signalFoldGap(entities) !== null) return "skip-incomplete";
  const current = entities.signals.get(id)?.frontmatter["session_ref"];
  if (current === undefined) return "detached";
  if (typeof current !== "string" || current.trim() !== expected) return "skip-changed";
  policy.routeSignalState({
    vault,
    id,
    fields: { session_ref: null },
    legacy: () => {
      throw new Error(`signal ${id} is a store record, but this machine writes the legacy tree`);
    },
  });
  return "detached";
}
