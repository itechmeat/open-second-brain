/**
 * One of two processes that append to one vault note at the same time
 * (`tests/core/brain/notes/note-write-race.test.ts`). It appends its lines
 * through the MCP tool, reads the note again when the tool says that it
 * changed or is being written, and prints how many appends were applied.
 *
 * With `meeting` the two start together, and each rename onto the note
 * waits for a moment until the other process stands before its own. Two
 * writers that nothing keeps apart then meet between the last comparison
 * of a write and its rename in every run, not once in a hundred writes.
 */
import { spyOn } from "bun:test";
import * as fs from "node:fs";
import { join, resolve } from "node:path";

import { sleepSync } from "../../src/core/fs-atomic.ts";
import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { restrictToOwner } from "../../src/core/runtime/index.ts";
import { NOTES_TOOLS } from "../../src/mcp/brain/notes-tools.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";

export interface NoteAppendTask {
  readonly vault: string;
  readonly configPath: string;
  /** The note as this process names it, relative to the vault. */
  readonly path: string;
  /** The line of append `i` is `<who>-<i>.`. */
  readonly who: string;
  readonly count: number;
  /** Tries of one append before it is given up as refused. */
  readonly tries: number;
  /** The checksum every append names. */
  readonly checksum?: string;
  /** The folder where the two processes tell each other where they stand. */
  readonly meeting?: string;
}

export interface NoteAppendAnswer {
  readonly applied: number;
  /** The codes of the refusals, in order. */
  readonly refused: ReadonlyArray<string>;
}

/** Refusals after which the same append is right to try again. */
const RETRY_CODES: ReadonlySet<string> = new Set([
  "target_changed",
  "checksum_mismatch",
  "note_busy",
]);

/** How long the first rename waits for the other process, and each later one. */
const FIRST_MEETING_MS = 500;
const LATER_MEETING_MS = 5;

/** Wait until two files of `dir` start with `kind`, or for `limitMs`. */
function meet(dir: string, kind: string, limitMs: number): void {
  const end = Date.now() + limitMs;
  while (fs.readdirSync(dir).filter((name) => name.startsWith(kind)).length < 2) {
    if (Date.now() >= end) return;
    sleepSync(1);
  }
}

async function append(task: NoteAppendTask): Promise<NoteAppendAnswer> {
  const context: ServerContext = {
    protectToOwner: restrictToOwner,
    vault: task.vault,
    configPath: task.configPath,
    repoRoot: null,
    reach: TRANSPORT_REACH.local,
  };
  const tool = NOTES_TOOLS.find((candidate) => candidate.name === "brain_append_note")!;
  const { meeting } = task;
  if (meeting !== undefined) {
    const note = resolve(task.vault, task.path);
    const here = join(meeting, `rename-${task.who}`);
    const rename = fs.renameSync;
    let limitMs = FIRST_MEETING_MS;
    spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (resolve(String(to)) !== note) return rename(from, to);
      fs.writeFileSync(here, "");
      meet(meeting, "rename-", limitMs);
      limitMs = LATER_MEETING_MS;
      rename(from, to);
      fs.unlinkSync(here);
    });
    fs.writeFileSync(join(meeting, `ready-${task.who}`), "");
    meet(meeting, "ready-", Number.POSITIVE_INFINITY);
  }
  let applied = 0;
  const refused: string[] = [];
  for (let i = 0; i < task.count; i++) {
    for (let attempt = 0; attempt < task.tries; attempt++) {
      try {
        await tool.handler(context, {
          path: task.path,
          content: `${task.who}-${i}.`,
          expected_checksum: task.checksum,
        });
        applied++;
        break;
      } catch (err) {
        const code = (err as { data?: { code?: string } }).data?.code ?? "";
        if (!RETRY_CODES.has(code)) throw err;
        refused.push(code);
      }
    }
  }
  return { applied, refused };
}

if (import.meta.main) {
  const answer = await append(JSON.parse(process.argv[2]!) as NoteAppendTask);
  process.stdout.write(`${JSON.stringify(answer)}\n`);
  process.exit(0);
}
