/**
 * Whether a session start owes the view a render pass (change
 * session-start-context, design D10).
 *
 * A pass reads the whole store before its budget applies to the first
 * page, so on a large store it outlasts the time a host gives a hook. The
 * hook therefore only asks here and starts the pass as a process of its
 * own. This file opens no store, reads no shard and loads no renderer.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { withConfigFile, VIEW_STATE_DIR } from "../paths/index.ts";
import { isLockBusy, withLocalLock } from "../store/local-lock.ts";
import { purgeLostBoardHtml } from "../store/partition-leave.ts";
import { inspectStore } from "../store/store-open.ts";
import { deviceStateDirFor, resolveConfiguredStoreRoot } from "../store/store-paths.ts";
import { VIEW_AUTO_PASS_FILE, VIEW_AUTO_PASS_INTERVAL_MS } from "./constants.ts";
import type { ViewPassHost } from "./ports.ts";

/** What the question takes from the host. */
export type ViewStartHost = Pick<ViewPassHost, "deviceId" | "vault" | "viewTargetHost">;

function ranWithinTheHour(path: string, nowMs: number): boolean {
  try {
    const last = (JSON.parse(readFileSync(path, "utf8")) as { at?: unknown }).at;
    return (
      typeof last === "number" && nowMs - last >= 0 && nowMs - last < VIEW_AUTO_PASS_INTERVAL_MS
    );
  } catch {
    // never ran, or unreadable: run now
    return false;
  }
}

/**
 * Take this hour's pass of the store with the device-local state folder
 * `stateDir`: false when one was taken less than an hour ago. The record
 * is written before the pass runs, so a pass that dies does not start
 * again at every session start, and it is read and written under a lock,
 * so of two sessions that start together one takes the pass. A lock
 * another session holds means that session decides.
 */
function takeHourlyPass(stateDir: string, nowMs: number): boolean {
  const dir = join(stateDir, VIEW_STATE_DIR);
  const path = join(dir, VIEW_AUTO_PASS_FILE);
  if (ranWithinTheHour(path, nowMs)) return false;
  mkdirSync(dir, { recursive: true });
  try {
    return withLocalLock(path, () => {
      if (ranWithinTheHour(path, nowMs)) return false;
      writeFileSync(path, `${JSON.stringify({ at: nowMs })}\n`);
      return true;
    });
  } catch (err) {
    if (isLockBusy(err)) return false;
    throw err;
  }
}

export interface ViewStartOptions {
  readonly host: ViewStartHost;
  readonly configPath?: string;
  /** Wall clock (default `Date.now`). */
  readonly now?: () => number;
}

/**
 * Whether this session start has to start a pass, having taken the hour's
 * pass when it answers true. Without a store, or without a device id
 * (none is ever minted here), it answers false. The board's own page goes
 * here when the private partition is lost (task-board, design D20.7): no
 * store opens then, and no pass follows.
 */
export function claimStartPass(options: ViewStartOptions): boolean {
  const { host, configPath } = options;
  return withConfigFile(configPath, () => {
    const { root } = resolveConfiguredStoreRoot(configPath);
    purgeLostBoardHtml(root, host.vault(configPath), host.viewTargetHost);
    const store = inspectStore(root);
    if (store === null || host.deviceId(configPath) === null) return false;
    return takeHourlyPass(deviceStateDirFor(store.storeId), (options.now ?? Date.now)());
  });
}
