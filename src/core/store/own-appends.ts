/**
 * What this process appended to each shard, for the readers that keep
 * what they read (`read/stream-read.ts` tails). The evidence lives in
 * the legacy default resource object of the store engine; this file
 * keeps the old signatures over it. The engine records its own appends
 * (its `appendLine`), so no legacy caller notes one any more.
 */

import {
  appendedByThisProcess as appendedByEngine,
  ownAppendCount as ownAppendCountEngine,
  type AppendStamp,
} from "../store-engine/index.ts";
import { legacyStoreResources } from "./clock-floor.ts";

export type { AppendStamp };

/**
 * How many appends this process has noted since it started. A reader that
 * keeps what it read over a span of time ({@link appendedByThisProcess}
 * answers for one shard) learns from a change of this number that the
 * process wrote somewhere, and reads again.
 */
export function ownAppendCount(): number {
  return ownAppendCountEngine(legacyStoreResources());
}

/**
 * Whether appends of this process alone took `path` from stamp `from` to
 * stamp `to`; `from` null: from an empty file (a shard this process
 * created).
 */
export function appendedByThisProcess(
  path: string,
  from: AppendStamp | null,
  to: AppendStamp,
): boolean {
  return appendedByEngine(legacyStoreResources(), path, from, to);
}
