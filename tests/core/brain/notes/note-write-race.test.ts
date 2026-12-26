/**
 * Two processes that append to one vault note at the same time. Each write
 * compares the note with the text it read and then renames the new text
 * over it; a write of the other process between those two steps was lost
 * although its tool had said that it was applied. Now both steps run under
 * one lock of the note, so an append that is reported as applied stays.
 *
 * The children are real `bun` processes (`tests/helpers/note-append-child.ts`,
 * and `tests/verification/note-revision/writer.ts` where a writer has to stand
 * still between two steps).
 */
import { afterEach, beforeEach, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { TRANSPORT_REACH } from "../../../../src/core/paths/index.ts";
import { restrictToOwner } from "../../../../src/core/runtime/index.ts";
import {
  LOCK_HOLDER_SUFFIX,
  noteLockTarget,
  STORE_LOCK_STALE_MS,
} from "../../../../src/core/store/local-lock.ts";
import { pageChecksum } from "../../../../src/core/vault.ts";
import { NOTES_TOOLS } from "../../../../src/mcp/brain/notes-tools.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import type { NoteAppendAnswer, NoteAppendTask } from "../../../helpers/note-append-child.ts";
import { WriterProcess } from "../../../verification/note-revision/driver.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const CHILD = join(import.meta.dir, "..", "..", "..", "helpers", "note-append-child.ts");
const NOTE = "Notes/Shared.md";
/** Appends of each process. */
const APPENDS = 12;

let root: string;
let vault: string;
let configPath: string;

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), "o2b-note-race-"));
  vault = join(root, "vault");
  configPath = join(root, "config.yaml");
  fs.mkdirSync(join(vault, "Brain"), { recursive: true });
  fs.mkdirSync(join(vault, "Notes"));
  fs.writeFileSync(configPath, `vault: ${JSON.stringify(vault)}\nagent_name: claude\n`);
  fs.writeFileSync(join(vault, NOTE), "Start.\n");
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function taskOf(task: Partial<NoteAppendTask> & Pick<NoteAppendTask, "who">): string {
  return JSON.stringify({
    vault,
    configPath,
    path: NOTE,
    count: 1,
    tries: 1,
    ...task,
  } satisfies NoteAppendTask);
}

function noteText(): string {
  return fs.readFileSync(join(vault, NOTE), "utf8");
}

const WRITERS = ["first", "second"];

/** Both writers at once, each in its own process; they meet before every replacement. */
async function together(task: Partial<NoteAppendTask>): Promise<ReadonlyArray<NoteAppendAnswer>> {
  const meeting = join(root, "meeting");
  fs.mkdirSync(meeting);
  return await Promise.all(
    WRITERS.map(async (who) => {
      const child = Bun.spawn([process.execPath, CHILD, taskOf({ who, meeting, ...task })], {
        env: { ...process.env },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [out, err] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      expect({ code: await child.exited, err }).toEqual({ code: 0, err: "" });
      return JSON.parse(out) as NoteAppendAnswer;
    }),
  );
}

test("of two processes with one checksum one is applied, the other told of the change", async () => {
  const answers = await together({ checksum: pageChecksum(noteText()) });
  expect(answers.map((answer) => answer.applied).toSorted()).toEqual([0, 1]);
  expect(answers.flatMap((answer) => answer.refused)).toEqual(["checksum_mismatch"]);
  const applied = answers[0]!.applied === 1 ? "first" : "second";
  expect(noteText()).toBe(`Start.\n\n${applied}-0.\n`);
});

test("every append that two processes report as applied stays in the note", async () => {
  const answers = await together({ count: APPENDS, tries: 200 });
  expect(answers.map((answer) => answer.applied)).toEqual([APPENDS, APPENDS]);
  const text = noteText();
  const lost = WRITERS.flatMap((who) =>
    Array.from({ length: APPENDS }, (_, i) => `${who}-${i}.`),
  ).filter((line) => !text.includes(line));
  expect(lost).toEqual([]);
});

test("a write between the comparison and the rename of another is refused, not lost", async () => {
  const appendInChild = (): NoteAppendAnswer => {
    const child = Bun.spawnSync([process.execPath, CHILD, taskOf({ who: "second" })], {
      env: { ...process.env, OPEN_SECOND_BRAIN_LOCK_WAIT_MS: "50" },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect({ code: child.exitCode, err: child.stderr.toString() }).toEqual({ code: 0, err: "" });
    return JSON.parse(child.stdout.toString()) as NoteAppendAnswer;
  };
  const note = resolve(vault, NOTE);
  const rename = fs.renameSync;
  let between: NoteAppendAnswer | undefined;
  const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
    if (String(to) === note && between === undefined) between = appendInChild();
    rename(from, to);
  });
  try {
    const tool = NOTES_TOOLS.find((candidate) => candidate.name === "brain_append_note")!;
    await tool.handler(
      {
        protectToOwner: restrictToOwner,
        vault,
        configPath,
        repoRoot: null,
        reach: TRANSPORT_REACH.local,
      },
      { path: NOTE, content: "first-0." },
    );
  } finally {
    spy.mockRestore();
  }
  // What the second process heard and what the note holds agree.
  expect(noteText()).toContain("first-0.");
  expect(noteText().includes("second-0.")).toBe(between?.applied === 1);
  expect(between).toEqual({ applied: 0, refused: ["note_busy"] });

  expect(appendInChild()).toEqual({ applied: 1, refused: [] });
  expect(noteText()).toContain("first-0.\n\nsecond-0.");
});

/** Run `body` with `count` writers that stand still at every step of a write. */
async function withWriters(
  count: number,
  body: (writers: ReadonlyArray<WriterProcess>) => Promise<void>,
): Promise<void> {
  const env = { OPEN_SECOND_BRAIN_LOCK_WAIT_MS: "50" };
  const writers = await Promise.all(
    Array.from({ length: count }, () => WriterProcess.start([vault, configPath], env)),
  );
  try {
    await body(writers);
  } finally {
    await Promise.all(writers.map((writer) => writer.kill()));
  }
}

/** Begin an update that names the state the note has now; it stands before its lock. */
const begin = (writer: WriterProcess, body: string) =>
  writer.send({ do: "write", path: NOTE, body, named: pageChecksum(noteText()) });

const lockTarget = (): string => noteLockTarget(join(vault, NOTE));
const lockFolder = (): string => `${lockTarget()}.lock`;

/** The lock folder and the record of its holder, as they are on the disk. */
function heldLock(): { folder: number | null; holder: string | null } {
  const record = `${lockTarget()}${LOCK_HOLDER_SUFFIX}`;
  return {
    folder: fs.existsSync(lockFolder()) ? fs.statSync(lockFolder()).ino : null,
    holder: fs.existsSync(record) ? fs.readFileSync(record, "utf8") : null,
  };
}
const FREE = { folder: null, holder: null };

/** Its holder was stopped for longer than a lock lasts: the next to ask takes the lock over. */
function ageLock(): void {
  const at = new Date(Date.now() - STORE_LOCK_STALE_MS - 5_000);
  fs.utimesSync(lockFolder(), at, at);
}

test("a writer that kept its lock removes it and the record of its holder", async () => {
  await withWriters(1, async ([writer]) => {
    await begin(writer!, "First.");
    expect(await writer!.send(null)).toEqual({ at: "holds" });
    expect(await writer!.send(null)).toEqual({ at: "renames" });
    expect(heldLock()).toEqual({ folder: expect.any(Number), holder: expect.any(String) });
    await writer!.send(null);
    expect(await writer!.send(null)).toEqual({ at: "done", wrote: true, refused: null });
    expect(heldLock()).toEqual(FREE);
  });
});

test("a writer whose lock was taken over leaves the lock and the record of the new holder", async () => {
  await withWriters(2, async ([stalled, next]) => {
    await begin(stalled!, "First.");
    await stalled!.send(null);
    await stalled!.send(null);
    ageLock();
    await begin(next!, "Second.");
    await next!.send(null);
    expect(await next!.send(null)).toEqual({ at: "renames" });
    const held = heldLock();
    expect(held).toEqual({ folder: expect.any(Number), holder: expect.any(String) });

    await stalled!.send(null);
    expect(await stalled!.send(null)).toEqual({ at: "done", wrote: true, refused: null });
    expect(heldLock()).toEqual(held);

    await next!.send(null);
    await next!.send(null);
    expect(heldLock()).toEqual(FREE);
  });
});

test("a third writer does not get in when a writer that lost its lock ends", async () => {
  await withWriters(3, async ([stalled, second, third]) => {
    await begin(stalled!, "First.");
    await stalled!.send(null);
    fs.writeFileSync(join(vault, NOTE), "Saved.\n");
    ageLock();
    await begin(second!, "Second.");
    await begin(third!, "Third.");
    await second!.send(null);
    expect(await second!.send(null)).toEqual({ at: "renames" });

    await stalled!.send(null);
    const changed = { at: "done", wrote: false, refused: "checksum_mismatch" };
    expect(await stalled!.send(null)).toEqual(changed as never);

    const busy = { at: "done", wrote: false, refused: "note_busy" };
    expect(await third!.send(null)).toEqual(busy as never);
    await second!.send(null);
    expect(await second!.send(null)).toEqual({ at: "done", wrote: true, refused: null });
    expect(noteText()).toBe("Second.\n");
    expect(heldLock()).toEqual(FREE);
  });
});
