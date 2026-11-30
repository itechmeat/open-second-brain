/**
 * The shared handler of the pulse board (design D8, D9, D12 server
 * half, D15): `pulseRead` and `pulseWrite`, behind the tool
 * `brain_pulse` and the verb `o2b brain pulse`.
 *
 * A write, in this order:
 *
 *  1. whole-call refusals: `child-session` (the process runs as a child
 *     session), `not-on-store`, `no-group` (an agent with no group);
 *  2. the board lock (`busy` past the store lock wait); inside it, read
 *     `shared/pulse` whole (`incomplete-read` otherwise), raise the
 *     device clock to the newest record read, and fold;
 *  3. the lines, then every change in index order, each against the
 *     working copy that holds the effects of the earlier accepted ones
 *     (`outcomes.ts`); any refusal refuses the whole call;
 *  4. one append of every record: a due slot claim, the lines, each
 *     change's records, then the archive records and renumberings the
 *     fold shows as due on this device. Every reference names a `ref`
 *     minted here or a record already in the store;
 *  5. the lock is released, the snapshot refreshed, and the answer built
 *     from it.
 *
 * Nothing else of the store is read, and no record is ever written to
 * `private`: a text that holds a private region is refused before any
 * record is built.
 */

import { join } from "node:path";

import { resolveAgentName, readDeviceId } from "../config.ts";
import { buildRecord, type StoreRecord } from "../store/envelope.ts";
import { observeClock } from "../store/clock-store.ts";
import type { DualWriteRecord } from "../store/dual-write.ts";
import { prepareRecords } from "../store/fold.ts";
import { parseHlc } from "../store/hlc.ts";
import { LockBusyError, withLocalLock } from "../store/local-lock.ts";
import { inspectStore, openStore, type StoreHandle } from "../store/store-open.ts";
import { resolveConfiguredStoreRoot } from "../store/store-paths.ts";
import { storeWrite } from "../store/store-write.ts";
import { newUlid } from "../store/ulid.ts";
import { DEFAULT_VIEW_LANGUAGE } from "../view/i18n.ts";
import {
  PULSE_ARCHIVE_KIND,
  PULSE_CHILD_ROLE,
  PULSE_ITEM_KIND,
  PULSE_NUMBER_KIND,
  PULSE_SLOT_KIND,
  PULSE_STATE_DIR,
  PULSE_STREAM,
  PULSE_WRITE_LOCK,
  CHILD_SESSION_MESSAGE,
  SESSION_ROLE_ENV,
  type PulseAction,
  type PulseAuthority,
  type PulseOutcome,
  type PulseRecordKind,
  type PulseRefusalReason,
} from "./constants.ts";
import { PulseFolder, foldPulse, readPulseRecords } from "./fold.ts";
import { pulseAllocator, dueRenumbers, lookupPulseNumber, parsePulseNumber } from "./numbers.ts";
import {
  planChange,
  planLines,
  type PulseChangeInput,
  type ChangeRefusal,
  type PlannedRecord,
} from "./outcomes.ts";
import {
  compactBoard,
  fullItem,
  repliesOf,
  type PulseReply,
  type CompactBoard,
  type CompactItem,
  type FullItem,
} from "./read.ts";
import { readPulseSnapshot, refreshPulse } from "./snapshot.ts";
import type { LinesInput } from "./text-shape.ts";
import type { PulseSnapshot } from "./types.ts";

/** Who calls, as the tool or the verb resolved it; never named by the caller. */
export interface PulseCaller {
  /** The caller's group key; `null` when its directory gives none. */
  readonly group: string | null;
  /** The agent its records carry; absent: the configured agent name. */
  readonly agent?: string;
  /** The session stamp its records carry, `null` for none. */
  readonly session: string | null;
  /** `agent` from the tool, `human` from the verb. */
  readonly authority: PulseAuthority;
}

export interface PulseCall {
  readonly caller: PulseCaller;
  /** The machine config the store root, the device and the agent name are read from. */
  readonly configPath?: string;
}

export interface PulseWriteInput {
  readonly lines?: LinesInput;
  readonly changes?: ReadonlyArray<PulseChangeInput>;
}

export interface PulseReadInput {
  readonly scope?: "project" | "all";
  readonly numbers?: ReadonlyArray<string>;
}

/** A refused call (design D8). */
export interface PulseRefusal {
  readonly status: "refused";
  readonly reason: PulseRefusalReason;
  readonly message: string;
  readonly refusals: ReadonlyArray<ChangeRefusal>;
}

export interface PulseResult {
  readonly index: number;
  readonly action: string;
  readonly number: string | null;
  readonly outcome: PulseOutcome;
}

export type PulseWriteAnswer =
  | PulseRefusal
  | {
      readonly status: "ok";
      readonly language: string;
      readonly group: string | null;
      readonly lines: PulseOutcome | null;
      readonly results: ReadonlyArray<PulseResult>;
      readonly board: CompactBoard;
      readonly replies: ReadonlyArray<PulseReply>;
      readonly open_by_agent: Readonly<Record<string, number>>;
      /**
       * Present when the records were appended but the board could not be
       * folded again after them: the write stands (a retry writes nothing
       * twice), the board, replies and counts are then empty.
       */
      readonly board_error?: string;
    };

export interface PulseReadGroup extends CompactBoard {
  readonly project: string;
  readonly open_by_agent: Readonly<Record<string, number>>;
}

export type PulseReadAnswer =
  | PulseRefusal
  | {
      readonly status: "ok";
      readonly language: string;
      readonly group: string | null;
      readonly scope: "project" | "all";
      readonly groups: ReadonlyArray<PulseReadGroup>;
      readonly replies: ReadonlyArray<PulseReply & { readonly project: string }>;
      readonly incomplete?: ReadonlyArray<string>;
    }
  | {
      readonly status: "ok";
      readonly language: string;
      readonly items: ReadonlyArray<FullItem>;
      readonly unknown: ReadonlyArray<string>;
      readonly incomplete?: ReadonlyArray<string>;
    };

export type { CompactItem };

const refused = (
  reason: PulseRefusalReason,
  message: string,
  refusals: ReadonlyArray<ChangeRefusal> = [],
): PulseRefusal => ({ status: "refused", reason, message, refusals });

/** The store of this machine, or why the board is not here (design D15). */
export function openPulseStore(
  configPath?: string,
): { readonly store: StoreHandle } | { readonly store: null; readonly cause: string } {
  try {
    const { root } = resolveConfiguredStoreRoot(configPath);
    if (inspectStore(root) === null) {
      return {
        store: null,
        cause: `there is no brain store at ${root}; run \`o2b store init\` on one machine`,
      };
    }
    const device = readDeviceId(configPath ?? null);
    if (device === null) {
      return {
        store: null,
        cause:
          "this machine has no device id; set device_id in the machine config or O2B_DEVICE_ID",
      };
    }
    return { store: openStore({ root, device }) };
  } catch (err) {
    return { store: null, cause: err instanceof Error ? err.message : String(err) };
  }
}

const notOnStore = (cause: string): PulseRefusal =>
  refused(
    "not-on-store",
    `the pulse board needs the brain store, and this machine is not on it: ${cause}`,
  );

const BUSY_MESSAGE =
  "another process holds the pulse board's lock; retry in a moment, or allow a longer wait " +
  "with OPEN_SECOND_BRAIN_LOCK_WAIT_MS=<milliseconds>";

const NO_GROUP_MESSAGE =
  "this session's working directory names no project, so it may read the pulse board but " +
  "not write it";

function incompleteMessage(shards: ReadonlyArray<string>): string {
  return (
    `the pulse board's stream cannot be read whole (${shards.join(", ")}); run ` +
    "`o2b brain doctor` and retry once sync has delivered it"
  );
}

/** Whether this process runs as a child session (design D12). */
export function isChildSession(): boolean {
  return process.env[SESSION_ROLE_ENV] === PULSE_CHILD_ROLE;
}

interface WriteDone {
  readonly lines: PulseOutcome | null;
  readonly results: ReadonlyArray<PulseResult>;
}

/** Write to the board (design D8). */
export function pulseWrite(call: PulseCall, input: PulseWriteInput): PulseWriteAnswer {
  if (isChildSession()) return refused("child-session", CHILD_SESSION_MESSAGE);
  const opened = openPulseStore(call.configPath);
  if (opened.store === null) return notOnStore(opened.cause);
  const { caller } = call;
  if (caller.authority === "agent" && caller.group === null)
    return refused("no-group", NO_GROUP_MESSAGE);
  const store = opened.store;
  const agent = caller.agent ?? resolveAgentName(call.configPath);
  let done: WriteDone | PulseRefusal;
  try {
    done = withLocalLock(join(store.deviceStateDir, PULSE_STATE_DIR, PULSE_WRITE_LOCK), () =>
      writeLocked(store, call, agent, input),
    );
  } catch (err) {
    if (err instanceof LockBusyError) return refused("busy", BUSY_MESSAGE);
    throw err;
  }
  if ("status" in done) return done;
  // The records are committed: whatever the refresh meets, the write
  // answers `ok` with what it recorded, or an agent would retry it.
  let snapshot: PulseSnapshot | null = null;
  let boardError: string | null = null;
  try {
    snapshot = refreshPulse(store, {
      now: Date.now,
      ...(call.configPath !== undefined ? { configPath: call.configPath } : {}),
    }).snapshot;
  } catch (err) {
    boardError =
      "the write is recorded, but the board could not be rebuilt after it " +
      `(${err instanceof Error ? err.message : String(err)}); run \`o2b brain doctor\``;
  }
  const group =
    snapshot === null || caller.group === null
      ? undefined
      : snapshot.groups.find((g) => g.project === caller.group);
  return {
    status: "ok",
    language: snapshot?.language ?? readPulseSnapshot(store)?.language ?? DEFAULT_VIEW_LANGUAGE,
    group: caller.group,
    lines: done.lines,
    results: done.results,
    board: compactBoard(group),
    replies: repliesOf(group),
    open_by_agent: group?.open_by_agent ?? {},
    ...(boardError !== null ? { board_error: boardError } : {}),
  };
}

/** Steps 2 to 4 of a write, under the board lock. */
function writeLocked(
  store: StoreHandle,
  call: PulseCall,
  agent: string,
  input: PulseWriteInput,
): WriteDone | PulseRefusal {
  const read = readPulseRecords(store);
  if (read.unreadable.length > 0)
    return refused("incomplete-read", incompleteMessage(read.unreadable));
  const prepared = prepareRecords(read.records);
  const folder = new PulseFolder();
  for (const record of prepared.records) folder.add(record);
  for (const record of prepared.pending) folder.observe(record);
  const now = Date.now();
  let view = folder.finish(now);
  if (view.newest !== null)
    observeClock(store.deviceStateDir, store.device, parseHlc(view.newest.hlc)!);

  // Working records order after every record read, in call order.
  const newestHlc = view.newest === null ? null : parseHlc(view.newest.hlc)!;
  const physical = Math.max(now, newestHlc === null ? 0 : newestHlc.physical + 1);
  let counter = 0;
  const authority = call.caller.authority;
  const working = (planned: PlannedRecord): StoreRecord =>
    buildRecord({
      hlc: { physical, counter: counter++ },
      device: store.device,
      agent,
      kind: planned.kind,
      body: { ...planned.body, authority },
    });
  const mint = (): string => newUlid(now);
  const allocator = pulseAllocator(view, store.device, mint);
  let claimed: PlannedRecord | null = null;
  const take = () => {
    if (allocator.claim !== null && claimed === null) {
      claimed = {
        kind: PULSE_SLOT_KIND,
        body: {
          ref: allocator.claim.ref,
          slot: allocator.claim.slot,
          replaces: allocator.claim.replaces,
        },
      };
      folder.add(working(claimed));
    }
    return allocator.take();
  };
  const apply = (records: ReadonlyArray<PlannedRecord>): void => {
    for (const r of records) folder.add(working(r));
    if (records.length > 0) view = folder.finish(now);
  };

  const refusals: ChangeRefusal[] = [];
  const ctx = () => ({
    view,
    group: call.caller.group,
    authority,
    session: call.caller.session,
    mint,
  });
  const lines = planLines(ctx(), input.lines);
  const linesRecords: PlannedRecord[] = [];
  if (lines.refusal !== null) refusals.push(lines.refusal);
  else {
    linesRecords.push(...lines.records);
    apply(lines.records);
  }
  const results: PulseResult[] = [];
  const changeRecords: PlannedRecord[] = [];
  for (const [index, change] of (input.changes ?? []).entries()) {
    const plan = planChange(ctx(), change, index);
    if (plan.refusal !== null) {
      refusals.push(plan.refusal);
      continue;
    }
    let records = plan.records;
    let number = plan.number;
    if (plan.raises === true) {
      const next = take();
      number = next.number;
      records = records.map((r) =>
        r.kind === PULSE_ITEM_KIND
          ? { kind: r.kind, body: { ref: mint(), claim: next.claim, n: next.n, ...r.body } }
          : r,
      );
    }
    changeRecords.push(...records);
    apply(records);
    results.push({
      index,
      action: change.action as PulseAction,
      number,
      outcome: plan.outcome,
    });
  }
  if (refusals.length > 0) {
    const first = refusals[0]!;
    return refused(first.reason, first.message, refusals);
  }

  // What the working copy shows as due once every change applied: archive records (so a
  // checkpoint declared again finds nothing left to write), and renumberings of this
  // device's displaced items.
  const tail: PlannedRecord[] = view.dueArchives.map((due) => ({
    kind: PULSE_ARCHIVE_KIND,
    body: { item: due.item, round: due.round, reason: due.reason, closes: due.closes },
  }));
  for (const item of dueRenumbers(view, store.device)) {
    const next = take();
    tail.push({ kind: PULSE_NUMBER_KIND, body: { item, claim: next.claim, n: next.n } });
  }
  const all = [...(claimed === null ? [] : [claimed]), ...linesRecords, ...changeRecords, ...tail];
  if (all.length > 0) {
    const records: DualWriteRecord[] = all.map((r) => ({
      stream: PULSE_STREAM,
      kind: r.kind as PulseRecordKind,
      agent,
      scope: null,
      topic: null,
      body: { ...r.body, authority },
    }));
    storeWrite(() => records, call.configPath !== undefined ? { configPath: call.configPath } : {});
  }
  return { lines: lines.refusal === null ? lines.outcome : null, results };
}

/** Read the board (design D8). */
export function pulseRead(call: PulseCall, input: PulseReadInput): PulseReadAnswer {
  const opened = openPulseStore(call.configPath);
  if (opened.store === null) return notOnStore(opened.cause);
  const store = opened.store;
  if (input.numbers !== undefined) {
    const parsed = input.numbers.map((text) => parsePulseNumber(text));
    const bad = parsed.findIndex((p) => p === null);
    if (bad >= 0) {
      const number = input.numbers[bad]!;
      const message = `numbers[${bad}] (${number}) is not an item number such as 12, 2.1 or 1@dev-b`;
      return refused("invalid", message, [
        { index: bad, action: null, number, reason: "invalid", field: "numbers", message },
      ]);
    }
  }
  const refreshed = refreshPulse(store, {
    now: Date.now,
    ...(call.configPath !== undefined ? { configPath: call.configPath } : {}),
  });
  const language = refreshed.snapshot.language;
  if (input.numbers !== undefined) {
    // The refresh's own fold when it folded; else one read, whose
    // unreadable shards join `incomplete` too.
    let fold = refreshed.fold;
    let unreadable = refreshed.incomplete;
    if (fold === undefined) {
      const read = readPulseRecords(store);
      fold = foldPulse(read.records, { now: Date.now() });
      unreadable = [...new Set([...unreadable, ...read.unreadable])];
    }
    const incomplete = unreadable.length > 0 ? { incomplete: unreadable } : {};
    const items: FullItem[] = [];
    const seen = new Set<string>();
    const unknown: string[] = [];
    for (const text of input.numbers) {
      const found = lookupPulseNumber(fold, parsePulseNumber(text)!);
      if (found.items.length === 0) unknown.push(text);
      for (const id of found.items) {
        if (seen.has(id)) continue;
        seen.add(id);
        items.push(fullItem(fold.items.get(id)!));
      }
    }
    return { status: "ok", language, items, unknown, ...incomplete };
  }
  const incomplete = refreshed.incomplete.length > 0 ? { incomplete: refreshed.incomplete } : {};
  const group = call.caller.group;
  const scope = input.scope === "all" || group === null ? "all" : "project";
  const groups = refreshed.snapshot.groups.filter((g) => scope === "all" || g.project === group);
  return {
    status: "ok",
    language,
    group,
    scope,
    groups: groups.map((g) => ({
      project: g.project,
      ...compactBoard(g),
      open_by_agent: g.open_by_agent,
    })),
    replies: groups.flatMap((g) => repliesOf(g).map((r) => ({ ...r, project: g.project }))),
    ...incomplete,
  };
}
