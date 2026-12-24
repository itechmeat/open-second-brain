/**
 * The runner of the content repairs: one read of what the rules need,
 * then per rule detect, plan and apply, under a wall-clock budget.
 *
 * Guarantees, whatever a rule's plan says (a plan that breaks one fails
 * that rule, never the pass):
 *
 *  - a rule writes only the record kinds and device-local paths it
 *    declared; never a tombstone kind ({@link TOMBSTONE_KINDS});
 *  - every record carries repair provenance (`repair: { rule, version,
 *    run, key, target }`) and product authority unless the rule set
 *    another one it may write;
 *  - a dry run writes no byte (no record, no move, no journal) and names
 *    the same targets a run would;
 *  - one failing rule never stalls the others: its back-off grows one hour
 *    doubling to twenty-four, and a rule that names it in `after` waits;
 *  - a pass stops between appends once its budget is spent; what is left
 *    is found again by detection at the next pass (idempotent by design).
 *    The budget bounds the rules' own work: the time spent reading the
 *    store is not counted, so a store whose read alone takes the whole
 *    budget still has every rule run in each pass, not only the first.
 */

import { mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

import { OPEN_SECOND_BRAIN_VERSION } from "../version.ts";
import { compareRecords, type StoreRecord } from "../store-engine/index.ts";
import type { StorePartition, StoreStream } from "../store-engine/index.ts";
import { assertStoreNativeWrite, isContentStop } from "../store/content-write-gates.ts";
import type { DualWriteRecord } from "../store/dual-write.ts";
import { markEvents, preferencesTouchedSince, type EventsMark } from "../store/read/events-mark.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import {
  TOPIC_ASSIGN_KIND,
  TOPIC_DORMANT_KIND,
  TOPIC_PROJECT_KIND,
  TOPIC_SPLIT_KIND,
  TOPIC_UNDO_KIND,
} from "../topics/constants.ts";
import { withoutSeenRecording } from "../store/seen-shards.ts";
import type { StoreHandle } from "../store/store-handle.ts";
import { storeWrite } from "../store/store-write.ts";
import { newUlid } from "../store/ulid.ts";
import { repairsOff, ruleOff, type RepairsOff } from "./kill-switch.ts";
import {
  appendJournal,
  ATTIC_DIR,
  ATTIC_KEEP_DAYS,
  backoffMs,
  readBackoffs,
  writeBackoffs,
  type JournalLine,
  type RuleBackoff,
} from "./local-state.ts";
import { repairsDir } from "../store/device-state-files.ts";
import {
  CONTENT_QUARANTINE_KIND,
  foldRepairUndos,
  PRODUCT_AUTHORITY,
  REPAIR_UNDO_KIND,
} from "../store/repair-records.ts";
import { isExempt, repairKey, REPAIR_AGENT } from "./records.ts";
import { REPAIR_RULES } from "./registry.ts";
import type {
  PlannedMove,
  PlannedRecord,
  RepairCost,
  RepairPlan,
  RepairRead,
  RepairRule,
  RepairState,
  RepairStoreState,
  WorkItem,
} from "./types.ts";

/** Record kinds that forget content; no repair ever writes one. */
export const TOMBSTONE_KINDS: ReadonlySet<string> = Object.freeze(
  new Set([
    "preference-remove",
    "signal-removed",
    "lane-entry-remove",
    "pinned-clear",
    "setting-unset",
  ]),
);

/** The most targets one rule handles in one pass; the rest wait for the next. */
export const MAX_TARGETS_PER_PASS = 500;
/** Records appended in one write. */
const APPEND_CHUNK = 100;
/** The default wall-clock budget of a pass for the rules' own work (reads of the store not counted). */
export const DEFAULT_BUDGET_MS = 10_000;

export type RuleStatus =
  | "converged"
  | "repaired"
  | "would-repair"
  | "off"
  | "backoff"
  | "waiting"
  | "failed"
  | "over-budget"
  | "incomplete-read";

export interface RuleResult {
  readonly rule: string;
  readonly status: RuleStatus;
  /** Every target the rule's detection found this pass. */
  readonly targets: ReadonlyArray<string>;
  /** Records appended (planned, in a dry run). */
  readonly wrote: number;
  /** Of {@link wrote}, the records that change what a page shows. */
  readonly visible: number;
  /** Device-local files moved aside (planned, in a dry run). */
  readonly moved: number;
  /** Targets left for agents or the owner. */
  readonly work: ReadonlyArray<WorkItem>;
  readonly error?: string;
}

export interface RunReport {
  readonly runId: string;
  readonly dry: boolean;
  readonly results: ReadonlyArray<RuleResult>;
  /** Whether some rule still owes a mechanical pass (budget, back-off, a failure). */
  readonly pending: boolean;
  /** Epoch ms from which the earliest back-off allows a retry; 0 when none. */
  readonly retryAt: number;
  /** Whether a record was appended that changes what a page shows. */
  readonly visible: boolean;
}

export interface RunOptions {
  /** The opened store; `null` runs device-local rules only, against `localDir`. */
  readonly store: StoreHandle | null;
  /** The device-local directory when no store is given. */
  readonly localDir?: string;
  readonly rules?: ReadonlyArray<RepairRule>;
  readonly dryRun?: boolean;
  /** Only this rule. */
  readonly only?: string;
  /** Only rules of these costs (default every cost). */
  readonly costs?: ReadonlyArray<RepairCost>;
  readonly now?: () => number;
  readonly runId?: string;
  readonly budgetMs?: number;
  /** The kill switch (default: the environment and the store setting). */
  readonly off?: RepairsOff;
  readonly configPath?: string;
}

/** A plan that breaks the declared contract of its rule. */
export class RepairContractError extends Error {
  constructor(rule: string, why: string) {
    super(`repair rule ${rule}: ${why}`);
    this.name = "RepairContractError";
  }
}

// ----- The read ------------------------------------------------------------------------

/** Whether a stream's reads wait for what the topics hold (`RepairRead.held`). */
function waitsForHeld([, reads]: [StoreStream, RepairRead[]]): boolean {
  return reads.some((r) => r.held === true);
}

/** Whether `rule` would detect from a read that missed something it reads. */
function readsIncomplete(rule: RepairRule, store: RepairStoreState | null): boolean {
  if (store === null) return false;
  if (store.incomplete) return true;
  return rule.reads.some((read) =>
    read.kinds.includes("*")
      ? store.pending.size > 0
      : read.kinds.some((k) => store.pending.has(k)),
  );
}

/** Read what `rules` need from every partition `store` holds, once. */
export function readRepairState(
  store: StoreHandle,
  rules: ReadonlyArray<RepairRule>,
  now: number,
): RepairState {
  // Every read of each stream; a record is kept when any of them keeps it.
  const wanted = new Map<StoreStream, RepairRead[]>();
  const want = (read: RepairRead): void => {
    wanted.set(read.stream, [...(wanted.get(read.stream) ?? []), read]);
  };
  for (const rule of rules) for (const read of rule.reads) want(read);
  const anyHeld = [...wanted.values()].some((reads) => reads.some((r) => r.held === true));
  // What holds a record: the assignments and splits of the topics stream.
  if (anyHeld) want({ stream: "topics", kinds: [TOPIC_ASSIGN_KIND, TOPIC_SPLIT_KIND] });
  // The repair kinds themselves, always: the undos and the quarantine.
  if (wanted.size > 0) {
    want({ stream: "events", kinds: [CONTENT_QUARANTINE_KIND, REPAIR_UNDO_KIND] });
  }
  const records: StoreRecord[] = [];
  const privateIds = new Set<string>();
  let incomplete = false;
  const pending = new Set<string>();
  const held = new Set<string>();
  const keeps = (reads: ReadonlyArray<RepairRead>, r: StoreRecord): boolean =>
    reads.some(
      (read) =>
        (read.kinds.includes("*") || read.kinds.includes(r.kind)) &&
        (read.held !== true || r.topic !== null || held.has(r.id)) &&
        (read.keep === undefined || read.keep(r)),
    );
  const readStream = (stream: StoreStream, reads: ReadonlyArray<RepairRead>): void => {
    for (const partition of [...store.partitions].toSorted()) {
      const read = readStreamRecords(
        store.root,
        partition,
        { stream },
        { keep: (r) => keeps(reads, r) },
      );
      if (read.unreadable.length > 0) incomplete = true;
      for (const [kind, count] of read.pendingKinds) if (count > 0) pending.add(kind);
      for (const r of read.records) {
        records.push(r);
        if (partition === "private") privateIds.add(r.id);
      }
    }
  };
  // First the streams no held read waits on, then (with what a topic holds
  // known from both partitions) the streams with a held read.
  const streams = [...wanted].toSorted(([a], [b]) => (a < b ? -1 : 1));
  for (const entry of streams.filter((e) => !waitsForHeld(e))) readStream(...entry);
  if (anyHeld) {
    for (const r of records) {
      if (r.kind === TOPIC_ASSIGN_KIND && typeof r.body["record"] === "string") {
        held.add(r.body["record"]);
      } else if (r.kind === TOPIC_SPLIT_KIND && Array.isArray(r.body["records"])) {
        for (const id of r.body["records"]) if (typeof id === "string") held.add(id);
      }
    }
    for (const entry of streams.filter(waitsForHeld)) readStream(...entry);
  }
  records.sort(compareRecords);
  const undos = foldRepairUndos(records);
  const storeState: RepairStoreState = {
    storeId: store.storeId,
    device: store.device,
    records,
    privateIds,
    exempt: (rule, target) => isExempt(undos, rule, target),
    incomplete,
    pending,
  };
  return { store: storeState, local: { dir: store.deviceStateDir }, now };
}

// ----- Checks of a plan ------------------------------------------------------------------

/**
 * Whether the read `plan` was made from is still current for every rule
 * the plan writes about (a planned record naming a `preference`): nothing
 * about those rules, and no partition, arrived since `mark`, the mark
 * taken just before the read. A plan that names no rule is not held to it.
 */
function planIsCurrent(plan: RepairPlan, mark: EventsMark | null): boolean {
  const rules = new Set<string>();
  for (const record of plan.records) {
    const preference = record.body["preference"];
    if (typeof preference === "string") rules.add(preference);
  }
  if (rules.size === 0) return true;
  return mark !== null && preferencesTouchedSince(mark, rules) === false;
}

function checkPlan(rule: RepairRule, plan: RepairPlan): void {
  const kinds = new Set(rule.writes.kinds);
  const local = new Set(rule.writes.local);
  for (const r of plan.records) {
    if (TOMBSTONE_KINDS.has(r.kind)) {
      throw new RepairContractError(rule.id, `planned a tombstone (${r.kind})`);
    }
    if (!kinds.has(r.kind)) {
      throw new RepairContractError(rule.id, `planned an undeclared kind ${r.kind}`);
    }
    if (r.body["authority"] === "human") {
      throw new RepairContractError(rule.id, "planned a record with the owner's authority");
    }
  }
  for (const m of plan.moves) {
    if (!local.has(m.from)) {
      throw new RepairContractError(rule.id, `planned a move of an undeclared file ${m.from}`);
    }
  }
}

/** The record a planned record becomes, with its provenance. */
/** Whether a planned record changes what a page shows (a quarantine, a rule's subject or state). */
function isVisibleRecord(planned: { readonly kind: string }): boolean {
  return (
    planned.kind === CONTENT_QUARANTINE_KIND ||
    planned.kind === "rule-subject" ||
    planned.kind === "preference-set" ||
    planned.kind === TOPIC_PROJECT_KIND ||
    planned.kind === TOPIC_DORMANT_KIND ||
    planned.kind === TOPIC_UNDO_KIND
  );
}

export function repairRecord(
  rule: RepairRule,
  planned: PlannedRecord,
  runId: string,
): DualWriteRecord {
  const authority = planned.body["authority"] ?? PRODUCT_AUTHORITY;
  return {
    stream: planned.stream,
    kind: planned.kind,
    ...(planned.topic !== undefined ? { topic: planned.topic } : {}),
    agent: REPAIR_AGENT,
    body: {
      ...planned.body,
      authority,
      repair: {
        rule: rule.id,
        version: rule.since,
        run: runId,
        key: repairKey(rule.id, planned.target),
        target: planned.target,
      },
    },
    ...(planned.partition === "private"
      ? { private: true }
      : { located: { partition: "shared" as StorePartition, content: true } }),
  };
}

// ----- Device-local moves ----------------------------------------------------------------

function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Move `move.from` into today's attic. */
function moveAside(dir: string, move: PlannedMove, now: number): void {
  const to = join(repairsDir(dir), ATTIC_DIR, dayOf(now), move.from);
  mkdirSync(dirname(to), { recursive: true });
  renameSync(join(dir, move.from), to);
}

/** Remove attic days older than {@link ATTIC_KEEP_DAYS}. */
export function purgeAttic(dir: string, now: number): number {
  const attic = join(repairsDir(dir), ATTIC_DIR);
  let removed = 0;
  let days: string[];
  try {
    days = readdirSync(attic);
  } catch {
    return 0;
  }
  const cut = dayOf(now - ATTIC_KEEP_DAYS * 86_400_000);
  for (const day of days) {
    if (/^\d{4}-\d{2}-\d{2}$/u.test(day) && day < cut) {
      rmSync(join(attic, day), { recursive: true, force: true });
      removed += 1;
    }
  }
  return removed;
}

// ----- The pass ------------------------------------------------------------------------

/** The rules in pass order, each after the rules it names in `after`. */
function ordered(rules: ReadonlyArray<RepairRule>): RepairRule[] {
  const out: RepairRule[] = [];
  const placed = new Set<string>();
  const ids = new Set(rules.map((r) => r.id));
  let left = [...rules];
  while (left.length > 0) {
    const ready = left.filter((r) => r.after.every((a) => placed.has(a) || !ids.has(a)));
    if (ready.length === 0) {
      // A cycle: the rest run in registry order; each waits on the others.
      out.push(...left);
      break;
    }
    for (const r of ready) {
      out.push(r);
      placed.add(r.id);
    }
    left = left.filter((r) => !placed.has(r.id));
  }
  return out;
}

/** Statuses after which a rule counts as converged for the rules that name it in `after`. */
const SETTLED: ReadonlySet<RuleStatus> = new Set(["converged", "repaired"]);

/** One pass of the content repairs. */
export function runRepairs(options: RunOptions): RunReport {
  const now = options.now ?? Date.now;
  const started = now();
  const runId = options.runId ?? newUlid(started);
  const dry = options.dryRun === true;
  const budget = options.budgetMs ?? DEFAULT_BUDGET_MS;
  const store = options.store;
  const localDir = store?.deviceStateDir ?? options.localDir ?? null;
  const costs = new Set<RepairCost>(options.costs ?? ["instant", "background", "agent"]);
  const all = options.rules ?? REPAIR_RULES;
  const rules = ordered(
    all.filter(
      (r) =>
        costs.has(r.cost) &&
        (options.only === undefined || r.id === options.only) &&
        (store !== null || r.scope === "device-local"),
    ),
  );
  // Time spent reading the store, which the budget does not count.
  let readMs = 0;
  const offStarted = now();
  const off =
    options.off ??
    (dry
      ? withoutSeenRecording(() => repairsOff(store?.root ?? null))
      : repairsOff(store?.root ?? null));
  readMs += Math.max(0, now() - offStarted);
  const backoffs = localDir === null ? new Map<string, RuleBackoff>() : readBackoffs(localDir);
  const results: RuleResult[] = [];
  const journal: JournalLine[] = [];
  const statusOf = new Map<string, RuleStatus>();
  let state: RepairState | null = null;
  // Where the `events` stream stood just before `state` was read.
  let stateMark: EventsMark | null = null;
  let stale = true;
  let visible = false;
  let backoffChanged = false;
  /** A freeze or a migration refused a rule's records. */
  let stopped = false;
  const spent = (): number => now() - started - readMs;

  const freshState = (): RepairState => {
    if (state === null || stale) {
      const readStarted = now();
      stateMark = store === null ? null : markEvents(store);
      state =
        store === null
          ? {
              store: null,
              local: localDir === null ? null : { dir: localDir },
              now: started,
            }
          : dry
            ? // A dry run writes no byte, not even the reader's ledger of seen shards.
              withoutSeenRecording(() =>
                readRepairState(
                  store,
                  rules.filter((r) => !ruleOff(off, r.id)),
                  started,
                ),
              )
            : readRepairState(
                store,
                rules.filter((r) => !ruleOff(off, r.id)),
                started,
              );
      readMs += Math.max(0, now() - readStarted);
      stale = false;
    }
    return state;
  };

  const settle = (result: RuleResult): void => {
    results.push(result);
    statusOf.set(result.rule, result.status);
    if (!dry && result.status !== "off" && result.status !== "backoff") {
      journal.push({
        run: runId,
        at: new Date(now()).toISOString(),
        version: OPEN_SECOND_BRAIN_VERSION,
        rule: result.rule,
        status: result.status,
        dry,
        targets: result.targets.length,
        wrote: result.wrote,
        moved: result.moved,
        work: result.work.length,
        sample: result.targets.slice(0, 5),
        ...(result.error !== undefined ? { error: result.error } : {}),
      });
    }
  };

  for (const rule of rules) {
    const empty = { targets: [], wrote: 0, visible: 0, moved: 0, work: [] };
    if (ruleOff(off, rule.id)) {
      settle({ rule: rule.id, status: "off", ...empty });
      continue;
    }
    const backoff = backoffs.get(rule.id);
    if (!dry && backoff !== undefined && started < backoff.until) {
      settle({
        rule: rule.id,
        status: "backoff",
        ...empty,
        error: backoff.error,
      });
      continue;
    }
    if (rule.after.some((a) => statusOf.has(a) && !SETTLED.has(statusOf.get(a)!))) {
      settle({ rule: rule.id, status: "waiting", ...empty });
      continue;
    }
    if (spent() >= budget) {
      settle({ rule: rule.id, status: "over-budget", ...empty });
      continue;
    }
    try {
      const current = freshState();
      if (rule.scope !== "device-local" && readsIncomplete(rule, current.store)) {
        // A shard that could not be read, or a record of a kind the rule
        // reads whose body has not arrived, may hold the repair already.
        settle({ rule: rule.id, status: "incomplete-read", ...empty });
        continue;
      }
      const violations = rule.detect(current).slice(0, MAX_TARGETS_PER_PASS);
      const plan = rule.plan(violations, {
        runId,
        now: started,
        state: current,
      });
      checkPlan(rule, plan);
      const targets = violations.map((v) => v.target);
      const mechanical = plan.records.length + plan.moves.length;
      if (dry) {
        settle({
          rule: rule.id,
          status: mechanical > 0 ? "would-repair" : "converged",
          targets,
          wrote: plan.records.length,
          visible: plan.records.filter(isVisibleRecord).length,
          moved: plan.moves.length,
          work: plan.work,
        });
        continue;
      }
      if (!planIsCurrent(plan, stateMark)) {
        // A record about a rule the plan writes, or a partition, arrived
        // since the read: the plan may add to `shared` what that record
        // keeps private (`rule-state-place.ts`, the invariant). Nothing is
        // written; the next pass reads again.
        stale = true;
        settle({ rule: rule.id, status: "incomplete-read", ...empty });
        continue;
      }
      if (plan.records.length > 0) {
        assertStoreNativeWrite(
          options.configPath !== undefined ? { configPath: options.configPath } : {},
        );
      }
      let wrote = 0;
      let shown = 0;
      let overBudget = false;
      for (let i = 0; i < plan.records.length; i += APPEND_CHUNK) {
        if (i > 0 && spent() >= budget) {
          overBudget = true;
          break;
        }
        const chunk = plan.records.slice(i, i + APPEND_CHUNK);
        // One write per partition: an operation never mixes shared and private.
        for (const partition of ["shared", "private"] as const) {
          const part = chunk.filter(
            (p) => (p.partition === "private") === (partition === "private"),
          );
          if (part.length === 0) continue;
          storeWrite(() => part.map((p) => repairRecord(rule, p, runId)), {
            store: store!,
            ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
          });
        }
        wrote += chunk.length;
        shown += chunk.filter(isVisibleRecord).length;
      }
      let moved = 0;
      if (!overBudget && localDir !== null) {
        for (const move of plan.moves) {
          moveAside(localDir, move, started);
          moved += 1;
        }
      }
      if (wrote > 0) {
        stale = true;
        if (shown > 0) visible = true;
      }
      if (backoffs.delete(rule.id)) backoffChanged = true;
      settle({
        rule: rule.id,
        status: overBudget ? "over-budget" : mechanical > 0 ? "repaired" : "converged",
        targets,
        wrote,
        visible: shown,
        moved,
        work: plan.work,
      });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      if (isContentStop(err)) {
        stopped = true;
      } else if (!dry) {
        const failures = (backoffs.get(rule.id)?.failures ?? 0) + 1;
        backoffs.set(rule.id, {
          failures,
          until: started + backoffMs(failures),
          error,
        });
        backoffChanged = true;
      }
      // What a failed rule may have appended before it threw is found again next time.
      stale = true;
      settle({ rule: rule.id, status: "failed", ...empty, error });
    }
  }

  if (!dry && localDir !== null) {
    try {
      if (backoffChanged) writeBackoffs(localDir, backoffs);
      purgeAttic(localDir, started);
      appendJournal(localDir, journal);
    } catch {
      // the journal is a record for a person; the next pass writes again
    }
  }
  const owing = results.filter(
    (r) =>
      r.status === "failed" ||
      r.status === "backoff" ||
      r.status === "over-budget" ||
      r.status === "waiting" ||
      r.status === "incomplete-read",
  );
  const retryAt = Math.min(
    ...[...backoffs.values()].map((b) => b.until).filter((u) => u > started),
    // Starts wait a stop out by the first back-off; a run by hand goes at once.
    stopped ? started + backoffMs(1) : Number.POSITIVE_INFINITY,
  );
  return {
    runId,
    dry,
    results,
    pending: owing.length > 0,
    retryAt: Number.isFinite(retryAt) ? retryAt : 0,
    visible,
  };
}
