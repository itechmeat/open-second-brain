/**
 * Counts how often a run reads the three files a policy read depends on:
 * `_brain.yaml` of a legacy tree, the settings shards of a store's shared
 * partition (`shared/settings/<device>/<month>.jsonl`) and the freeze
 * marker (`frozen.json`). The product reads each through `node:fs`, so the
 * counter wraps the open and read functions of that module once per
 * process; every importer, earlier and later, reads through the wrapper.
 * A stat is not a read.
 *
 * In a test process `countReads` counts one run. A child process loads
 * `read-counter-preload.ts`, which counts its whole life and writes the
 * result to the file `O2B_TEST_READ_COUNTS_TO` names.
 */
import * as fs from "node:fs";
import { fileURLToPath } from "node:url";
import { mock } from "bun:test";

export type ReadKind = "brainYaml" | "settingsShards" | "freezeMarker";

export type ReadCounts = Record<ReadKind, number>;

export const READ_COUNTS_FILE_ENV = "O2B_TEST_READ_COUNTS_TO";

/**
 * When set in a child process, its clock is moved past the racy window of
 * `fs-stamp.ts` before the script runs, so every file the script finds or
 * writes counts as settled: the regime of a process that starts long after
 * the last change, and the same for every run however long it takes.
 */
export const READ_COUNTS_SETTLE_ENV = "O2B_TEST_READ_COUNTS_SETTLE";

/** `true` on a clock moved past the racy window: a stamp then vouches for its bytes at once. */
export const RACY_WINDOW_PASSED_MS = 3_000;

export function emptyCounts(): ReadCounts {
  return { brainYaml: 0, settingsShards: 0, freezeMarker: 0 };
}

/** The kind of file a read of `path` counts as, or `null` when it counts for none. */
export function readKindOf(path: unknown): ReadKind | null {
  const text =
    path instanceof URL
      ? fileURLToPath(path)
      : Buffer.isBuffer(path)
        ? path.toString("utf8")
        : String(path);
  const name = text.split("\\").join("/");
  if (name.endsWith("/_brain.yaml")) return "brainYaml";
  if (name.endsWith("/frozen.json")) return "freezeMarker";
  if (name.includes("/shared/settings/")) return "settingsShards";
  return null;
}

let note: ((kind: ReadKind) => void) | undefined;
let opened: ((path: string) => void) | undefined;
let installed = false;

function counted<A extends ReadonlyArray<unknown>, R>(
  original: (...args: A) => R,
): (...args: A) => R {
  return (...args: A): R => {
    opened?.(String(args[0]).split("\\").join("/"));
    if (note !== undefined) {
      const kind = readKindOf(args[0]);
      if (kind !== null) note(kind);
    }
    return original(...args);
  };
}

/** Wrap the read functions of `node:fs` so each read of a counted file reaches `tell`. */
export function installReadCounter(tell: (kind: ReadKind) => void): void {
  if (!installed) {
    installed = true;
    const promises = {
      ...fs.promises,
      open: counted(fs.promises.open),
      readFile: counted(fs.promises.readFile),
    };
    mock.module("node:fs", () => {
      const wrapped = {
        ...fs,
        promises,
        openSync: counted(fs.openSync),
        open: counted(fs.open),
        readFileSync: counted(fs.readFileSync),
        readFile: counted(fs.readFile),
        createReadStream: counted(fs.createReadStream),
      };
      return Object.assign(wrapped, { default: wrapped });
    });
  }
  note = tell;
}

/**
 * How often `run` opened a file whose path ends with `ending`. Every look
 * at a store opens its `store.json`, so that ending counts the looks.
 */
export function countOpens(ending: string, run: () => void): number {
  installReadCounter(() => {});
  note = undefined;
  let count = 0;
  opened = (path) => void (path.endsWith(ending) && (count += 1));
  try {
    run();
  } finally {
    opened = undefined;
  }
  return count;
}

/** Name every file this process opens from now on to `tell`, for a preload. */
export function tellOpens(tell: (path: string) => void): void {
  installReadCounter(() => {});
  opened = tell;
}

/** Count the reads of one run in this process; `counts` is final once `stop` ran. */
export function countReads(): { readonly counts: ReadCounts; readonly stop: () => void } {
  const counts = emptyCounts();
  installReadCounter((kind) => {
    counts[kind] += 1;
  });
  return { counts, stop: () => void (note = undefined) };
}
