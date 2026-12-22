/**
 * The dream day check (change `dream-session-trigger`, design D2, spec
 * "The check at session entry is nearly free on a closed day"): run at
 * session entry, by the session start hook and by the MCP server at
 * `initialize` and at the first tool call of a new UTC day. It decides
 * whether a dream pass is due on this machine and, on the owner's device,
 * starts one detached worker that runs it; the session never waits.
 *
 * The closed-day path costs the machine config the caller already loaded
 * and one small device-local file (`record.ts`): it returns when the day
 * is closed, the retry time has not come, automatic dream is off, or this
 * device is not the owner as read today. Otherwise it answers with the input of
 * the due step (`due.ts`), which the caller loads and runs: that step opens
 * the store, and a closed day never pays for it.
 *
 * It never fails its caller: every throw is swallowed and named on the
 * standard error stream, but for an operation the caller left out, which is
 * refused by name before anything is read. It does not run inside a dream session (the
 * marker of `core/paths/session-adapter.ts`), nor on a machine whose
 * environment turns automatic dream off (`OPEN_SECOND_BRAIN_DREAM_AUTO`).
 */

import { statSync } from "node:fs";

import type { ConfigDiscovery } from "../../types.ts";
import {
  insideDreamSession,
  isoDateAt,
  MissingOperationError,
  requirePolicyOperations,
} from "../../paths/index.ts";
import { dreamAutoOffByEnv } from "./constants.ts";
import type { DetachedCommandLauncher } from "../../store-migration/detached-launcher.ts";
import type { DreamPlace, DreamProcess } from "../place.ts";
import type { DreamDayCheckResult, DueCheckInput } from "./due.ts";
import {
  configuredTriggerStoreRoot,
  dreamDayClosed,
  dreamDayRecordWaits,
  dreamTriggerLocation,
  dreamTriggerRecordPath,
  dreamTriggerStoreExists,
  readDreamTriggerRecord,
  requireDreamProcess,
  requireTriggerPlace,
  showLineOnce,
  type DreamTriggerPlace,
} from "./record.ts";

export type { DreamDayCheckResult } from "./due.ts";

/** What the look found: the answer of the check, or the input of the due step that gives it. */
export type DreamDayLook =
  | { readonly result: DreamDayCheckResult }
  | { readonly due: DueCheckInput };

export interface DreamDayCheckOptions {
  /** This machine under the config the check is given. */
  readonly place: DreamPlace;
  readonly process: DreamProcess;
  /** The host operations that build and start the detached dream worker. */
  readonly launcher: DetachedCommandLauncher;
  /** Wall clock (default `Date.now`). */
  readonly now?: () => number;
  /** The environment the check reads and a worker inherits (default: the one of `place`). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /**
   * Whether the caller shows a note to the session (the hook, `initialize`):
   * a note is counted as shown only then. A tool call shows none.
   */
  readonly notes?: boolean;
  /**
   * The vault the caller serves (an MCP server started with `--vault`);
   * absent: the vault the machine config resolves to. The owner check,
   * the line and the worker's pass all run on it.
   */
  readonly vault?: string | null;
}

const CLOSED: DreamDayLook = Object.freeze({ result: Object.freeze({ started: false }) });

function look(config: ConfigDiscovery, options: DreamDayCheckOptions): DreamDayLook {
  const { place } = options;
  const env = options.env ?? place.dirs().env;
  if (insideDreamSession(env) || dreamAutoOffByEnv(env)) return CLOSED;
  const now = options.now ?? Date.now;
  const notes = options.notes === true;
  // The store root and the record's state root both from the caller's
  // environment: the one the store's own device-local state follows.
  // Keyed by the machine config's root even when `options.vault` (a server's `--vault`) names another vault.
  const { storeRoot, recordPath } = dreamTriggerLocation(config, place, env);
  const nowMs = now();
  const today = isoDateAt({ nowMs: nowMs });
  const record = readDreamTriggerRecord(recordPath, storeRoot);
  if (record !== null) {
    const checkedToday = record.owner_checked_day === today;
    const lineDue = notes && record.line.text !== null && record.line.shown_day !== today;
    const withLine = (): DreamDayLook => {
      if (!lineDue) return CLOSED;
      const shown = showLineOnce(recordPath, storeRoot, today);
      return shown === undefined
        ? CLOSED
        : { result: { started: false, note: shown.text, unshow: shown.unshow } };
    };
    // Not the owner (or no owner), as read today.
    if (checkedToday && record.owner !== null && !record.owner.mine) return withLine();
    if (checkedToday && record.auto === false) return CLOSED;
    // A closed day ahead of the clock counts as closed (`dreamDayClosed`).
    if (dreamDayClosed(record, today)) return withLine();
    if (dreamDayRecordWaits(record, nowMs)) return CLOSED;
  }
  // No store at the configured root: nothing to start, and no state is
  // kept for a store that does not exist. One look, no store module.
  if (!dreamTriggerStoreExists(storeRoot)) return CLOSED;
  return {
    due: {
      launcher: options.launcher,
      config,
      place,
      process: options.process,
      storeRoot,
      recordPath,
      now,
      env,
      notes,
      ...(options.vault !== undefined ? { vault: options.vault } : {}),
    },
  };
}

/**
 * Look whether a dream pass may be due. `config` is the machine config the
 * caller loaded (`null`: none could be read, and nothing is checked). When
 * the answer holds `due`, the caller runs `runDueDreamDay` with it.
 */
export function dreamDayLook(
  config: ConfigDiscovery | null,
  options: DreamDayCheckOptions,
): DreamDayLook {
  requireTriggerPlace(options?.place, "dreamDayLook");
  requirePolicyOperations(options.place, ["writeWarning"], "dreamDayLook");
  requireDreamProcess(options.process, "dreamDayLook");
  requirePolicyOperations(options.launcher, ["command", "spawn"], "dreamDayLook");
  if (config === null) return CLOSED;
  try {
    return look(config, options);
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    try {
      const message = err instanceof Error ? err.message : String(err);
      options.place.writeWarning(`open-second-brain: the dream day check failed: ${message}\n`);
    } catch {
      // a closed stream: nothing more to say
    }
    return CLOSED;
  }
}

/**
 * The version of this machine's day record for `config`: its file's
 * modification time, `null` when there is none (or no config). One
 * `stat`; never throws. A long-lived caller that checked once today
 * compares it to know whether anything wrote the record since.
 */
export function dreamDayRecordStamp(
  config: ConfigDiscovery | null,
  place: DreamTriggerPlace,
): number | null {
  requireTriggerPlace(place, "dreamDayRecordStamp");
  if (config === null) return null;
  try {
    return statSync(dreamTriggerRecordPath(configuredTriggerStoreRoot(config, place), place.dirs()))
      .mtimeMs;
  } catch {
    return null;
  }
}

/**
 * Whether the record no longer holds today's owner check: a verb on this
 * machine took or gave up the dream owner role, or set `dream.auto`, and
 * cleared it (`forget.ts`), so the next check looks again. Never throws.
 */
export function dreamOwnerCheckForgotten(
  config: ConfigDiscovery | null,
  today: string,
  place: DreamTriggerPlace,
): boolean {
  requireTriggerPlace(place, "dreamOwnerCheckForgotten");
  if (config === null) return false;
  try {
    const storeRoot = configuredTriggerStoreRoot(config, place);
    const record = readDreamTriggerRecord(
      dreamTriggerRecordPath(storeRoot, place.dirs()),
      storeRoot,
    );
    return record !== null && record.owner_checked_day !== today;
  } catch {
    return false;
  }
}
