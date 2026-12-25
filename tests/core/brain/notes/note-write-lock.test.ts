/**
 * The lock of one vault note on this device (`withNoteLock`,
 * `src/core/store/local-lock.ts`): where it lies, which names share it,
 * what a dead holder leaves, and that every writer that reads a note,
 * changes it and writes it back leaves a held note as it is.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { TRANSPORT_REACH } from "../../../../src/core/paths/index.ts";
import { restrictToOwner } from "../../../../src/core/runtime/index.ts";
import { LockBusyError } from "../../../../src/core/store-engine/index.ts";
import {
  noteLockTarget,
  refusedByBusyLock,
  STORE_LOCK_STALE_MS,
  withNoteLock,
} from "../../../../src/core/store/local-lock.ts";
import {
  editFrontmatterText,
  editPageFrontmatter,
  FrontmatterEditError,
  writeEditedPage,
} from "../../../../src/core/vault.ts";
import { NOTES_TOOLS } from "../../../../src/mcp/brain/notes-tools.ts";
import { WRITE_BATCH_TOOLS } from "../../../../src/mcp/brain/write-batch-tools.ts";
import { MCPError } from "../../../../src/mcp/protocol.ts";
import type { ServerContext } from "../../../../src/mcp/tool-contract.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import { HOLDER_COMMAND, holdNote, withStepBeforeName } from "../../../helpers/held-note.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let root: string;
let vault: string;
let ctx: ServerContext;
let letGo: (() => void) | null = null;

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), "o2b-note-lock-"));
  vault = join(root, "vault");
  const configPath = join(root, "config.yaml");
  fs.mkdirSync(join(vault, "Brain"), { recursive: true });
  fs.mkdirSync(join(vault, "Notes"));
  fs.writeFileSync(configPath, `vault: ${JSON.stringify(vault)}\nagent_name: claude\n`);
  ctx = {
    protectToOwner: restrictToOwner,
    vault,
    configPath,
    repoRoot: null,
    reach: TRANSPORT_REACH.local,
  };
});

afterEach(() => {
  letGo?.();
  fs.rmSync(root, { recursive: true, force: true });
});

function seed(name: string, text = "Start.\n"): string {
  const abs = join(vault, "Notes", name);
  fs.writeFileSync(abs, text);
  return abs;
}

/** {@link holdNote}, let go after the test unless the test does it. */
function heldElsewhere(abs: string): () => void {
  const release = holdNote(abs);
  const once = (): void => {
    if (letGo === once) {
      letGo = null;
      release();
    }
  };
  letGo = once;
  return once;
}

const call = async (name: string, args: Record<string, unknown>): Promise<unknown> =>
  await [...NOTES_TOOLS, ...WRITE_BATCH_TOOLS]
    .find((tool) => tool.name === name)!
    .handler(ctx, args);

async function refusalOf(result: Promise<unknown>): Promise<MCPError> {
  const thrown = await result.then(
    () => null,
    (err: unknown) => err,
  );
  expect(thrown).toBeInstanceOf(MCPError);
  return thrown as MCPError;
}

function filesUnder(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .toSorted();
}

describe("which notes share a lock", () => {
  test("a note, a link to it, a linked folder and another letter case are one lock", () => {
    const note = seed("Plan.md");
    const linkedFolder = join(root, "linked");
    fs.symlinkSync(join(vault, "Notes"), linkedFolder, "junction");
    const names = [join(linkedFolder, "Plan.md"), join(vault, "notes", "PLAN.md")];
    try {
      fs.symlinkSync(note, join(vault, "Notes", "Alias.md"), "file");
      names.push(join(vault, "Notes", "Alias.md"));
    } catch (err) {
      // Windows makes a link to a file only for a privileged account.
      if (process.platform !== "win32") throw err;
    }
    for (const name of names) expect(noteLockTarget(name)).toBe(noteLockTarget(note));
    expect(noteLockTarget(seed("Other.md"))).not.toBe(noteLockTarget(note));
  });

  test("an accented name composed or not is one lock", () => {
    const composed = join(vault, "Notes", "Été.md".normalize("NFC"));
    expect(noteLockTarget(composed.normalize("NFD"))).toBe(noteLockTarget(composed));
  });

  test("a letter with two lower forms and one upper form is one lock", () => {
    // The long s: lower case leaves it apart, a file system that ignores case does not.
    const name = (s: string): string => join(vault, "Notes", `pa${s}t.md`);
    expect(noteLockTarget(name("\u017f"))).toBe(noteLockTarget(name("s")));
  });

  test("the lock lies outside the vault and is gone after the write", () => {
    const note = seed("Plan.md");
    const before = filesUnder(vault);
    withNoteLock(note, () => {
      expect(fs.existsSync(`${noteLockTarget(note)}.lock`)).toBe(true);
      expect(filesUnder(vault)).toEqual(before);
    });
    expect(fs.existsSync(`${noteLockTarget(note)}.lock`)).toBe(false);
  });
});

describe("one process and a dead one", () => {
  test("a write inside a write of the same note does not wait for itself", async () => {
    const note = seed("Plan.md");
    const alias = join(vault, "notes", "plan.md");
    const nested = withNoteLock(note, () =>
      withNoteLock(alias, () => {
        editPageFrontmatter(note, { status: "open" }, undefined, withNoteLock);
        return "ran";
      }),
    );
    expect(nested).toBe("ran");
    expect(fs.readFileSync(note, "utf8")).toContain("status: open");
    // The inner one did not give the lock back early, nor keep it.
    withNoteLock(note, () => {
      withNoteLock(note, () => {});
      expect(fs.existsSync(`${noteLockTarget(note)}.lock`)).toBe(true);
    });
    await call("brain_append_note", { path: "Notes/Plan.md", content: "More." });
    expect(fs.readFileSync(note, "utf8")).toContain("More.");
  });

  test("an error inside the write gives the lock back", () => {
    const note = seed("Plan.md");
    expect(() =>
      withNoteLock(note, () => {
        throw new Error("the write failed");
      }),
    ).toThrow("the write failed");
    expect(withNoteLock(note, () => "ran")).toBe("ran");
  });

  test("a state folder that takes no lock refuses the write by name", () => {
    const note = seed("Plan.md");
    const file = join(root, "no-folder");
    fs.writeFileSync(file, "");
    const before = process.env["XDG_STATE_HOME"];
    let thrown: unknown;
    let ran = false;
    try {
      process.env["XDG_STATE_HOME"] = file;
      withNoteLock(note, () => {
        ran = true;
      });
    } catch (err) {
      thrown = err;
    } finally {
      if (before === undefined) delete process.env["XDG_STATE_HOME"];
      else process.env["XDG_STATE_HOME"] = before;
    }
    expect(ran).toBe(false);
    expect(refusedByBusyLock(thrown)).toBe(false);
    expect((thrown as Error).message).toStartWith(
      "Plan.md was left as it is: its lock could not be made in the state folder",
    );
  });

  test("a writer killed with the lock holds the note until the lock is a minute old", async () => {
    const note = seed("Plan.md");
    const script = join(root, "killed.ts");
    const source = join(import.meta.dir, "../../../../src/core/store/local-lock.ts");
    fs.writeFileSync(
      script,
      `import { withNoteLock } from ${JSON.stringify(source)};\n` +
        `withNoteLock(process.argv[2], () => process.kill(process.pid, "SIGKILL"));\n` +
        `await Bun.sleep(30_000);\n`,
    );
    const child = Bun.spawnSync([process.execPath, script, note], { env: { ...process.env } });
    expect(child.exitCode).not.toBe(0);
    const lock = `${noteLockTarget(note)}.lock`;
    expect(fs.existsSync(lock)).toBe(true);

    const append = { path: "Notes/Plan.md", content: "More." };
    const refused = await refusalOf(call("brain_append_note", append));
    expect(refused.data).toMatchObject({ code: "note_busy", operations_written: 0 });
    expect(fs.readFileSync(note, "utf8")).toBe("Start.\n");

    const old = new Date(Date.now() - STORE_LOCK_STALE_MS - 1_000);
    fs.utimesSync(lock, old, old);
    await call("brain_append_note", append);
    expect(fs.readFileSync(note, "utf8")).toContain("More.");
    expect(fs.existsSync(lock)).toBe(false);
  });
});

describe("a note another process holds", () => {
  test("is refused by name, and the write never runs", () => {
    const note = seed("Plan.md");
    heldElsewhere(note);
    let ran = false;
    let thrown: unknown;
    try {
      withNoteLock(note, () => {
        ran = true;
      });
    } catch (err) {
      thrown = err;
    }
    expect(ran).toBe(false);
    expect(thrown).toBeInstanceOf(LockBusyError);
    expect(refusedByBusyLock(thrown)).toBe(true);
    expect((thrown as Error).message).toStartWith(
      "Plan.md was left as it is: another writer on this machine holds it",
    );
    // The message can reach another machine; the holder is on the error alone.
    for (const own of [root, HOLDER_COMMAND, String(process.pid)]) {
      expect((thrown as Error).message).not.toContain(own);
    }
    expect((thrown as LockBusyError).holder).toContain(HOLDER_COMMAND);
  });

  test("the note tools refuse it with note_busy", async () => {
    const note = seed("Plan.md");
    heldElsewhere(note);
    for (const tool of ["brain_append_note", "brain_update_note"]) {
      const refused = await refusalOf(call(tool, { path: "Notes/Plan.md", content: "New." }));
      expect(refused.data).toMatchObject({
        code: "note_busy",
        path: "Notes/Plan.md",
        operations_written: 0,
      });
    }
    expect(fs.readFileSync(note, "utf8")).toBe("Start.\n");
  });

  test("a batch with it writes none of its notes", async () => {
    const first = seed("First.md");
    const second = seed("Second.md");
    const free = heldElsewhere(second);
    const operations = ["First", "Second"].map((name) => ({
      op: "append_note",
      path: `Notes/${name}.md`,
      content: "New.",
    }));
    const refused = await refusalOf(call("brain_write_batch", { operations }));
    expect(refused.data).toMatchObject({ code: "note_busy", index: 1, operations_written: 0 });
    expect(fs.readFileSync(first, "utf8")).toBe("Start.\n");

    free();
    await call("brain_write_batch", { operations });
    for (const note of [first, second]) expect(fs.readFileSync(note, "utf8")).toContain("New.");
  });

  test.each(["note_busy", "target_changed"])(
    "a batch %s stops after its first note says which operations to repeat",
    async (code) => {
      const first = seed("First.md");
      const second = seed("Second.md");
      const operations = ["First", "Second"].map((name) => ({
        op: "append_note",
        path: `Notes/${name}.md`,
        content: "New.",
      }));
      const refused = await withStepBeforeName(
        first,
        () => {
          if (code === "note_busy") heldElsewhere(second);
          else fs.writeFileSync(second, "Changed.\n");
        },
        () => refusalOf(call("brain_write_batch", { operations, request_id: "one-batch" })),
      );
      expect(refused.data).toMatchObject({ code, index: 1, operations_written: 1 });
      expect(refused.message).toContain("repeat only those from index 1 on");
      expect(fs.readFileSync(first, "utf8")).toContain("New.");
      expect(fs.readFileSync(second, "utf8")).not.toContain("New.");
    },
  );

  test.each([
    ["repeat only those from index 2 on", 3],
    ["the operations up to index 1 are written: repeat none of them", 2],
  ])("a batch counts a log line whose entry stands as written: %s", async (says, length) => {
    seed("First.md");
    const last = seed("Last.md");
    const operations = [
      { op: "append_note", path: "Notes/First.md", content: "New." },
      { op: "append_log_line", text: "Counted the terns." },
      { op: "append_note", path: "Notes/Last.md", content: "New." },
    ].slice(0, length);
    const append = fs.appendFileSync;
    const open = fs.openSync;
    const fault = (path: unknown): void => {
      if (/[\\/]log[\\/][^\\/]*\.md$/.test(String(path))) {
        throw Object.assign(new Error("ENOSPC: no space left"), { code: "ENOSPC" });
      }
    };
    const spies = [
      spyOn(fs, "appendFileSync").mockImplementation((path, data, options) => {
        fault(path);
        append(path, data, options);
      }),
      spyOn(fs, "openSync").mockImplementation((path, flags, mode) => {
        fault(path);
        return open(path, flags, mode);
      }),
    ];
    let refused: unknown;
    try {
      refused = await call("brain_write_batch", { operations }).catch((err: unknown) => err);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    const logged = filesUnder(join(vault, "Brain", "log"))
      .filter((name) => name.endsWith(".jsonl"))
      .map((name) => fs.readFileSync(join(vault, "Brain", "log", name), "utf8"))
      .join("");
    expect(logged).toContain("Counted the terns.");
    expect((refused as Error).message).toContain(says);
    expect(fs.readFileSync(last, "utf8")).toBe("Start.\n");
  });

  test("a batch whose new note was made meanwhile says which operations to repeat", async () => {
    const first = seed("First.md");
    const second = join(vault, "Notes", "Second.md");
    const operations = [
      { op: "append_note", path: "Notes/First.md", content: "New." },
      { op: "create_note", path: "Notes/Second.md", content: "Mine." },
    ];
    const refused = await withStepBeforeName(
      first,
      () => fs.writeFileSync(second, "Another writer's.\n"),
      () => refusalOf(call("brain_write_batch", { operations })),
    );
    expect(refused.data).toMatchObject({ code: "exists", index: 1, operations_written: 1 });
    expect(refused.message).toContain("repeat only those from index 1 on");
    expect(fs.readFileSync(second, "utf8")).toBe("Another writer's.\n");
  });

  test("a page edit refuses it as an edit that was not made", () => {
    const note = seed("Plan.md");
    heldElsewhere(note);
    const raw = fs.readFileSync(note, "utf8");
    const next = editFrontmatterText(raw, { status: "open" });
    expect(() => writeEditedPage(note, raw, next, withNoteLock)).toThrow(FrontmatterEditError);
    expect(() => editPageFrontmatter(note, { status: "open" }, undefined, withNoteLock)).toThrow(
      "another writer holds the page",
    );
    expect(fs.readFileSync(note, "utf8")).toBe(raw);
  });
});
