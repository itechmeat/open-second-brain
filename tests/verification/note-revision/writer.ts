/**
 * One writer of the note revision model: a process that reads and writes
 * notes with the code of production and stands still at every step of a
 * write (`driver.ts`). It takes one request in each line of its input:
 *
 *   {"do":"read","path":...}
 *   {"do":"write","path":...,"body":...,"named":...}
 *
 * and answers with one line for each point it reaches. At every point of a
 * write but the last it waits for an empty line. The points are the calls of
 * `node:fs` themselves, so nothing of the write is imitated.
 */
import { spyOn } from "bun:test";
import * as fs from "node:fs";
import { basename, join } from "node:path";

import { openNotes } from "../../../src/core/brain/notes/index.ts";
import { WriteBatchError } from "../../../src/core/paths/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import { noteLockTarget } from "../../../src/core/store/local-lock.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";

export type Request =
  | { readonly do: "read"; readonly path: string }
  | {
      readonly do: "write";
      readonly path: string;
      readonly body: string;
      readonly named?: string;
    };

export type Point =
  /** The process is up and takes requests. */
  | { readonly at: "ready" }
  | { readonly at: "read"; readonly checksum: string }
  /** Before the first try to make the lock folder. */
  | { readonly at: "asks"; readonly lock: string }
  /** The lock is taken: its folder is made and the lock library has probed it. */
  | { readonly at: "holds" }
  /** Before the finished file takes the name of the note. */
  | { readonly at: "renames" }
  /** Before the lock folder is looked at, and removed when it is still its own. */
  | { readonly at: "releases" }
  /** The answer: whether the note was written, or the code of the refusal. */
  | { readonly at: "done"; readonly wrote: boolean; readonly refused: string | null };

const INPUT = 0;
const OUTPUT = 1;
const NEW_LINE = 0x0a;
const RETRY_MS = 1;

function readLine(): string {
  const bytes: number[] = [];
  const next = Buffer.alloc(1);
  for (;;) {
    let count: number;
    try {
      count = fs.readSync(INPUT, next, 0, 1, null);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EAGAIN") throw err;
      Bun.sleepSync(RETRY_MS);
      continue;
    }
    // The driver is gone.
    if (count === 0) process.exit(0);
    if (next[0] === NEW_LINE) return Buffer.from(bytes).toString("utf8");
    bytes.push(next[0]!);
  }
}

const tell = (point: Point): void => {
  fs.writeSync(OUTPUT, `${JSON.stringify(point)}\n`);
};

function stand(point: Point): void {
  tell(point);
  readLine();
}

const [vault, configPath] = process.argv.slice(2) as [string, string];
const { applyWriteBatch } = await openNotes().batch();
const { readNotePart } = await openNotes().read();
const common = { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), configPath };

/** The write that runs: its note, its lock folder, and how far it is with the lock. */
interface Current {
  readonly note: string;
  readonly lock: string;
  asked: boolean;
  made: boolean;
  held: boolean;
  renamed: boolean;
}
let current: Current | null = null;

const { lstatSync, mkdirSync, renameSync, rmdirSync, statSync } = fs;
spyOn(fs, "mkdirSync").mockImplementation(((path: fs.PathLike, ...rest: []) => {
  if (current === null || path !== current.lock) return mkdirSync(path, ...rest);
  if (!current.asked) {
    current.asked = true;
    stand({ at: "asks", lock: current.lock });
  }
  const made = mkdirSync(path, ...rest);
  current.made = true;
  return made;
}) as typeof fs.mkdirSync);
// The library reads the time of a folder it made: its last step to the lock.
spyOn(fs, "statSync").mockImplementation(((path: fs.PathLike, ...rest: []) => {
  const stat = statSync(path, ...rest);
  if (current?.made === true && !current.held && path === current.lock) {
    current.held = true;
    stand({ at: "holds" });
  }
  return stat;
}) as typeof fs.statSync);
spyOn(fs, "renameSync").mockImplementation((from, to) => {
  // A rename that Windows refuses for a moment is tried again: one step of the model.
  if (current?.renamed === false && basename(String(to)) === current.note) {
    current.renamed = true;
    stand({ at: "renames" });
  }
  renameSync(from, to);
});
/** The first touch of a lock that is held is its release; one that is taken over is not held yet. */
function leave(path: fs.PathLike): void {
  if (current?.held !== true || path !== current.lock) return;
  current.made = false;
  current.held = false;
  stand({ at: "releases" });
}
// The release looks whether the folder is still its own, and a release without that look removes it.
spyOn(fs, "lstatSync").mockImplementation(((path: fs.PathLike, ...rest: []) => {
  leave(path);
  return lstatSync(path, ...rest);
}) as typeof fs.lstatSync);
spyOn(fs, "rmdirSync").mockImplementation(((path: fs.PathLike, ...rest: []) => {
  leave(path);
  return rmdirSync(path, ...rest);
}) as typeof fs.rmdirSync);

function write({ path, body, named }: Extract<Request, { do: "write" }>): Point {
  const lock = `${noteLockTarget(join(vault, path))}.lock`;
  current = { note: basename(path), lock, asked: false, made: false, held: false, renamed: false };
  try {
    const { results } = applyWriteBatch(
      vault,
      [{ kind: "update_note", path, body, expectedChecksum: named }],
      common,
    );
    return { at: "done", wrote: "write_id" in results[0]!, refused: null };
  } catch (err) {
    if (!(err instanceof WriteBatchError)) throw err;
    return { at: "done", wrote: false, refused: err.code };
  } finally {
    current = null;
  }
}

tell({ at: "ready" });
for (;;) {
  const request = JSON.parse(readLine()) as Request;
  if (request.do === "read") {
    tell({ at: "read", checksum: readNotePart(vault, { path: request.path, ...common }).checksum });
  } else tell(write(request));
}
