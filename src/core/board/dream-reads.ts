/**
 * What the board's dream step reads from the session logs of this machine
 * (change task-board, WP12; design D6.7 item 7, D8 items 4 and 5, L1, L7).
 *
 * The session adapters read a log only asynchronously, and the dream pass
 * is synchronous, so the logs are read here, before the pass, and handed
 * to the step ({@link BoardDreamReads}, `DreamOptions.boardReads`), which
 * judges them inside the pass with the board read again there.
 *
 *  - **Refusals first.** Inside a caller's scope below local reach, and on
 *    a machine with no store or without the private partition, nothing is
 *    read and the answer is `null` (L2, L3).
 *  - **The enumeration** (`enumerateSessionLogs`): how many logs of this
 *    machine are admitted to this store, and how many are withheld (other
 *    workspaces'). Counts only: no path leaves this module.
 *  - **The relayed quotes' sessions.** The session ids of the relayed
 *    quotes (`checked: false`) of this device's open cards, the sessions of
 *    the most recently changed cards first; for each, every log of this
 *    machine that names it (review of WP12, ruling 6), admitted or not (a
 *    relayed quote is checked, never offered), each read through the
 *    session adapters (`readSessionTurns`), at most
 *    {@link SESSION_LOGS_PER_PASS} logs in all; a session whose logs do
 *    not all fit is left to a later pass.
 *  - **The open offers' logs.** The logs this device's open
 *    `board-candidates` items point to, read the way the serve reads them
 *    (`readPointedLog`): an accepted item's read is what its apply at the
 *    top of the pass takes (`boardReads` of its context), and every item's
 *    is counted by the production, read or not readable now (review of
 *    WP14, ruling 4).
 *
 * **What is read first, and for how long.** The reads take at most half of
 * what is left of the pass ({@link boardDreamReadsBoundMs}); the pass keeps
 * the rest. The logs accepted answers point to come first and apart from
 * the enumeration, all of them, the smallest first, in at most {@link APPLIED_SHARE} of that
 * time: an answer an agent already gave is applied however many logs the
 * machine holds, and one there was no time for stays accepted and moves up
 * as those before it are applied. Then the enumeration and the turns of its
 * logs, each log read as soon as it is hashed, in at most half of the time
 * left then: a long one is handed over as far as it was read (`cut`), so it
 * keeps none of the logs after it waiting and is offered range by range, and
 * one that reached no new turn lets the others go first in the next pass; a
 * scan cut by its time hands over what it has, with the place the next pass
 * goes on from. Last, the
 * waiting items' logs. The clock is asked between two logs and between two
 * turns: reading a file that is in memory lets no timer run. The timers are
 * for a read that hangs (a stalled file system).
 *
 * It never throws: what was read before a failure or the bound is handed
 * over, a log cut in the middle counts neither as read nor as unreadable,
 * and a pass that got nothing is handed no reads and says so in its board
 * line (WP14 14.0). The four callers of a live `dream()` (`o2b dream run`,
 * `o2b brain dream`, the maintenance lane's dream task, the `brain_dream`
 * tool) await it beside their `prepareClosedQuestions` call, which reads no
 * session log.
 *
 * The shape of what it hands over (`BoardDreamReads`) is the step's own
 * (`dream-step.ts`), so the step, which the digest readers reach, imports
 * nothing of the session logs. Nothing here writes anything.
 */

import { privateWithheld } from "../store/caller-reach.ts";
import {
  claudeSessionRootsSettingOf,
  requireBoardHost,
  type BoardHost,
  type SessionRootsContext,
} from "../paths/index.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { realPathKeyLookup, realPathResolver } from "../fs/index.ts";
import { readLocal } from "./action-writes.ts";
import type { BoardTopicFold } from "./fold-types.ts";
import type { DreamWorkState } from "../dream/index.ts";
import { requireBoardDream, type BoardDreamFunctions } from "./board-item-spec.ts";
import {
  readPointedLog,
  type BoardOfferLog,
  type BoardPointedLog,
} from "./board-candidates-operation.ts";
import { BOARD_CANDIDATES_OPERATION } from "./board-item-spec.ts";
import { openCard } from "./dream-step.ts";
import type { BoardDreamReads, BoardSessionLogs, BoardSessionRead } from "../dream/index.ts";
import type { BoardCard } from "./fold-types.ts";
import { readSessionTurns, type SourceTurn } from "./provenance.ts";
import {
  boardConfigPath,
  boardHeld,
  boardStoreOf,
  boardTopicFoldOf,
  configPathOption,
  requireBoardStoreTarget,
  type BoardStoreTarget,
} from "./read.ts";
import { ENUMERATION_HOST, enumerateSessionLogs, SESSION_LOGS_PER_PASS } from "./session-logs.ts";
import {
  offerOpen,
  offerRange,
  readScanLedger,
  reconcileOffers,
  type ScanEntry,
  type ScanPlace,
} from "./scan-ledger.ts";

/** The store and its configuration, the host, and the reader of the queue. */
export type ReadBoardDreamLogsOptions = BoardStoreTarget & {
  /** The machine to ask (its home folder and environment); the host's own when absent. */
  readonly host?: SessionRootsContext;
  /** The session facts and view target resolution the caller supplies. */
  readonly boardHost: BoardHost;
  readonly dream: Pick<BoardDreamFunctions, "readDreamWork">;
  /** What is left of the pass's safeguard, in ms, when the reads begin; `null` for no deadline. */
  readonly leftMs: number | null;
  /** The clock the bound is measured on, in ms; the process's own when absent. */
  readonly now?: () => number;
};

/** The most the reads may take where the pass has no deadline: a bound for a read that hangs. */
export const BOARD_DREAM_READS_UNBOUNDED_MS = 600_000;

/** The share of the reads' time the logs of accepted answers may take; the scan always keeps the rest. */
const APPLIED_SHARE = 3 / 4;
/** The share of what is then left in which the logs are judged; the rest hashes and reads the admitted ones. */
const JUDGE_SHARE = 1 / 2;

/** The longest a timer of the process waits; one set for longer fires at once. */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * The most the reads may take with `leftMs` left of the pass (`null`: no deadline): half of it,
 * and never more than a timer can hold.
 */
export function boardDreamReadsBoundMs(leftMs: number | null): number {
  if (leftMs === null) return BOARD_DREAM_READS_UNBOUNDED_MS;
  return Math.min(MAX_TIMER_MS, Math.max(0, Math.floor(leftMs / 2)));
}

/** The session ids of the relayed quotes of this device's open cards, most recently changed card first. */
export function relayedSessions(cards: Iterable<BoardCard>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const ordered = [...cards].filter(openCard).toSorted((a, b) => b.updatedMs - a.updatedMs);
  for (const card of ordered) {
    for (const { entry } of card.evidence) {
      const session = entry.session;
      if (entry.checked || session === null || session === "" || seen.has(session)) continue;
      seen.add(session);
      out.push(session);
    }
  }
  return out;
}

/** What the reads ask of the host, the enumeration and the turns included. */
const READS_HOST = Object.freeze([
  "environment",
  "homeFolder",
  "machineConfig",
  ...ENUMERATION_HOST,
] as const);

/** The machine the host runs on, with the operator's extra session roots. */
function machineOf(boardHost: BoardHost, configPath: string | undefined): SessionRootsContext {
  const env = boardHost.environment();
  return {
    home: env["HOME"] ?? boardHost.homeFolder(),
    env,
    claudeSessionRoots: claudeSessionRootsSettingOf(() => boardHost.machineConfig(configPath), env)
      .roots,
  };
}

/** What the reads hold so far; nothing is added once they were handed over. */
interface ReadsSoFar {
  closed: boolean;
  storeId: string;
  admitted: number;
  withheld: number;
  scan: "none" | "part" | "whole";
  scanAfter: ScanPlace | null | undefined;
  readonly sessions: Map<string, BoardSessionLogs>;
  readonly logs: BoardOfferLog[];
  readonly applied: Map<string, BoardPointedLog>;
  readonly pointed: Map<string, boolean>;
}

/** The time of the reads, on the caller's clock. */
interface ReadsTime {
  readonly left: () => number;
}

/** `work`, or `undefined` once `ms` passed without it: it runs on, and may still land. */
async function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), Math.max(0, ms));
  });
  try {
    return await Promise.race([work, bound]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Read what the board's dream step needs of this machine's session logs
 * (see the module docblock); `null` for no reads: below local reach or
 * where the board is not held, before anything is read, and when nothing
 * could be read in the time. Never throws.
 */
export async function readBoardDreamLogs(
  vault: string | null,
  options: ReadBoardDreamLogsOptions,
): Promise<BoardDreamReads | null> {
  const boardHost = requireBoardHost(options.boardHost, "readBoardDreamLogs", READS_HOST);
  requireBoardStoreTarget(options, "readBoardDreamLogs");
  const { readDreamWork } = requireBoardDream(options.dream, "readBoardDreamLogs", [
    "readDreamWork",
  ]);
  const now = options.now ?? (() => performance.now());
  const end = now() + boardDreamReadsBoundMs(options.leftMs);
  const time: ReadsTime = { left: () => end - now() };
  const so: ReadsSoFar = {
    closed: false,
    storeId: "",
    admitted: 0,
    withheld: 0,
    scan: "none",
    scanAfter: undefined,
    sessions: new Map(),
    logs: [],
    applied: new Map(),
    pointed: new Map(),
  };
  try {
    if (privateWithheld()) return null;
    const store = boardStoreOf(options);
    if (store === null || !boardHeld(store)) return null;
    so.storeId = store.storeId;
    // As `discoverSessions` asks this machine: the home folder its environment
    // names, and the operator's extra Claude Code session roots carried in
    // (`claude_session_roots` in the machine config, or its environment twin).
    // The reads are fail-soft, so a machine config that cannot be read leaves
    // the extra roots out rather than failing the pass.
    const configPath = boardConfigPath(options);
    const host = options.host ?? machineOf(boardHost, configPath);
    await within(
      readLogs(so, time, {
        vault,
        store,
        host,
        boardHost,
        configPath,
        readDreamWork,
        foldTopics: boardTopicFoldOf(options),
      }),
      time.left(),
    );
  } catch {
    // What was read before the failure is handed over below.
  }
  so.closed = true;
  if (so.scan === "none" && so.logs.length === 0 && so.pointed.size === 0) return null;
  // A scan that hung or failed after it had read logs hands those over as a part.
  const scan = so.scan === "none" && so.logs.length > 0 ? "part" : so.scan;
  return {
    storeId: so.storeId,
    admitted: Math.max(so.admitted, so.logs.length),
    withheld: so.withheld,
    sessions: so.sessions,
    logs: so.logs,
    applied: so.applied,
    pointed: so.pointed,
    ...(scan !== "whole" ? { scan } : {}),
    ...(so.scanAfter !== undefined ? { scanAfter: so.scanAfter } : {}),
  };
}

/** The reads themselves, of `store` on the machine `host`, into `so`. */
async function readLogs(
  so: ReadsSoFar,
  time: ReadsTime,
  input: {
    readonly foldTopics: BoardTopicFold["foldTopics"];
    readonly vault: string | null;
    readonly store: StoreHandle;
    readonly host: SessionRootsContext;
    readonly boardHost: BoardHost;
    readonly configPath: string | undefined;
    readonly readDreamWork: BoardDreamFunctions["readDreamWork"];
  },
): Promise<void> {
  const { vault, store, host, boardHost, configPath, readDreamWork, foldTopics } = input;
  const over = (): boolean => so.closed || time.left() <= 0;
  const queued = readDreamWork(store);
  // The accepted answers first, apart from everything that grows with the machine's history.
  const scanTime = time.left() * (1 - APPLIED_SHARE);
  // The small ones first: a log no pass has time for keeps none of the others waiting.
  const answers = openOffers(store, queued, true).toSorted((a, b) => sizeOf(a) - sizeOf(b));
  const appliedTime: ReadsTime = { left: () => time.left() - scanTime };
  const behind = await readOffers(so, answers, boardHost, appliedTime);
  // A slow one that was left behind gets what the others did not need.
  if (behind.length > 0) await within(Promise.allSettled(behind), appliedTime.left());
  const local = readLocal(store, foldTopics);
  const wanted = relayedSessions(local.fold.cards.values()).slice(0, SESSION_LOGS_PER_PASS);
  // The ledger as the production will reconcile it: a log with an open offer takes no slot
  // (review of WP14, ruling 5). An accepted offer is applied at the top of this pass and
  // may complete or return its turns there, so its log keeps its slot and no size.
  const reconciled = reconcileOffers(readScanLedger(store.storeId), queued);
  // A sibling profile folder can spell a log otherwise than its ledger entry
  // was recorded: the entry still counts for the log by real path.
  const realOf = realPathResolver();
  const ledgerKeyOf = realPathKeyLookup(Object.keys(reconciled.entries), realOf);
  const applying = new Set(
    Object.entries(reconciled.entries)
      .filter(([, entry]) => {
        const id = entry.outstanding?.item;
        return id !== undefined && queued.items.get(id)?.state === "accepted";
      })
      .map(([path]) => path),
  );
  const judgeEnd = time.left() * (1 - JUDGE_SHARE);
  let turnsCut = false;
  // The first long log has the largest share of the time, each after it half of what is left then;
  // one read whole takes nothing from it.
  let largest: "first" | "later" = "first";
  // Where the next search begins when that log reached no new turn: it then comes behind its kind.
  let behindStuck: ScanPlace | undefined;
  const found = await enumerateSessionLogs({
    vault,
    store,
    foldTopics,
    host,
    boardHost,
    ...configPathOption(configPath),
    sessions: new Set(wanted),
    seen: new Set(Object.keys(reconciled.entries)),
    open: new Set(
      Object.entries(reconciled.entries)
        .filter(([path, entry]) => entry.outstanding !== null && !applying.has(path))
        .map(([path]) => path),
    ),
    offeredSizes: new Map(
      Object.entries(reconciled.offered ?? {}).filter(([path]) => !applying.has(path)),
    ),
    ...(reconciled.scanAfter !== undefined ? { after: reconciled.scanAfter } : {}),
    stop: (part) => (part === "judge" ? so.closed || time.left() <= judgeEnd : over()),
    // An admitted log's turns, for the production of its offer (WP14).
    each: async (log) => {
      // At the path its bytes were read at (the real path the index's checks
      // judged, for an indexed log a root also finds), never its spelling again.
      // It has half of the time that remains, and the logs after it the rest: a long one is
      // left at the turn it reached, one that hangs by the timer.
      const rest = Math.max(0, time.left() / 2);
      const reached: SourceTurn[] = [];
      const read = await within(
        readSessionTurns(log.readPath ?? log.path, boardHost.sessions, {
          stop: () => so.closed || time.left() <= rest,
          into: reached,
        }),
        rest,
      );
      if (read === null || so.closed) return;
      const cut = read === undefined || read.cut === true;
      // Of a read the timer left behind, what it reached; it adds nothing once this is handed
      // over (`stop`).
      const turns = read?.turns ?? reached;
      const share = largest;
      if (cut) largest = "later";
      turnsCut ||= cut;
      const ledgerKey = ledgerKeyOf(log.path);
      const entry = ledgerKey === undefined ? undefined : reconciled.entries[ledgerKey];
      if (cut && share === "first" && !reachesNew(entry, turns)) {
        // New logs are read from the place on, those seen before backwards from it
        // (`enumerateSessionLogs`): the place is at this one, or just before it.
        const seen = ledgerKey !== undefined;
        behindStuck = {
          mtimeMs: log.mtimeMs,
          path: log.path,
          ...(seen ? { before: true } : {}),
        };
      }
      so.logs.push({
        path: log.path,
        ...(log.readPath !== undefined ? { readPath: log.readPath } : {}),
        size: log.size,
        session: log.session,
        runtime: log.runtime,
        project: log.project,
        projectVia: log.projectVia,
        turns,
        ...(cut ? { cut: share } : {}),
      });
    },
  });
  if (so.closed) return;
  const cut = found.cutAt !== undefined || found.hashCut === true || turnsCut;
  so.admitted = found.logs.length;
  so.withheld = found.withheld;
  so.scan = cut ? "part" : "whole";
  so.scanAfter = found.cutAt ?? behindStuck ?? null;
  let room = SESSION_LOGS_PER_PASS;
  for (const session of wanted) {
    if (over()) break;
    const paths = found.named.get(session) ?? [];
    // Every log naming the session, or none of it this pass (the bound counts logs).
    if (paths.length === 0 || paths.length > room) continue;
    room -= paths.length;
    const logs: BoardSessionRead[] = [];
    let whole = true;
    for (const path of paths) {
      // oxlint-disable-next-line no-await-in-loop -- one log at a time, bounded by the per-pass limit
      const read = await readSessionTurns(path, boardHost.sessions, { stop: over });
      if (read === null || read.cut === true) whole = false;
      else logs.push({ adapter: read.adapter, turns: read.turns });
    }
    // Cut by the time: not judged at all this pass.
    if (over() && !whole) break;
    if (!so.closed) so.sessions.set(session, { logs, whole });
  }
  // Then the waiting items', to the per-pass limit: whether each reads is what is asked.
  const waiting = openOffers(store, queued, false);
  const limit = Math.max(0, SESSION_LOGS_PER_PASS - so.pointed.size);
  await readOffers(so, waiting.slice(0, limit), boardHost, time);
}

/** Whether `turns` hold one that no offer of the log covered yet, by its ledger `entry`. */
function reachesNew(entry: ScanEntry | undefined, turns: ReadonlyArray<SourceTurn>): boolean {
  const covered = entry?.outstanding?.to ?? entry?.completed ?? null;
  return offerRange({ turns }, { completed: covered, outstanding: null }) !== null;
}

/** This device's open `board-candidates` items in queue order: the accepted ones, or the others. */
function openOffers(
  store: StoreHandle,
  queued: DreamWorkState,
  accepted: boolean,
): ReadonlyArray<OpenOffer> {
  const out: OpenOffer[] = [];
  for (const id of queued.order) {
    const item = queued.items.get(id)!;
    if (!offerOpen(item) || (item.state === "accepted") !== accepted) continue;
    if (item.body.operation !== BOARD_CANDIDATES_OPERATION) continue;
    if (item.record.device !== store.device) continue;
    out.push({ id, accepted, path: item.body.subject, payload: item.body.payload });
  }
  return out;
}

/** The bytes of the log that `offer` covers. */
const sizeOf = (offer: OpenOffer): number => Number(offer.payload["size"]) || 0;

interface OpenOffer {
  readonly id: string;
  readonly accepted: boolean;
  readonly path: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

/**
 * Read the logs `offers` point to, one after the other while `time` lasts:
 * an accepted item's read goes to `applied`, the turns its apply takes (an
 * item holds a pointer, never the session's text; lead ruling on the report
 * of WP14's second part, part B), a log gone or changed read as `changed`;
 * `pointed` holds, for every item read, whether its log read now (`false`:
 * it cannot be read whole now, and an accepted item then waits accepted for
 * a later pass), what the production counts unread passes with (review of
 * WP14, ruling 4). A read cut by the time is in neither: it says nothing of
 * the log. One that hangs is left after half of the time that remains, so
 * the logs after it are read too, and still counts when it lands in time:
 * the answer is the reads left behind so.
 */
async function readOffers(
  so: ReadsSoFar,
  offers: ReadonlyArray<OpenOffer>,
  boardHost: BoardHost,
  time: ReadsTime,
): Promise<ReadonlyArray<Promise<true>>> {
  const over = (): boolean => so.closed || time.left() <= 0;
  const behind: Array<Promise<true>> = [];
  for (const offer of offers) {
    if (over()) break;
    const read = readPointedLog(offer.path, offer.payload, boardHost.sessions, over).then(
      (log): true => {
        if (so.closed || (log === null && over())) return true;
        so.pointed.set(offer.id, log !== null);
        if (log !== null && offer.accepted) so.applied.set(offer.id, log);
        return true;
      },
    );
    // A read left behind that fails later fails nothing; one waited for is caught by the caller.
    read.catch(() => undefined);
    // oxlint-disable-next-line no-await-in-loop -- one log at a time, bounded by the time
    if ((await within(read, time.left() / 2)) === undefined) behind.push(read);
  }
  return behind;
}
