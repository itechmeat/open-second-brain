/**
 * Guarded repair driver (Source pipeline integrity suite, O2,
 * t_bd6cc4cb).
 *
 * An issue class carries its own next-command hint and, when a safe
 * deterministic repair exists, its fixer. The hints, the signal shape,
 * the codes and the consent and naming contracts are portable facts and
 * live below this driver in `policy/signals/` (the `DIAGNOSTIC_SIGNALS`
 * registry of `policy/signals/registry.ts`), so a reader of a hint never
 * loads the repair driver and no downstream formatter - not the repair
 * preview, not the O3 operator snapshot - hardcodes a command string.
 * Detection stays in its existing home: `doctor.ts` produces the issue
 * stream and this module keys off it, never re-implementing a lint.
 *
 * Repair contract:
 *   - `doctor.ts` (plain / `--strict`) is read-only and byte-identical;
 *     nothing here runs unless the operator opts in with `--repair`.
 *   - `planRepair` is a pure read: it previews what `--apply` would do,
 *     DERIVED FROM the doctor's findings rather than from a scan of its
 *     own (no-dead-ends, task 9). Each fixer receives exactly the
 *     findings carrying the doctor code it covers. Neither fixer keeps a
 *     private detector: the doctor reports `dangling-workrun` from the
 *     same scan the WAL fixer used to run, and `broken-wikilink` is a
 *     superset of the orphaned-reference population.
 *   - `applyRepair({ dryRun: true })` is the preview surface (writes
 *     nothing); `{ dryRun: false }` performs the fixes and appends ONE
 *     typed `doctor-repair` event per applied fix.
 *   - Every fixer is safe, deterministic, and idempotent: a second apply
 *     finds nothing to do and writes nothing. A detected instance a fixer
 *     cannot safely repair is reported as needs-review, never silently
 *     dropped and never pretended-fixed.
 *
 * Fixers exist ONLY for issue classes the doctor already detects:
 *   - `wal-gap` closes a dangling dream workrun (an append-only,
 *     write-ahead-style checkpoint log that never reached a terminal
 *     phase) by appending the missing terminal `interrupted` marker.
 *     Additive: forensic content is preserved, the gap is closed.
 *   - `orphaned-reference` prunes a dead `evidenced_by` wikilink (a
 *     Brain-managed `pref-`/`ret-`/`sig-` target with no file) from a
 *     preference or retired record. The removed pointer is captured in
 *     the typed event, so the change is auditable and recoverable.
 *     Broken structural links (`supersedes`, `retired_by`,
 *     `superseded_by`) are reported needs-review: removing one would drop
 *     lifecycle provenance or break a required field.
 */

import type { DoctorHost } from "./host.ts";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import type { SearchConfigOperations } from "../../search/index.ts";
import { withConfigFile, type PlatformDirsEnv } from "../../paths/index.ts";
import { basename, join } from "node:path";

import { normalizeAgentArgument } from "../../paths/index.ts";
import { renderUnifiedDiff } from "../../diff.ts";
import type { TransportReach } from "../../paths/index.ts";
import { assertOutsideCore, CoreFolderError, vaultRelative } from "../../path-safety.ts";
import { formatFrontmatter, readPageToReplace, writeFrontmatterAtomic } from "../../vault.ts";
import type { FrontmatterMap } from "../../text/index.ts";

import {
  UnclassifiedRepairCodeError,
  requireMechanicalRepair,
} from "../../audit/applier-capability.ts";

import type { RepairConsent } from "../policy/index.ts";
import type { DoctorRepairPolicy, DoctorWorkPort } from "./check.ts";
import { requireDoctorHost, requireDoctorMembers, requireDoctorPolicy, runDoctor } from "./run.ts";
import { MARKDOWN_NEUTRALIZE_MODE } from "../text/neutralize-markdown.ts";
import {
  extractWikilinkRichBodies,
  parseWikilinkRich,
  isBrainArtifactId,
  normaliseWikilinkTarget,
} from "../wikilink.ts";
import { appendLogEvent, isEntryLogged } from "../log.ts";
import { LockBusyError } from "../../store-engine/index.ts";
import { everyArtifactRefView } from "../artifact-ref-view.ts";
import { ownerScopeView } from "../../sources/owner-scope-view.ts";
import { reachView } from "../../sources/reach-view.ts";
import { acquireLockSync } from "../sync-lockfile.ts";
import { memoryEntities, memoryFoldGap } from "../../store/read/memory-ids.ts";
import { authorityFromOrigin } from "../../store/dual-write.ts";
import { withOperationPrivacy } from "../../store/operation-scope.ts";
import { routeWrite, StoreWriteError } from "../../store/store-write.ts";
import {
  MissingOperationError,
  isoSecondAt,
  requireOperationFacts,
  requirePolicyOperations,
} from "../../paths/index.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../paths/index.ts";
import type { DoctorIssue } from "../types.ts";
import { fencedLineMask } from "../../text/index.ts";
import { assertVaultIdentityForWrite } from "../vault-identity.ts";
import { doctorIssueRefs } from "../temporal/render/finding-refs.ts";
import type { OwnerProtection } from "../secrets/index.ts";

// ----- Repair plan shapes ---------------------------------------------------

/** One planned fix (applicable) or a detected-but-needs-review instance. */
export interface RepairItem {
  /** Fixer code: a value of the `REPAIR_CODE` the caller hands over. */
  readonly code: string;
  /** Stable, vault-relative target identifier the fix acts on. */
  readonly target: string;
  /** True when a fixer can safely apply this; false = needs-review. */
  readonly applicable: boolean;
  /** One-line human description of the planned action. */
  readonly detail: string;
  /** Why the instance is needs-review, or why its fix is left for a later run. */
  readonly reason?: string;
  /** The write of the fix failed: it is left for a later run, and that is a failure. */
  readonly failed?: true;
}

/** A detected issue class with no fixer, aggregated for the preview. */
export interface UnfixableClass {
  readonly code: string;
  readonly issueClass: string;
  readonly count: number;
  readonly nextCommand: string;
}

export interface RepairPlan {
  /** Every fixer finding: applicable fixes plus needs-review instances. */
  readonly fixes: ReadonlyArray<RepairItem>;
  /** Detected classes no fixer addresses, each with its next command. */
  readonly unfixable: ReadonlyArray<UnfixableClass>;
}

// ----- Fixers ---------------------------------------------------------------

/**
 * A doctor finding did not carry the data its fixer needs to plan from.
 *
 * Raised, not skipped (no-dead-ends, task 9). A `dangling-workrun` with
 * no path, or a `broken-wikilink` with no field or target, means the
 * detector and this module disagree about the finding contract; dropping
 * the item would report a complete plan that had silently omitted a
 * detected defect.
 */
export class MalformedDoctorFindingError extends Error {
  readonly code: string;
  readonly missingField: string;

  constructor(code: string, missingField: string) {
    super(
      `doctor finding ${JSON.stringify(code)} carries no ${JSON.stringify(missingField)}, ` +
        "so the fixer for it cannot derive a repair target",
    );
    this.name = "MalformedDoctorFindingError";
    this.code = code;
    this.missingField = missingField;
  }
}

/**
 * A fixer owns one auto-repairable class. `coversDoctorCode` is the
 * doctor issue code the fixer represents: the planner hands it exactly
 * the findings carrying that code, and excludes the code from the
 * needs-a-different-tool `unfixable` list.
 *
 * `plan` receives those findings rather than the vault alone. Both
 * fixers' classes are reported in FULL by the doctor - `dangling-workrun`
 * comes from the same `scanDanglingWorkruns` the fixer used to call, and
 * `broken-wikilink` is a superset of the orphaned-reference population
 * (it also reports targets outside the Brain id space, which this fixer
 * skips) - so neither retains an independent scan. `vault` is still
 * passed because a repair target is vault-relative; it is not a licence
 * to look for work the findings did not name.
 */
interface Fixer {
  /** The name of the fixer's code in the `REPAIR_CODE` of the caller. */
  readonly key: keyof DoctorRepairPolicy["REPAIR_CODE"];
  readonly coversDoctorCode: string;
  plan(vault: string, findings: ReadonlyArray<DoctorIssue>, code: string): RepairItem[];
  /**
   * Apply one applicable item. Returns null on an idempotent no-op, and
   * {@link LEFT_FOR_LATER} when the page could not be repaired now.
   */
  apply(
    vault: string,
    item: RepairItem,
    platformDirsEnv: PlatformDirsEnv,
    policy: DoctorRepairPolicy,
  ): FixResult;
  /**
   * The consent preview (t_b6bcd984): what `apply` would write to the
   * item's file, as raw before/after bytes for the shared unified-diff
   * renderer. Read-only and best-effort - `null` when the target is
   * gone or the item's shape is not one this fixer can draw. The dry
   * run renders it per applied item; the write path re-derives under
   * its lock and stays the authority.
   */
  preview?(
    vault: string,
    item: RepairItem,
    policy: DoctorRepairPolicy,
  ): { before: string; after: string } | null;
}

/** A fix whose page could not be repaired now, although the finding stands. */
const LEFT_FOR_LATER = "left-for-later";

type FixResult = AppliedFix | typeof LEFT_FOR_LATER | null;

/**
 * Why a fix is left for a later run. One reason for every cause: which
 * records could not be read is the report's to say, at the caller's reach.
 */
const LEFT_FOR_LATER_REASON =
  "its page was in use or its records could not be read whole; run the repair again";

/**
 * What a write that failed says, or `null` for an error that is no failed
 * write: a fault of the program, or an operation the caller did not hand in,
 * ends the run by its own name.
 */
function failedWrite(error: unknown): string | null {
  if (error instanceof StoreWriteError) {
    return error.cause instanceof MissingOperationError ? null : error.message;
  }
  // The errors of the file system carry the call that failed; a lock another
  // process holds past the wait is no fault of the program either, nor is a
  // page of the vault's fixed core.
  const refused =
    error instanceof LockBusyError ||
    error instanceof CoreFolderError ||
    (error instanceof Error && "syscall" in error);
  return refused ? error.message : null;
}

/** The reason of a failed fix for a caller that is not told which file refused it. */
const WRITE_FAILED_REASON = "its write failed; run the repair on the machine that holds the brain";

/** Which of the two records of a fix is missing, when it could not be logged whole. */
const LOG_LACKS_ENTRY = "the log has no entry of it";
const PAGE_LACKS_ENTRY = "the log has its entry, the Markdown page of the day has not";

/** Doctor field name for the evidence list; its raw key is `_evidenced_by`. */
const DOCTOR_EVIDENCE_FIELD = "evidenced_by";

/** Separator between the parts of an `orphaned-reference` target id. */
const TARGET_SEP = "::";
/** Raw frontmatter key for the derived evidence list. */
const EVIDENCED_BY_KEY = "_evidenced_by";

function isBrokenBrainRef(raw: string, known: ReadonlySet<string>): string | null {
  const target = normaliseWikilinkTarget(raw);
  if (!target) return null;
  if (!isBrainArtifactId(target)) return null; // external / non-Brain link: leave it
  if (known.has(target)) return null;
  return target;
}

/** The terminal marker line a wal-gap close appends (fresh timestamp). */
function interruptedMarkerLine(policy: DoctorRepairPolicy): string {
  return (
    JSON.stringify({
      phase: policy.WORKRUN_PHASE.interrupted,
      at: new Date().toISOString(),
      reason: "closed by doctor --repair",
    }) + "\n"
  );
}

/** Separator before an appended marker on a file not ending in a newline. */
function danglingClosePrefix(existing: string): string {
  return existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
}

const walGapFixer: Fixer = {
  key: "walGap",
  coversDoctorCode: "dangling-workrun",
  plan(vault: string, findings: ReadonlyArray<DoctorIssue>, code: string): RepairItem[] {
    return findings.map((issue) => {
      if (issue.path === undefined) throw new MalformedDoctorFindingError(issue.code, "path");
      const rel = vaultRelative(issue.path, vault);
      return {
        code,
        target: rel,
        applicable: true,
        detail: `close dangling workrun ${rel} with a terminal 'interrupted' marker`,
      };
    });
  },
  preview(
    vault: string,
    item: RepairItem,
    policy: DoctorRepairPolicy,
  ): { before: string; after: string } | null {
    const path = join(vault, item.target);
    if (!existsSync(path)) return null;
    const existing = readFileSync(path, "utf8");
    return {
      before: existing,
      after: existing + danglingClosePrefix(existing) + interruptedMarkerLine(policy),
    };
  },
  apply(
    vault: string,
    item: RepairItem,
    _platformDirsEnv: PlatformDirsEnv,
    policy: DoctorRepairPolicy,
  ): FixResult {
    const path = join(vault, item.target);
    if (!existsSync(path)) return null;
    assertOutsideCore(vault, path);

    let handle: ReturnType<typeof acquireLockSync>;
    try {
      handle = acquireLockSync(path);
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      return LEFT_FOR_LATER;
    }
    try {
      // Re-check under the lock so two concurrent repairs cannot both observe
      // the run as dangling and append duplicate terminal markers (idempotent).
      if (
        !policy.scanDanglingWorkruns(vault).some((p) => vaultRelative(p, vault) === item.target)
      ) {
        return null;
      }
      const existing = readFileSync(path, "utf8");
      appendFileSync(path, danglingClosePrefix(existing) + interruptedMarkerLine(policy), "utf8");
      return {
        code: item.code,
        target: item.target,
        detail: item.detail,
      };
    } finally {
      handle.release();
    }
  },
};

/**
 * The evidence prune derived in memory: the parsed frontmatter and body
 * plus the pruned replacements. One derivation shared by the consent
 * preview (which formats both sides into a diff) and the apply path
 * (which writes the pruned side under its lock), so the two cannot
 * drift. `null` on a page without a list-shaped `_evidenced_by` or when
 * nothing would change (idempotent no-op).
 */
function evidencePruneDerived(
  vault: string,
  path: string,
  dead: string,
  policy: DoctorRepairPolicy,
): { meta: FrontmatterMap; body: string; next: FrontmatterMap; nextBody: string } | null {
  const [meta, body] = readPageToReplace(path);
  return evidencePruneOf(vault, meta, body, dead, policy);
}

/** {@link evidencePruneDerived} over a page already read (a store page). */
function evidencePruneOf(
  vault: string,
  meta: FrontmatterMap,
  body: string,
  dead: string,
  policy: DoctorRepairPolicy,
): { meta: FrontmatterMap; body: string; next: FrontmatterMap; nextBody: string } | null {
  const arr = meta[EVIDENCED_BY_KEY];
  if (!Array.isArray(arr)) return null;
  const known = policy.collectAllBasenames(vault, policy);
  const next = arr.filter((raw) => {
    if (typeof raw !== "string") return true;
    const broken = isBrokenBrainRef(raw, known);
    return broken !== dead; // drop exactly the still-dead target
  });
  if (next.length === arr.length) return null; // idempotent no-op
  return {
    meta,
    body,
    next: { ...meta, [EVIDENCED_BY_KEY]: next },
    nextBody: removeOriginBullet(body, dead),
  };
}

const orphanedReferenceFixer: Fixer = {
  key: "orphanedReference",
  coversDoctorCode: "broken-wikilink",
  plan(vault: string, findings: ReadonlyArray<DoctorIssue>, code: string): RepairItem[] {
    const items: RepairItem[] = [];
    for (const issue of findings) {
      if (issue.path === undefined) throw new MalformedDoctorFindingError(issue.code, "path");
      if (issue.field === undefined) throw new MalformedDoctorFindingError(issue.code, "field");
      if (issue.target === undefined) throw new MalformedDoctorFindingError(issue.code, "target");
      // The doctor reports every unresolvable basename; only Brain-managed
      // ids are this fixer's business. An external / non-Brain link is
      // left exactly where it is, as it always was.
      if (!isBrainArtifactId(issue.target)) continue;
      const rel = vaultRelative(issue.path, vault);
      items.push(
        issue.field === DOCTOR_EVIDENCE_FIELD
          ? evidencePrune(code, rel, issue.target)
          : structuralReview(code, rel, issue.field, issue.target),
      );
    }
    return items;
  },
  preview(
    vault: string,
    item: RepairItem,
    policy: DoctorRepairPolicy,
  ): { before: string; after: string } | null {
    const [rel, field, dead] = item.target.split(TARGET_SEP);
    if (rel === undefined || field !== EVIDENCED_BY_KEY || dead === undefined) return null;
    if (policy.memoryFromStore(vault)) {
      const page = policy.storeMemoryPageAt(vault, rel);
      if (page === null) return null;
      const [meta, body] = page.read();
      const pruned = evidencePruneOf(vault, meta, body, dead, policy);
      if (pruned === null) return null;
      return {
        before: formatFrontmatter(meta, body),
        after: formatFrontmatter(pruned.next, pruned.nextBody),
      };
    }
    const path = join(vault, rel);
    if (!existsSync(path)) return null;
    const derived = evidencePruneDerived(vault, path, dead, policy);
    if (derived === null) return null;
    // M5: `before` is the file's raw bytes, not a re-serialization of the
    // parsed frontmatter. The write lands `formatFrontmatter(next)`, whose
    // normalization (de-quoting scalars, the blank line after the closing
    // fence) is invisible in a diff whose both sides were formatted - so
    // the operator approved a two-line change and got a fourth one. The
    // raw before against the formatted after shows every byte the write
    // moves, which is the preview's contract.
    return {
      before: readFileSync(path, "utf8"),
      after: formatFrontmatter(derived.next, derived.nextBody),
    };
  },
  apply(
    vault: string,
    item: RepairItem,
    platformDirsEnv: PlatformDirsEnv,
    policy: DoctorRepairPolicy,
  ): FixResult {
    const [rel, field, dead] = item.target.split(TARGET_SEP);
    if (rel === undefined || field !== EVIDENCED_BY_KEY || dead === undefined) return null;
    // Once switched the page is a store record: its file under `Brain/`
    // is absent (or a frozen legacy copy), so the prune is a store write.
    if (policy.memoryFromStore(vault)) {
      return applyStoreEvidencePrune(vault, item, rel, dead, platformDirsEnv, policy);
    }
    const path = join(vault, rel);
    if (!existsSync(path)) return null;
    assertOutsideCore(vault, path);

    let handle: ReturnType<typeof acquireLockSync>;
    try {
      handle = acquireLockSync(path);
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      return LEFT_FOR_LATER;
    }
    try {
      const derived = evidencePruneDerived(vault, path, dead, policy);
      if (derived === null) return null; // unreadable list or idempotent no-op
      // Keep the human `## Origin` prose consistent: drop the matching
      // `- [[dead]]` bullet so the same dead target cannot re-surface as a
      // body-side broken-backlink after the frontmatter is pruned.
      writeFrontmatterAtomic(path, derived.next, derived.nextBody, { overwrite: true });
      return { code: item.code, target: item.target, detail: item.detail };
    } finally {
      handle.release();
    }
  },
};

/**
 * The evidence prune on a store-only machine: the preference (or retired
 * rule) the doctor read from the store's fold gets one record setting its
 * `evidenced_by` list without the dead target, under the preference's own
 * device-local lock, in the partition the store holds it in (or the
 * pruned fields' own privacy verdict). The `## Origin` bullets are
 * rendered from that list, so they follow it. `null` when the store holds
 * no such page or nothing would change (idempotent no-op).
 */
function applyStoreEvidencePrune(
  vault: string,
  item: RepairItem,
  rel: string,
  dead: string,
  platformDirsEnv: PlatformDirsEnv,
  policy: DoctorRepairPolicy,
): FixResult {
  const name = basename(rel, ".md");
  const slug = name.replace(/^(?:pref|ret)-/, "");
  if (slug === name) return null;
  const path = join(vault, rel);
  let handle: ReturnType<typeof acquireLockSync>;
  try {
    handle = acquireLockSync(policy.preferenceLockTarget(path, slug, true, platformDirsEnv));
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    return LEFT_FOR_LATER;
  }
  try {
    // The page, the dead-target judgement and the write decision rest on
    // ONE whole read of the fold: a record it could not read may be the
    // evidence the prune would drop, or the target it calls dead. A fold
    // that is incomplete, or that changed while the prune was derived, is
    // left for a later run, as a contended lock is.
    const fold = memoryEntities({ vault });
    if (fold === null || memoryFoldGap(fold) !== null) return LEFT_FOR_LATER;
    const page = policy.storeMemoryPageAt(vault, rel);
    if (page === null) return null;
    const [meta, body] = page.read();
    const derived = evidencePruneOf(vault, meta, body, dead, policy);
    if (derived === null) return null;
    const fields = policy.storeFieldsOf(derived.next);
    if (memoryEntities({ vault }) !== fold) return LEFT_FOR_LATER;
    // A preference the store holds as private (any of its records sits in
    // `private/`) keeps its repair there too, even when the pruned fields
    // name nothing private: one entity, one partition, as `writePreference`.
    const judged = policy.preferencePrivacy(vault, fields);
    const privacy = (): boolean => page.private || judged();
    withOperationPrivacy(privacy, () =>
      routeWrite({
        legacy: () =>
          writeFrontmatterAtomic(path, derived.next, derived.nextBody, { overwrite: true }),
        store: () => {
          // `evidenced_by` is a derived field: it goes in its own record at
          // agent authority (`preferenceStoreRecords` splits a human write
          // that way), so a later evidence update by a dream pass still
          // supersedes the pruned list. The prose needs no write: the
          // `## Origin` list is rendered from the field, never from `text`.
          const records = policy.preferenceStoreRecords(
            `pref-${slug}`,
            { evidenced_by: derived.next[EVIDENCED_BY_KEY] },
            authorityFromOrigin(),
            privacy(),
          );
          const scope = typeof fields["scope"] === "string" ? fields["scope"].trim() : "";
          return records === null
            ? null
            : records.map((record) =>
                // A record placed in `shared` for the rule's state keeps no scope.
                record.located !== undefined
                  ? record
                  : { ...record, scope: scope === "" ? null : scope },
              );
        },
        context: { vault },
      }),
    );
    return { code: item.code, target: item.target, detail: item.detail };
  } finally {
    handle.release();
  }
}

function evidencePrune(code: string, rel: string, dead: string): RepairItem {
  return {
    code,
    target: [rel, EVIDENCED_BY_KEY, dead].join(TARGET_SEP),
    applicable: true,
    detail: `prune orphaned evidence [[${dead}]] from ${rel}`,
  };
}

function structuralReview(code: string, rel: string, field: string, dead: string): RepairItem {
  return {
    code,
    target: [rel, field, dead].join(TARGET_SEP),
    applicable: false,
    detail: `${rel} has a broken '${field}' link [[${dead}]]`,
    reason:
      "removing a structural lifecycle link would drop provenance or break a required field; " +
      "reconcile it manually",
  };
}

/**
 * Remove every `- [[<dead>...]]` bullet from a preference/retired body so
 * the `## Origin` prose stops naming a target the frontmatter no longer
 * references. Only bullet lines whose wikilink normalises to `dead` are
 * dropped; all other body content is preserved verbatim.
 */
function removeOriginBullet(body: string, dead: string): string {
  const lines = body.split("\n");
  // A line inside a fenced code block is content: a heading there neither
  // opens nor ends a section, and a bullet there is an example, never one
  // of the Origin's links (the rule the section readers share).
  const fenced = fencedLineMask(lines.map((line) => line.replace(/\r$/, "")));
  let inOrigin = false;
  const kept = lines.filter((line, i) => {
    if (fenced[i]) return true;
    // Track section boundaries so a matching bullet outside `## Origin` (in
    // Notes, How-to-apply, or any other section) is never dropped.
    if (/^ {0,3}#{1,6}(?:\s|$)/.test(line)) {
      inOrigin = /^ {0,3}##\s+Origin\s*$/.test(line);
      return true;
    }
    if (!inOrigin) return true;
    const m = /^\s*-\s+(\[\[.+?\]\])\s*$/.exec(line);
    if (!m) return true;
    return normaliseWikilinkTarget(m[1]!) !== dead;
  });
  return kept.join("\n");
}

const FIXERS: ReadonlyArray<Fixer> = Object.freeze([walGapFixer, orphanedReferenceFixer]);
const COVERED_DOCTOR_CODES: ReadonlySet<string> = new Set(FIXERS.map((f) => f.coversDoctorCode));

/** The fixer whose code in the caller's `REPAIR_CODE` is `code`. */
function fixerOf(policy: Pick<DoctorRepairPolicy, "REPAIR_CODE">, code: string): Fixer | undefined {
  return FIXERS.find((fixer) => policy.REPAIR_CODE[fixer.key] === code);
}

/**
 * The classes this module's fixers repair, by their name in `REPAIR_CODE`.
 * Exported so the applier capability table can be checked against the
 * fixers that actually decide (no-dead-ends, task 8) rather than against a
 * hand-maintained copy of them.
 */
export const REPAIR_FIXER_KEYS: ReadonlyArray<Fixer["key"]> = Object.freeze(
  FIXERS.map((fixer) => fixer.key),
);

// ----- Planner --------------------------------------------------------------

export interface PlanRepairOptions {
  /** The policy operations the module reads from its caller. */
  readonly policy: DoctorRepairPolicy;
  readonly protectToOwner: OwnerProtection;
  /** The machine config path host or entry code resolved. */
  readonly configPath: string;
  readonly platformDirsEnv: PlatformDirsEnv;
  readonly readIndexStamp: (vault: string) => string | null;
  /** What the doctor pass and the repair read of the host. */
  readonly host: DoctorHost;
  /** What a resolution of the search configuration takes from its caller. */
  readonly searchOperations: SearchConfigOperations;
  /**
   * The doctor findings to derive the plan from. Omitted, `planRepair`
   * runs the doctor itself, which is what every production caller does.
   *
   * Supplying them is how a caller that has ALREADY run the doctor avoids
   * a second full pass, and it is the seam that makes the derivation
   * observable: hand in findings that do not match the disk and the plan
   * follows the findings, which is the property a re-scanning planner
   * cannot have.
   */
  readonly issues?: ReadonlyArray<DoctorIssue>;
  /**
   * The pages the caller may read, when the doctor runs here (no
   * {@link issues} supplied). The checks then count and cap over those
   * pages only, as `runDoctor` does with the same option. Absent, every
   * page counts.
   */
  readonly readable?: (rel: string) => boolean;
  /**
   * The search-index path, when the doctor runs here, for its index-backed
   * checks (`tier-drift`, `freshen-failing`). Absent, those checks skip,
   * as they do in `runDoctor`.
   */
  readonly dbPath?: string;
  /** Environment record the doctor pass resolves its runtime gates against. Required. */
  readonly env: Readonly<Record<string, string | undefined>>;
}

/**
 * Refuse by name a policy value without the next step of a finding or
 * without the code of every fixer, and a code the capability table does not
 * publish as a mechanical repair. All of it comes before the first plan and
 * write: a later fixer that failed on its code would leave the work of the
 * fixers before it.
 */
function requireRepairSignals(policy: DoctorRepairPolicy, consumer: string): void {
  requirePolicyOperations(policy, ["resolveSignal"], consumer);
  requireOperationFacts(policy, ["REPAIR_CODE"], consumer);
  const codes: Readonly<Record<string, unknown>> | null = policy.REPAIR_CODE;
  for (const key of REPAIR_FIXER_KEYS) {
    const code = codes?.[key];
    if (typeof code !== "string") {
      throw new MissingOperationError(
        `${consumer} requires the policy fact REPAIR_CODE.${key} from the caller`,
      );
    }
    requireMechanicalRepair(code);
  }
}

/**
 * Preview what a repair would do. Pure read.
 *
 * The plan is DERIVED FROM the doctor's findings (no-dead-ends, task 9).
 * Each fixer is handed exactly the findings carrying the doctor code it
 * covers and derives its items from those; it does not scan for work of
 * its own. Before this, every fixer re-scanned the vault independently
 * while the doctor's findings sat beside them consulted only for counts,
 * so the applier shared the detector's vocabulary without consuming its
 * output and nothing forced the two to agree.
 *
 * The remaining classes - the ones no fixer covers - are aggregated from
 * the same findings, each with its next-command hint.
 */
export function planRepair(vault: string, opts: PlanRepairOptions): RepairPlan {
  requireDoctorMembers(opts?.policy, "planRepair");
  requireRepairSignals(opts?.policy, "planRepair");
  requireDoctorPolicy(opts.policy, "planRepair");
  const issues =
    opts.issues ??
    collectDoctorIssues(
      vault,
      opts.readable,
      opts.dbPath,
      false,
      opts.env,
      opts.protectToOwner,
      opts.platformDirsEnv,
      opts.readIndexStamp,
      opts.host,
      opts.searchOperations,
      opts.configPath,
      opts.policy,
    );

  const fixes: RepairItem[] = [];
  for (const fixer of FIXERS) {
    fixes.push(
      ...fixer.plan(
        vault,
        issues.filter((i) => i.code === fixer.coversDoctorCode),
        opts.policy.REPAIR_CODE[fixer.key],
      ),
    );
  }

  const counts = new Map<string, number>();
  for (const issue of issues) {
    if (COVERED_DOCTOR_CODES.has(issue.code)) continue;
    counts.set(issue.code, (counts.get(issue.code) ?? 0) + 1);
  }
  const unfixable: UnfixableClass[] = [...counts.entries()]
    .map(([code, count]) => {
      const sig = opts.policy.resolveSignal(code);
      return {
        code,
        issueClass: sig.issueClass,
        count,
        nextCommand: sig.nextCommand,
      };
    })
    .toSorted((a, b) => a.code.localeCompare(b.code));

  return Object.freeze({ fixes: Object.freeze(fixes), unfixable: Object.freeze(unfixable) });
}

/** The doctor's errors and warnings as one stream, in report order. */
function collectDoctorIssues(
  vault: string,
  readable: ((rel: string) => boolean) | undefined,
  dbPath: string | undefined,
  withholdsPrivate: boolean,
  env: Readonly<Record<string, string | undefined>>,
  protectToOwner: OwnerProtection,
  platformDirsEnv: PlatformDirsEnv,
  readIndexStamp: (vault: string) => string | null,
  host: DoctorHost,
  searchOperations: SearchConfigOperations,
  configPath: string,
  policy: DoctorRepairPolicy,
): ReadonlyArray<DoctorIssue> {
  const doctor = runDoctor(
    vault,
    {
      configPath,
      env,
      ...(readable !== undefined ? { readable } : {}),
      ...(dbPath !== undefined ? { dbPath } : {}),
      withholdsPrivate,
      issuesOnly: true,
      // The repair reads the findings' codes, counts and referenced pages,
      // never their wording, and the gate mode is read for wording alone.
      readMarkdownNeutralizeMode: () => MARKDOWN_NEUTRALIZE_MODE.off,
      protectToOwner,
      platformDirsEnv,
      readIndexStamp,
      host,
      searchOperations,
      policy,
    },
    configPath,
  );
  return [...doctor.errors, ...doctor.warnings];
}

// ----- Apply ----------------------------------------------------------------

export interface AppliedFix {
  readonly code: string;
  readonly target: string;
  readonly detail: string;
  /** Absolute path of the log file the typed event landed in (apply only). */
  readonly logPath?: string;
  /**
   * The fix is made and not logged whole (apply only): which record of it is
   * missing, the log entry or its line on the Markdown day page, and why.
   */
  readonly logError?: string;
  /**
   * Unified diff of the fix, rendered by the shared core leaf against
   * the fixer's consent preview (t_b6bcd984). Dry-run only: it shows
   * what `--apply` would write. Absent when the fixer cannot draw one.
   */
  readonly diff?: string;
}

export interface RepairOutcome {
  readonly dryRun: boolean;
  /** Fixes that were (or, under dry-run, would be) applied. */
  readonly applied: ReadonlyArray<AppliedFix>;
  /** Detected-but-needs-review instances a fixer will not touch. */
  readonly needsReview: ReadonlyArray<RepairItem>;
  /**
   * Fixes of the plan this apply did not make, each with its reason: the
   * page was in use, its records could not be read whole, or its write
   * failed (`failed`). The finding stands and a later run repairs it. Absent
   * when there is none.
   */
  readonly leftForLater?: ReadonlyArray<RepairItem>;
  /** Detected classes no fixer addresses. */
  readonly unfixable: ReadonlyArray<UnfixableClass>;
  /**
   * How the write was authorised (M4): every apply's JSON carries the
   * consent verdict, exactly as each fix's event body does. Absent on a
   * dry run, which writes nothing and records nothing. A no-op apply -
   * nothing to fix, so no consent was consumed - reports `unchanged`
   * rather than the caller's verdict, keeping a confirmed write
   * distinguishable from an automatic run.
   */
  readonly consent?: RepairConsent;
}

export interface ApplyRepairOptions {
  /** The policy operations the module reads from its caller. */
  readonly policy: DoctorRepairPolicy;
  readonly protectToOwner: OwnerProtection;
  readonly platformDirsEnv: PlatformDirsEnv;
  readonly readIndexStamp: (vault: string) => string | null;
  /** What the doctor pass and the repair read of the host. */
  readonly host: DoctorHost;
  /** What a resolution of the search configuration takes from its caller. */
  readonly searchOperations: SearchConfigOperations;
  /** True previews without writing; false performs the fixes. */
  readonly dryRun: boolean;
  /**
   * How the write was authorised ({@link RepairConsent}). Recorded in
   * each doctor-repair event body; absent on internal callers, which
   * keeps the event's old shape.
   */
  readonly consent?: RepairConsent;
  /**
   * The targets the consent preview showed (t_b6bcd984; the CLI's pin
   * between the approved preview and the write, M6 - the sibling of the
   * protect/unprotect PREVIEW_DRIFT refusal). Present, the apply skips
   * any applicable fix whose target the preview did not name: a finding
   * that appears between the operator's preview and their yes stays for
   * the next run instead of being written behind an approval that never
   * showed it. Absent, every planned fix applies - the pre-pin callers.
   */
  readonly approvedTargets?: ReadonlyArray<string>;
  /** Wall clock for the typed event timestamps. Defaults to `new Date()`. */
  readonly now?: Date;
  /** Agent identity recorded on each event. Resolver default when blank. */
  readonly agent?: string;
  /**
   * The machine config path host or entry code resolved: the agent-name
   * resolver, the settings reads and the doctor pass all read it.
   */
  readonly configPath: string;
  /** Environment record the doctor pass resolves its runtime gates against. Required. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /**
   * Owner scope the repair is bounded by (a-label-is-not-a-boundary,
   * U3). Absent / `null` repairs everything, which is what the CLI and
   * every pre-gate caller get.
   *
   * Bounds the PLAN, not the report. `toolBrainDoctor` filters the
   * diagnostic streams it returns, and the repair branch returned before
   * reaching that filter - so a caller scoped to one owner both read and
   * REWROTE another owner's preferences, pruning their frontmatter and
   * logging a `doctor-repair` event for each. Filtering the outcome
   * afterwards would have hidden the second half while still doing it.
   */
  readonly ownerScope?: string | null;
  /**
   * The reach the caller's transport minted. Present, a record the
   * caller cannot read at that reach is absent from the plan: no fix, no
   * needs-review item and no unfixable count is derived from it, and
   * nothing is written to it. Absent means no transport is involved (the
   * CLI) and only {@link ownerScope} bounds the plan.
   */
  readonly reach?: TransportReach;
  /**
   * The pages the caller may read at {@link reach}. The doctor's checks
   * count and cap over these pages before any finding exists to filter:
   * a withheld page spends no slot of a capped warning and a withheld
   * principle adds no concept gap, so the unfixable counts match a vault
   * that never held them. Absent, every page counts.
   */
  readonly readable?: (rel: string) => boolean;
  /**
   * The search-index path for the doctor's index-backed checks, so the
   * plan lists `tier-drift` and `freshen-failing` as the report does.
   * Absent, those checks skip.
   */
  readonly dbPath?: string;
}

/**
 * Every artifact one planned fix would name.
 *
 * `target` is a stable identifier whose first `::` segment is the
 * vault-relative page ({@link RepairItem.target}); `detail` spells the
 * same page and the reference being pruned in prose, as wikilinks. Both
 * are asked, because a fix that survives on one and discloses on the
 * other is not filtered.
 */
function repairRefs(item: RepairItem): ReadonlyArray<string> {
  const page = item.target.split("::", 1)[0]!;
  return [page, ...extractWikilinkRichBodies(item.detail).map((b) => parseWikilinkRich(b).target)];
}

/** The writers of the rules the fixers call, beside what the pass reads. */
const REPAIR_WORK_MEMBERS = Object.freeze([
  "memoryFromStore",
  "preferenceLockTarget",
  "preferencePrivacy",
  "preferenceStoreRecords",
  "storeFieldsOf",
  "storeMemoryPageAt",
] as const satisfies ReadonlyArray<keyof DoctorWorkPort>);

/**
 * Run the guarded repair. `dryRun: true` returns exactly what would be
 * applied and writes nothing; `dryRun: false` performs each applicable
 * fix and appends one typed `doctor-repair` event per fix that actually
 * changed disk. Idempotent: a second non-dry-run call finds nothing to do.
 */
export function applyRepair(vault: string, opts: ApplyRepairOptions): RepairOutcome {
  requireDoctorMembers(opts?.policy, "applyRepair");
  requireRepairSignals(opts?.policy, "applyRepair");
  requirePolicyOperations(opts.policy, REPAIR_WORK_MEMBERS, "applyRepair");
  requireDoctorPolicy(opts.policy, "applyRepair");
  requireDoctorHost(opts?.host, "applyRepair");
  // The plan, the fixes and their log events belong to the brain of the
  // given configuration, whatever the environment names.
  return withConfigFile(opts.configPath, () => repairUnderConfig(vault, opts));
}

function repairUnderConfig(vault: string, opts: ApplyRepairOptions): RepairOutcome {
  // Vault-identity write guard (context-integrity-gates, Unit J), placed
  // per the one rule the three appliers now share: at the entry point,
  // before any other work, and only when the call will write. A dry run
  // previews and writes nothing, so it stays ungated. See the write-guard
  // section of `applier-capability.ts`.
  if (opts.dryRun !== true) assertVaultIdentityForWrite(vault);
  const owner = ownerScopeView(vault, opts.ownerScope ?? null);
  const view =
    opts.reach === undefined ? owner : everyArtifactRefView(owner, reachView(vault, opts.reach));
  // The findings are bounded BEFORE the plan is derived from them, so the
  // unfixable counts describe only records the caller may see; the fixes
  // are bounded again by what each one would name, so a fix that reaches
  // a withheld page through its detail is not planned either.
  const plan = view.filtersNothing
    ? planRepair(vault, {
        ...(opts.readable !== undefined ? { readable: opts.readable } : {}),
        ...(opts.dbPath !== undefined ? { dbPath: opts.dbPath } : {}),
        policy: opts.policy,
        env: opts.env,
        protectToOwner: opts.protectToOwner,
        platformDirsEnv: opts.platformDirsEnv,
        readIndexStamp: opts.readIndexStamp,
        host: opts.host,
        searchOperations: opts.searchOperations,
        configPath: opts.configPath,
      })
    : planRepair(vault, {
        policy: opts.policy,
        env: opts.env,
        protectToOwner: opts.protectToOwner,
        platformDirsEnv: opts.platformDirsEnv,
        readIndexStamp: opts.readIndexStamp,
        host: opts.host,
        searchOperations: opts.searchOperations,
        configPath: opts.configPath,
        issues: view.keep(
          collectDoctorIssues(
            vault,
            opts.readable,
            opts.dbPath,
            view.withholdsPrivate === true,
            opts.env,
            opts.protectToOwner,
            opts.platformDirsEnv,
            opts.readIndexStamp,
            opts.host,
            opts.searchOperations,
            opts.configPath,
            opts.policy,
          ),
          (i) => doctorIssueRefs(vault, i),
        ),
      });
  const fixes = view.keep(plan.fixes, repairRefs);
  const needsReview = fixes.filter((f) => !f.applicable);
  const applicable = fixes.filter((f) => f.applicable);

  if (opts.dryRun) {
    const applied = applicable.map((f) => {
      // The consent preview (t_b6bcd984): what this fix would write to
      // the file, drawn by the fixer and rendered by the shared core
      // leaf. Best-effort - a fixer that cannot draw one omits the key.
      const fixer = fixerOf(opts.policy, f.code);
      const preview = fixer?.preview?.(vault, f, opts.policy) ?? null;
      return {
        code: f.code,
        target: f.target,
        detail: f.detail,
        ...(preview === null
          ? {}
          : { diff: renderUnifiedDiff(preview.before, preview.after, f.target) }),
      };
    });
    return Object.freeze({
      dryRun: true,
      applied: Object.freeze(applied),
      needsReview: Object.freeze(needsReview),
      unfixable: plan.unfixable,
    });
  }

  const agent =
    normalizeAgentArgument(opts.agent ?? null) ?? opts.host.resolveAgentName(opts.configPath);
  const timestamp = isoSecondAt({ nowMs: (opts.now ?? new Date()).getTime() });
  const approved = opts.approvedTargets === undefined ? null : new Set(opts.approvedTargets);
  const applied: AppliedFix[] = [];
  const leftForLater: RepairItem[] = [];
  // A failed write ends neither the run nor the list of what was done.
  const written = <T>(write: () => T): T | { readonly failure: string; error: unknown } => {
    try {
      return write();
    } catch (error) {
      const failure = failedWrite(error);
      if (failure === null) throw error;
      return { failure: view.withholdsPrivate === true ? WRITE_FAILED_REASON : failure, error };
    }
  };
  // Below local reach the reason would name a file.
  const missingRecord = ({ failure, error }: { failure: string; error: unknown }): string => {
    const missing = isEntryLogged(error) ? PAGE_LACKS_ENTRY : LOG_LACKS_ENTRY;
    return view.withholdsPrivate === true ? missing : `${missing}: ${failure}`;
  };
  for (const item of applicable) {
    // The approved-preview pin (M6): a fix the consent preview did not
    // show is skipped, never written. It stays a finding for the next
    // run - skipping (rather than refusing the whole apply, as the
    // protect/unprotect PREVIEW_DRIFT twin does) keeps the answers the
    // operator DID see still landing when the vault merely moved.
    if (approved !== null && !approved.has(item.target)) continue;
    // The capability table is the published statement that this code has
    // a mechanical repair; the registry is the thing that performs it.
    // Consulting the table first turns a disagreement between the two
    // into a named error instead of the silent `continue` that used to
    // stand here - which would have dropped an applicable item on the
    // floor and still reported success.
    requireMechanicalRepair(item.code);
    const fixer = fixerOf(opts.policy, item.code);
    if (fixer === undefined) throw new UnclassifiedRepairCodeError(item.code);
    const result = written(() => fixer.apply(vault, item, opts.platformDirsEnv, opts.policy));
    if (result !== null && typeof result === "object" && "failure" in result) {
      leftForLater.push({ ...item, reason: result.failure, failed: true });
      continue;
    }
    if (result === LEFT_FOR_LATER) {
      leftForLater.push({ ...item, reason: LEFT_FOR_LATER_REASON });
      continue;
    }
    if (result === null) continue; // idempotent no-op: nothing changed, no event
    const res = written(() =>
      appendLogEvent(vault, {
        timestamp,
        eventType: BRAIN_LOG_EVENT_KIND.doctorRepair,
        body: {
          code: result.code,
          target: result.target,
          detail: result.detail,
          agent,
          // t_b6bcd984: the receipt names how the write was authorised.
          ...(opts.consent === undefined ? {} : { consent: opts.consent }),
        },
      }),
    );
    applied.push({
      ...result,
      ...("failure" in res ? { logError: missingRecord(res) } : { logPath: res.logPath }),
    });
  }

  return Object.freeze({
    dryRun: false,
    applied: Object.freeze(applied),
    needsReview: Object.freeze(needsReview),
    ...(leftForLater.length === 0 ? {} : { leftForLater: Object.freeze(leftForLater) }),
    unfixable: plan.unfixable,
    // The run-level verdict (M4): every apply's JSON carries how the
    // write was authorised, downgraded to `unchanged` when nothing was
    // written - a no-op consumed no consent, and reporting the caller's
    // verdict there would make an automatic run read as a confirmed one.
    ...(opts.consent === undefined
      ? {}
      : { consent: applied.length === 0 ? "unchanged" : opts.consent }),
  });
}
