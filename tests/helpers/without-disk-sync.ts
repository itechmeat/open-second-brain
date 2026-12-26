/**
 * Leaves out the flush to the disk (`fsyncSync`) for a property that writes
 * a store in every generated case. Such a property makes thousands of
 * flushes. Alone they are quick; beside other test processes on the same
 * disk each one waits, and a run of four seconds took longer than a minute.
 *
 * A flush matters for a power cut only: what this process or another one
 * reads is the same without it. A test about durability, about the order of
 * writes and flushes or about a failing flush must not use this.
 *
 * It works in a test and in a plain `bun run`, and reaches this process
 * alone, not one it starts.
 */
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";

/** Leave the flush out from now on; the answer puts it back. */
export function withoutDiskSync(): () => void {
  const real = fs.fsyncSync;
  const set = (flush: typeof fs.fsyncSync): void => {
    fs.fsyncSync = flush;
    syncBuiltinESMExports();
  };
  set(() => {});
  return () => set(real);
}
