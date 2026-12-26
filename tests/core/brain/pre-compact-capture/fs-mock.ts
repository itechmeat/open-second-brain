/**
 * A forwarding mock of `node:fs` for the capture tests, the idiom of
 * `tests/core/brain/log-append-io.test.ts`: every call goes through, and a
 * test can count the calls, let a write of a continuity file stop half way,
 * or act at the moment a file is opened. Import this before any module of
 * the source tree.
 */
import * as fsNamespace from "node:fs";
import { sep } from "node:path";

import { mock } from "bun:test";

/** The real functions, for a test that acts on a file without being counted. */
export const real = { ...fsNamespace };

/** What the running test asked of the disk. */
export const disk: {
  /** The calls by function name, while counting. */
  calls: Map<string, number> | null;
  /** The reads of continuity files among them. */
  logReads: number;
  /** The names of the folders asked for, to see which locks are taken. */
  folders: string[];
  /** Set: the next write of a continuity file stops half way, runs this and fails. */
  full: ((path: string) => void) | null;
  /** Runs before a file is opened. */
  beforeOpen: ((path: string) => void) | null;
} = { calls: null, logReads: 0, folders: [], full: null, beforeOpen: null };

export function resetDisk(): void {
  Object.assign(disk, { calls: null, logReads: 0, folders: [], full: null, beforeOpen: null });
}

/** The open descriptors of continuity files. */
const ledgerFds = new Map<number, string>();

const isLedger = (path: unknown): path is string =>
  typeof path === "string" && path.includes(`${sep}continuity${sep}`) && path.endsWith(".jsonl");
/** Past the middle by a few bytes: lines of one length end exactly in the middle. */
const cutAt = (length: number): number => Math.floor(length / 2) + 7;

const forwarded = Object.fromEntries(
  Object.entries(real).map(([name, value]) => {
    if (!name.endsWith("Sync") || typeof value !== "function") return [name, value];
    const call = value as (...args: unknown[]) => unknown;
    const forward = (...args: unknown[]): unknown => {
      disk.calls?.set(name, (disk.calls.get(name) ?? 0) + 1);
      if (name === "mkdirSync") disk.folders.push(String(args[0]));
      if (name === "openSync") disk.beforeOpen?.(String(args[0]));
      const ledger = ledgerFds.get(args[0] as number);
      if ((name === "readFileSync" && isLedger(args[0])) || (name === "readSync" && ledger)) {
        disk.logReads += 1;
      }
      if (disk.full !== null && name === "writeSync" && ledger !== undefined) {
        const bytes = args[1] as Buffer;
        const then = disk.full;
        disk.full = null;
        call(args[0], bytes, 0, cutAt(bytes.length));
        then(ledger);
        throw Object.assign(new Error("ENOSPC: no space left on device, write"), {
          code: "ENOSPC",
        });
      }
      const answer = call(...args);
      if (name === "openSync" && isLedger(args[0])) ledgerFds.set(answer as number, args[0]);
      if (name === "closeSync") ledgerFds.delete(args[0] as number);
      return answer;
    };
    return [name, Object.assign(forward, value)];
  }),
);
mock.module("node:fs", () => ({ ...forwarded, default: forwarded }));
