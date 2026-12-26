/**
 * Capture health (change task-board, WP10; design D6.9, L1 to L5, D26
 * `captureHealth`; spec board-capture "Capture health is shown").
 *
 * Computed on read, at local reach only, from three sources:
 *
 *  - **This device's board** (`readBoardFold`, this device's shards only,
 *    L1; or the read `buildBoard` already made): the last capture is the newest record a capture wrote and the
 *    fold applied (a create, an evidence record or a receipt of an agent
 *    or a person, or the card the rule made from observed work; the other
 *    records of the rules and those of a model are no capture). A read
 *    that is not whole names no date and reports no silence, since the
 *    shard it missed may hold a capture.
 *  - **The session lifecycle audit rows** (`session-lifecycle`, written by
 *    a hook: on an unswitched machine the week files under the vault's
 *    `Brain/log`, on a switched one the `reliability-audit` ledger of the
 *    store) and **the session summary digests** (written by the
 *    checkpoint, with the host the caller named): the sessions this device
 *    ran in the last seven days (lead ruling 1 on the review of WP10). A
 *    row or a digest counts only when this device wrote it: on a switched
 *    machine the store row's device is the handle's, on an unswitched one
 *    its week or month file is this device's shard
 *    (`<base>.<device>.jsonl`); a row of an un-sharded legacy file names
 *    no device and counts for none. Only the window is read: this device's
 *    shards of the months (store) or the weeks and months (legacy files)
 *    the seven days touch (ruling 10).
 *  - **The hosts without hooks**: a host a digest of this device names
 *    whose session no lifecycle row of this device recorded gets no
 *    session-start titles. A host is named only when it is a known host id
 *    (the installer's hosts and the session adapters); any other is counted
 *    as another host, never printed (ruling 4).
 *  - **The hosts without cards from observed work** (change
 *    board-observed-work): every host a digest of this device names but
 *    Claude Code with its hooks, the one whose transcript says who typed a
 *    prompt.
 *
 * Silence: sessions seen in the last seven days and no capture in the
 * last fourteen (or none ever), with `board.capture` on and the read
 * whole. The line holds dates, counts and host names only, never a card
 * title, note, quote or project. Below local reach (the caller's `reach`,
 * or an ambient caller scope) and on a machine without the private
 * partition nothing is read and nothing is answered.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { SESSION_LIFECYCLE_AUDIT_DIR } from "../brain/audit-dirs.ts";
import { CONTINUITY_GRAMMAR, continuityLogDir } from "../audit/continuity/store.ts";
import { listShardedFiles } from "../brain/ledger-shards.ts";
import { brainDirs } from "../brain/paths.ts";
import { sessionIdOf } from "../audit/continuity/types.ts";
import {
  SESSION_ADAPTER_ID,
  SESSION_ADAPTER_IDS,
  SETUP_HOST_ID,
  SETUP_HOST_IDS,
} from "../paths/index.ts";
import { TRANSPORT_REACH, type TransportReach } from "../paths/index.ts";
import { AUDIT_WEEK_SHARD_GRAMMAR, isoWeekLabel } from "../reliability/audit.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { DAY_MS, LEDGER_ROW_KIND } from "../store/constants.ts";
import { STORE_PARTITIONS } from "../store-engine/index.ts";
import { DUAL_WRITE_LEDGERS } from "../store/dual-write-records.ts";
import { readSource } from "../store/read/read-context.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { BOARD_RECEIPT_KIND, CARD_CREATE_KIND, CARD_EVIDENCE_KIND } from "./constants.ts";
import type { BoardFold } from "./fold-types.ts";
import {
  boardCaptureOn,
  boardHeld,
  boardShardsUnread,
  boardConfigPath,
  boardStoreOf,
  boardTopicFoldOf,
  readBoardFold,
  requireBoardStoreTarget,
  type BoardRead,
  type BoardStoreTarget,
} from "./read.ts";

/** The window in which sessions count as seen lately. */
export const CAPTURE_HEALTH_SESSION_DAYS = 7;
/** The window with no capture that makes seen sessions a silence. */
export const CAPTURE_HEALTH_SILENT_DAYS = 14;

/** The line's lead, which the text board shows second (design D9.3). */
export const CAPTURE_HEALTH_LEAD = "capture health: ";

export interface CaptureHealth {
  /** The day (`YYYY-MM-DD`, UTC) of this device's last capture; `null` for none, or a read not whole. */
  readonly lastCapture: string | null;
  /** Sessions seen lately and no capture for a while (see the module docblock). */
  readonly silent: boolean;
  /** The known host ids seen lately on this device whose sessions no hook recorded, sorted. */
  readonly hostsWithoutHooks: ReadonlyArray<string>;
  /** How many other host names (no known host id) were seen so, never printed. */
  readonly otherHostsWithoutHooks: number;
  /** The known host ids seen lately on this device that get no cards from observed work, sorted. */
  readonly hostsWithoutObserved: ReadonlyArray<string>;
  /** The line the board shows; `null` when nothing is answered. */
  readonly line: string | null;
}

export type CaptureHealthOptions = BoardStoreTarget & {
  readonly reach: TransportReach;
  readonly now: Date;
  /**
   * This device's board as the caller already read it from `store`
   * (`buildBoard`), so the call makes no second read of the store; read
   * through `readBoardFold` when absent.
   */
  readonly board?: BoardRead;
};

const NOTHING: CaptureHealth = Object.freeze({
  lastCapture: null,
  silent: false,
  hostsWithoutHooks: Object.freeze([]),
  otherHostsWithoutHooks: 0,
  hostsWithoutObserved: Object.freeze([]),
  line: null,
});

const CAPTURE_RECORDS: ReadonlySet<string> = new Set([
  CARD_CREATE_KIND,
  CARD_EVIDENCE_KIND,
  BOARD_RECEIPT_KIND,
]);

/** The host names the line may print: the installer's hosts and the session adapters. */
const KNOWN_HOSTS: ReadonlySet<string> = new Set([...SETUP_HOST_IDS, ...SESSION_ADAPTER_IDS]);

/** The names of the host whose transcripts mark the prompts a person typed. */
const OBSERVED_HOSTS: ReadonlySet<string> = new Set([
  SESSION_ADAPTER_ID.claude,
  SETUP_HOST_ID.claudeCode,
]);

/** The kind of a session summary digest's continuity row (`session-summary.ts`). */
const DIGEST_KIND = "session_summary_digest";

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** The time of the newest capture the fold applied, or `null`. */
function lastCaptureMs(fold: BoardFold): number | null {
  let last: number | null = null;
  for (const entries of fold.history.values()) {
    for (const entry of entries) {
      if (entry.outcome !== "applied" || !CAPTURE_RECORDS.has(entry.kind)) continue;
      // A create of a rule is one from observed work: no other rule may create.
      const observed = entry.actor === "rule" && entry.kind === CARD_CREATE_KIND;
      if (entry.actor !== "agent" && entry.actor !== "human" && !observed) continue;
      if (last === null || entry.atMs > last) last = entry.atMs;
    }
  }
  return last;
}

const monthOf = (ms: number): string => new Date(ms).toISOString().slice(0, 7);

/** The JSON lines of `path`; a file that cannot be read gives none, a torn line is skipped. */
function jsonLines(path: string): unknown[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  const out: unknown[] = [];
  for (const line of text.split(/\r?\n/u)) {
    if (line.trim() === "") continue;
    try {
      out.push(JSON.parse(line) as unknown);
    } catch {
      // A torn line records nothing.
    }
  }
  return out;
}

/**
 * The rows of ledger `ledger` that this device wrote in the window: on a
 * switched machine this device's store shards of the months since
 * `sinceMs`; on an unswitched one `legacy`, which reads this device's own
 * dated files (see the module docblock).
 */
function deviceRows(
  vault: string | null,
  configPath: string | undefined,
  store: StoreHandle,
  ledger: string,
  sinceMs: number,
  legacy: (vault: string) => unknown[],
): unknown[] {
  const source = readSource({ vault, ...(configPath !== undefined ? { configPath } : {}) });
  if (source.kind === "legacy") return legacy(source.vault);
  const since = monthOf(sinceMs);
  const rows: unknown[] = [];
  const seen = new Set<string>();
  for (const partition of STORE_PARTITIONS) {
    if (!store.partitions.has(partition)) continue;
    const read = readStreamRecords(
      store.root,
      partition,
      { stream: "ledgers", ledger },
      { device: store.device, month: (month) => month >= since },
    );
    for (const record of read.records) {
      if (record.kind !== LEDGER_ROW_KIND || seen.has(record.id)) continue;
      if (record.device !== store.device || record.body["row"] === undefined) continue;
      seen.add(record.id);
      rows.push(record.body["row"]);
    }
  }
  return rows;
}

/** This device's legacy week files of the lifecycle trail since the week of `sinceMs`, as store-shaped rows. */
function legacyLifecycleRows(vault: string, device: string, sinceMs: number): unknown[] {
  const dir = join(brainDirs(vault).log, SESSION_LIFECYCLE_AUDIT_DIR);
  const since = isoWeekLabel(new Date(sinceMs));
  return listShardedFiles(dir, AUDIT_WEEK_SHARD_GRAMMAR)
    .filter((file) => file.shardId === device && file.base >= since)
    .flatMap((file) =>
      jsonLines(file.path).map((record) => ({ audit_dir: SESSION_LIFECYCLE_AUDIT_DIR, record })),
    );
}

/** This device's legacy month files of the continuity ledger since the month of `sinceMs`. */
function legacyContinuityRows(vault: string, device: string, sinceMs: number): unknown[] {
  const since = monthOf(sinceMs);
  return listShardedFiles(continuityLogDir(vault), CONTINUITY_GRAMMAR)
    .filter((file) => file.shardId === device && file.base >= since)
    .flatMap((file) => jsonLines(file.path));
}

/** The session ids the lifecycle audit of this device recorded since `sinceMs`. */
function hookedSessions(
  vault: string | null,
  configPath: string | undefined,
  store: StoreHandle,
  sinceMs: number,
): Set<string> {
  const rows = deviceRows(
    vault,
    configPath,
    store,
    DUAL_WRITE_LEDGERS.reliabilityAudit,
    sinceMs,
    (legacyVault) => legacyLifecycleRows(legacyVault, store.device, sinceMs),
  );
  const out = new Set<string>();
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const { audit_dir: dir, record } = row as { audit_dir?: unknown; record?: unknown };
    if (dir !== SESSION_LIFECYCLE_AUDIT_DIR || typeof record !== "object" || record === null) {
      continue;
    }
    const { timestamp, details } = record as { timestamp?: unknown; details?: unknown };
    const at = typeof timestamp === "string" ? Date.parse(timestamp) : Number.NaN;
    const id = (details as { session_id?: unknown } | undefined)?.session_id;
    if (Number.isFinite(at) && at >= sinceMs && typeof id === "string" && id !== "") out.add(id);
  }
  return out;
}

/** The session digests this device wrote since `sinceMs`: each session id with the host it names. */
function deviceDigests(
  vault: string | null,
  configPath: string | undefined,
  store: StoreHandle,
  sinceMs: number,
): Array<{ readonly session: string; readonly host: string | undefined }> {
  const rows = deviceRows(
    vault,
    configPath,
    store,
    DUAL_WRITE_LEDGERS.continuity,
    sinceMs,
    (legacyVault) => legacyContinuityRows(legacyVault, store.device, sinceMs),
  );
  const out: Array<{ session: string; host: string | undefined }> = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const { kind, createdAt, payload } = row as {
      kind?: unknown;
      createdAt?: unknown;
      payload?: unknown;
    };
    if (kind !== DIGEST_KIND || typeof createdAt !== "string") continue;
    if (typeof payload !== "object" || payload === null) continue;
    const at = Date.parse(createdAt);
    const session = sessionIdOf(payload as Record<string, unknown>);
    if (!Number.isFinite(at) || at < sinceMs || session === undefined) continue;
    const host = (payload as { host?: unknown }).host;
    out.push({ session, host: typeof host === "string" ? host : undefined });
  }
  return out;
}

/** The text of the line (see the module docblock). */
function lineOf(
  health: Omit<CaptureHealth, "line">,
  sessions: number,
  on: boolean,
  partial: boolean,
): string {
  if (partial) {
    return `${CAPTURE_HEALTH_LEAD}this board was not read whole, so no capture date is named and no silence is reported`;
  }
  const parts: string[] = [];
  if (!on) parts.push("capture is off (board.capture)");
  if (health.lastCapture === null) parts.push("nothing captured yet");
  else if (health.silent) parts.push(`nothing captured since ${health.lastCapture}`);
  else parts.push(`last capture ${health.lastCapture}`);
  parts.push(
    `${sessions} session${sessions === 1 ? "" : "s"} in the last ${CAPTURE_HEALTH_SESSION_DAYS} days`,
  );
  if (health.silent) parts.push(`no capture in ${CAPTURE_HEALTH_SILENT_DAYS} days`);
  const named = [...health.hostsWithoutHooks];
  const others = health.otherHostsWithoutHooks;
  if (others > 0) named.push(`${others} other host${others === 1 ? "" : "s"}`);
  if (named.length > 0) {
    parts.push(`hosts without hooks: ${named.join(", ")} (no session-start titles there)`);
  }
  if (health.hostsWithoutObserved.length > 0) {
    parts.push(`no cards from observed work on ${health.hostsWithoutObserved.join(", ")}`);
  }
  return CAPTURE_HEALTH_LEAD + parts.join("; ");
}

/**
 * The capture health of this device's board at `options.now` (see the
 * module docblock). `vault` may be `null` (a machine with no vault).
 */
export function captureHealth(vault: string | null, options: CaptureHealthOptions): CaptureHealth {
  requireBoardStoreTarget(options, "captureHealth");
  if (options.reach !== TRANSPORT_REACH.local || privateWithheld()) return NOTHING;
  const store = boardStoreOf(options);
  const configPath = boardConfigPath(options);
  if (store === null || !boardHeld(store)) return NOTHING;
  const read =
    options.board ?? readBoardFold(vault, { store, foldTopics: boardTopicFoldOf(options) });
  if ("refused" in read) return NOTHING;
  const now = options.now.getTime();
  const partial = boardShardsUnread(read.unreadable).length > 0;
  const on = boardCaptureOn(store);
  const sinceMs = now - CAPTURE_HEALTH_SESSION_DAYS * DAY_MS;
  const hooked = hookedSessions(vault, configPath, store, sinceMs);
  const seen = new Set(hooked);
  const hosts = new Set<string>();
  const others = new Set<string>();
  const unobserved = new Set<string>();
  for (const digest of deviceDigests(vault, configPath, store, sinceMs)) {
    seen.add(digest.session);
    const host = digest.host?.trim().toLowerCase();
    if (host === undefined || host === "") continue;
    const recorded = hooked.has(digest.session);
    if (KNOWN_HOSTS.has(host) && !(recorded && OBSERVED_HOSTS.has(host))) unobserved.add(host);
    if (recorded) continue;
    if (KNOWN_HOSTS.has(host)) hosts.add(host);
    else others.add(host);
  }
  const lastMs = partial ? null : lastCaptureMs(read.fold);
  const silent =
    !partial &&
    on &&
    seen.size > 0 &&
    (lastMs === null || now - lastMs > CAPTURE_HEALTH_SILENT_DAYS * DAY_MS);
  const health = {
    lastCapture: lastMs === null ? null : day(lastMs),
    silent,
    hostsWithoutHooks: [...hosts].toSorted(),
    otherHostsWithoutHooks: others.size,
    hostsWithoutObserved: [...unobserved].toSorted(),
  };
  return { ...health, line: lineOf(health, seen.size, on, partial) };
}
