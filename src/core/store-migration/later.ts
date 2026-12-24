/**
 * The later-machine side of the migration (task 2.4, design D11 "Later
 * machines"): a machine that migrates after the first one waits until its
 * copy of the store holds every record of the first machine's
 * `migration-done` cut, for each partition it holds. File sync may deliver
 * the completion record before the shards it names; importing then would
 * re-import what the first machine already imported, because the marks
 * that say so have not arrived. It may as well deliver the imported records
 * before the completion: then the machine waits for the completion
 * (`unfinishedMigrations`), never takes itself for the first one.
 *
 * What is missing is judged beside the records (`firstMachineWait`,
 * `migration-records.ts`); this file polls it.
 */

import { sleepSync } from "../fs-atomic.ts";
import type { StoreHandle } from "../store/store-open.ts";
import {
  firstMachineWait,
  mustWait,
  type CutShardCache,
  type CutWait,
  type DeviceMark,
} from "./migration-records.ts";

/**
 * {@link firstMachineWait}, polled every `intervalMs` until nothing is
 * missing or `budgetMs` has passed. Returns the last answer.
 */
export function waitForFirstMachine(
  store: StoreHandle,
  budgetMs: number,
  marks: () => ReadonlyArray<DeviceMark> = () => [],
  intervalMs = 1000,
): CutWait {
  const deadline = Date.now() + budgetMs;
  // Each poll reads only the shards sync changed since the one before.
  const cache: CutShardCache = new Map();
  let wait = firstMachineWait(store, marks(), cache);
  while (mustWait(wait) && Date.now() < deadline) {
    const pause = Math.min(intervalMs, deadline - Date.now());
    if (pause > 0) sleepSync(pause);
    wait = firstMachineWait(store, marks(), cache);
  }
  return wait;
}
