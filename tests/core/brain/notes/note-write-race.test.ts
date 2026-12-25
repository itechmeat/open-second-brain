/**
 * Two processes that append to one vault note at the same time. Each write
 * compares the note with the text it read and then renames the new text
 * over it; a write of the other process between those two steps was lost
 * although its tool had said that it was applied. Now both steps run under
 * one lock of the note, so an append that is reported as applied stays.
 *
 * The children are real `bun` processes (`tests/helpers/note-append-child.ts`).
 */
import { afterEach, beforeEach, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { TRANSPORT_REACH } from "../../../../src/core/paths/index.ts";
import { restrictToOwner } from "../../../../src/core/runtime/index.ts";
import { pageChecksum } from "../../../../src/core/vault.ts";
import { NOTES_TOOLS } from "../../../../src/mcp/brain/notes-tools.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import type { NoteAppendAnswer, NoteAppendTask } from "../../../helpers/note-append-child.ts";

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
