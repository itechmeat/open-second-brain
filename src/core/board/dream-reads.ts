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
 *    `board-candidates` items point to, the accepted ones first, read the
 *    way the serve reads them (`readPointedLog`): an accepted item's read
 *    is what its apply at the top of the pass takes (`boardReads` of its context),
 *    and every item's is counted by the production, read or not readable
 *    now (review of WP14, ruling 4).
 *
 * It never throws and is bounded ({@link BOARD_DREAM_READS_BOUND_MS}): a
 * failure, or a read past the bound, is no reads, so the pass runs and its
 * board line says the logs were not read (WP14 14.0). The four callers of a
 * live `dream()` (`o2b dream run`, `o2b brain dream`, the maintenance
 * lane's dream task, the `brain_dream` tool) await it beside their
 * `prepareClosedQuestions` call, which reads no session log.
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
import { readSessionTurns } from "./provenance.ts";
import {
  boardConfigPath,
  boardHeld,
  boardStoreOf,
  boardTopicFoldOf,
  configPathOption,
  requireBoardStoreTarget,
  type BoardStoreTarget,
} from "./read.ts";
import { offerOpen } from "./scan-ledger.ts";
import { ENUMERATION_HOST, enumerateSessionLogs, SESSION_LOGS_PER_PASS } from "./session-logs.ts";
import { readScanLedger, reconcileOffers } from "./scan-ledger.ts";

/** The store and its configuration, the host, and the reader of the queue. */
export type ReadBoardDreamLogsOptions = BoardStoreTarget & {
  /** The machine to ask (its home folder and environment); the host's own when absent. */
  readonly host?: SessionRootsContext;
  /** The session facts and view target resolution the caller supplies. */
  readonly boardHost: BoardHost;
  readonly dream: Pick<BoardDreamFunctions, "readDreamWork">;
};

/**
 * The most the reads may take (change task-board, WP14 14.0): past it the
 * answer is no reads, the pass runs without them (expiry, the quiet
 * questions and the triggers still run) and its board line says that the
 * session logs of this machine were not read in this pass. Twenty logs of
 * a megabyte are read in well under a second; the bound is for a read that
 * hangs (a stalled file system), so it never holds a dream worker for ever:
 * its timer keeps the process turning until then, and a caller's way of
 * recording its outcome (a signal, an error, its end) is unchanged.
 */
export const BOARD_DREAM_READS_BOUND_MS = 20_000;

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

/**
 * Read what the board's dream step needs of this machine's session logs
 * (see the module docblock); `null` for no reads: below local reach or
 * where the board is not held, before anything is read, and on any
 * failure or past {@link BOARD_DREAM_READS_BOUND_MS}. Never throws.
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
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (privateWithheld()) return null;
    const store = boardStoreOf(options);
    if (store === null || !boardHeld(store)) return null;
    // As `discoverSessions` asks this machine: the home folder its environment
    // names, and the operator's extra Claude Code session roots carried in
    // (`claude_session_roots` in the machine config, or its environment twin).
    // The reads are fail-soft, so a machine config that cannot be read leaves
    // the extra roots out rather than failing the pass.
    const configPath = boardConfigPath(options);
    const host = options.host ?? machineOf(boardHost, configPath);
    const bound = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), BOARD_DREAM_READS_BOUND_MS);
    });
    return await Promise.race([
      readLogs({
        vault,
        store,
        host,
        boardHost,
        configPath,
        readDreamWork,
        foldTopics: boardTopicFoldOf(options),
      }),
      bound,
    ]);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** The reads themselves, of `store` on the machine `host`. */
async function readLogs(input: {
  readonly foldTopics: BoardTopicFold["foldTopics"];
  readonly vault: string | null;
  readonly store: StoreHandle;
  readonly host: SessionRootsContext;
  readonly boardHost: BoardHost;
  readonly configPath: string | undefined;
  readonly readDreamWork: BoardDreamFunctions["readDreamWork"];
}): Promise<BoardDreamReads> {
  const { vault, store, host, boardHost, configPath, readDreamWork, foldTopics } = input;
  const local = readLocal(store, foldTopics);
  const wanted = relayedSessions(local.fold.cards.values()).slice(0, SESSION_LOGS_PER_PASS);
  const queued = readDreamWork(store);
  // The ledger as the production will reconcile it: a log with an open offer takes no slot
  // (review of WP14, ruling 5). An accepted offer is applied at the top of this pass and
  // may complete or return its turns there, so its log keeps its slot and no size.
  const reconciled = reconcileOffers(readScanLedger(store.storeId), queued);
  const applying = new Set(
    Object.entries(reconciled.entries)
      .filter(([, entry]) => {
        const id = entry.outstanding?.item;
        return id !== undefined && queued.items.get(id)?.state === "accepted";
      })
      .map(([path]) => path),
  );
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
  });
  const sessions = new Map<string, BoardSessionLogs>();
  let room = SESSION_LOGS_PER_PASS;
  for (const session of wanted) {
    const paths = found.named.get(session) ?? [];
    // Every log naming the session, or none of it this pass (the bound counts logs).
    if (paths.length === 0 || paths.length > room) continue;
    room -= paths.length;
    const logs: BoardSessionRead[] = [];
    let whole = true;
    for (const path of paths) {
      // oxlint-disable-next-line no-await-in-loop -- one log at a time, bounded by the per-pass limit
      const read = await readSessionTurns(path, boardHost.sessions);
      if (read === null) whole = false;
      else logs.push({ adapter: read.adapter, turns: read.turns });
    }
    sessions.set(session, { logs, whole });
  }
  // The admitted logs' turns, for the production of their offers (WP14).
  const logs: BoardOfferLog[] = [];
  for (const log of found.logs) {
    // At the path its bytes were read at (the real path the index's checks
    // judged, for an indexed log a root also finds), never its spelling again.
    // oxlint-disable-next-line no-await-in-loop -- one log at a time, bounded by the per-pass limit
    const read = await readSessionTurns(log.readPath ?? log.path, boardHost.sessions);
    if (read === null) continue;
    logs.push({
      path: log.path,
      ...(log.readPath !== undefined ? { readPath: log.readPath } : {}),
      size: log.size,
      session: log.session,
      runtime: log.runtime,
      project: log.project,
      projectVia: log.projectVia,
      turns: read.turns,
    });
  }
  const pointed = await readOpenOfferLogs(store, queued, boardHost);
  return {
    storeId: store.storeId,
    admitted: found.logs.length,
    withheld: found.withheld,
    sessions,
    logs,
    applied: pointed.applied,
    pointed: pointed.read,
  };
}

/**
 * The logs this device's open `board-candidates` items point to, at most
 * {@link SESSION_LOGS_PER_PASS}, the accepted items first: `applied` holds
 * the accepted items' reads by item id, the turns their apply takes (an
 * item holds a pointer, never the session's text; lead ruling on the
 * report of WP14's second part, part B), a log gone or changed read as
 * `changed`; `read` holds, for every item read, whether its log read now
 * (`false`: it cannot be read whole now, and an accepted item then waits
 * accepted for a later pass), what the production counts unread passes
 * with (review of WP14, ruling 4).
 */
async function readOpenOfferLogs(
  store: StoreHandle,
  queued: DreamWorkState,
  boardHost: BoardHost,
): Promise<{ applied: Map<string, BoardPointedLog>; read: Map<string, boolean> }> {
  const applied = new Map<string, BoardPointedLog>();
  const read = new Map<string, boolean>();
  // The accepted items first (their apply needs the read), then every other open one.
  for (const accepted of [true, false]) {
    for (const id of queued.order) {
      if (read.size >= SESSION_LOGS_PER_PASS) return { applied, read };
      const item = queued.items.get(id)!;
      if (!offerOpen(item) || (item.state === "accepted") !== accepted) continue;
      if (item.body.operation !== BOARD_CANDIDATES_OPERATION) continue;
      if (item.record.device !== store.device) continue;
      // oxlint-disable-next-line no-await-in-loop -- one log at a time, bounded by the per-pass limit
      const log = await readPointedLog(item.body.subject, item.body.payload, boardHost.sessions);
      read.set(id, log !== null);
      if (log !== null && accepted) applied.set(id, log);
    }
  }
  return { applied, read };
}
