/**
 * One worker of the observed work conformance
 * (`verification/observed-work/mapping.md`, "Conformance"): a process that
 * runs `observeWork` when the parent says so and stands still between the two
 * halves of its look until the parent lets it go or stops it. The parent
 * drives it over JSON lines on standard input and output, both read and
 * written without the event loop, because the place where it stands is inside
 * a call that does not wait.
 */
import { copyFileSync, readFileSync, readSync, statSync, truncateSync, writeSync } from "node:fs";
import { join } from "node:path";

import {
  Clock,
  MemoryGit,
  observedContext,
  otherEvent,
} from "../../core/board/fixtures/observed-session.ts";

/** What the parent says: begin a run, or go on with the one that stands still. */
export type WorkerCommand =
  | {
      readonly cmd: "run";
      /** The environment of the machine under test. */
      readonly env: Readonly<Record<string, string>>;
      readonly parent: string;
      readonly vault: string;
      readonly now: number;
      /** How many bytes of the transcript this look reaches. */
      readonly bytes: number;
      /** The file that holds what git knows. */
      readonly git: string;
    }
  | { readonly cmd: "go" | "cut" | "stop" };

/** What the worker answers: it stands between the halves of a look, or its run is over. */
export type WorkerReply =
  | { readonly at: "held" }
  | { readonly at: "over"; readonly looked: number; readonly failed: ReadonlyArray<string> };

/** What git knows, as the parent keeps it. */
export type GitState = { readonly commits: MemoryGit["commits"]; readonly dirty: string[] };

class StoppedError extends Error {
  override readonly name = "StoppedError";
}

const STDIN = 0;
const STDOUT = 1;
const pause = new Int32Array(new SharedArrayBuffer(4));
let rest = "";

/** The next command, waited for without giving the event loop a turn; ends the process with its input. */
function command(): WorkerCommand {
  const part = Buffer.alloc(4096);
  for (;;) {
    const end = rest.indexOf("\n");
    if (end >= 0) {
      const line = rest.slice(0, end);
      rest = rest.slice(end + 1);
      return JSON.parse(line) as WorkerCommand;
    }
    let got: number;
    try {
      got = readSync(STDIN, part, 0, part.length, null);
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException;
      if (code === "EOF") process.exit(0);
      if (code !== "EAGAIN") throw err;
      Atomics.wait(pause, 0, 0, 1);
      continue;
    }
    if (got === 0) process.exit(0);
    rest += part.toString("utf8", 0, got);
  }
}

const reply = (message: WorkerReply): void =>
  void writeSync(STDOUT, `${JSON.stringify(message)}\n`);

async function run(told: Extract<WorkerCommand, { cmd: "run" }>): Promise<void> {
  Object.assign(process.env, told.env);
  const clock = new Clock(told.now);
  const git = new MemoryGit({ parent: told.parent });
  const load = (): MemoryGit => {
    const state = JSON.parse(readFileSync(told.git, "utf8")) as GitState;
    git.commits.splice(0, git.commits.length, ...state.commits);
    git.dirty.clear();
    for (const path of state.dirty) git.dirty.add(path);
    return git;
  };
  const { host, source } = observedContext(clock);
  let cut = false;
  let reads = 0;
  const answer = await otherEvent({ vault: told.vault }, clock, {
    // The board is read once in the first half of a look. The second half
    // begins with a read of its own, and there the worker stands still:
    // the record of the look is kept, and the board was not read yet.
    source: {
      ...source,
      get foldTopics() {
        reads += 1;
        if (reads === 2) {
          reply({ at: "held" });
          const { cmd } = command();
          if (cmd === "stop") throw new StoppedError();
          cut = cmd === "cut";
        }
        return source.foldTopics;
      },
    },
    host: {
      ...host,
      // One look reaches a part of a long transcript only: the real reader
      // gets that part, and what lies behind it is told as more to read.
      readTranscript: async (path, place) => {
        const part = join(told.parent, `part-${process.pid}.jsonl`);
        copyFileSync(path, part);
        const more = statSync(part).size > told.bytes;
        truncateSync(part, told.bytes);
        const read = await host.readTranscript(part, place);
        return read.state === "read" && more ? { ...read, whole: false } : read;
      },
      git: {
        readWorkCheckout: (dir) => load().readWorkCheckout(dir),
        commitsSince: (dir, since) => {
          if (cut) throw new StoppedError();
          return load().commitsSince(dir, since);
        },
        uncommittedPaths: (dir, paths) => load().uncommittedPaths(dir, paths),
      },
    },
  });
  reply({
    at: "over",
    looked: answer.looked,
    failed: answer.failed.map(({ reason }) => reason).filter((name) => name !== "StoppedError"),
  });
}

if (import.meta.main) {
  for (;;) {
    const told = command();
    if (told.cmd !== "run") throw new Error(`no run stands still for ${told.cmd}`);
    // oxlint-disable-next-line no-await-in-loop -- one run after the other
    await run(told);
  }
}
