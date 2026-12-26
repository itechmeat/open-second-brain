/**
 * The seven promises of the notes contract page, exercised through the door
 * of `core/brain/notes` only, and the stamps a pinned instant leaves. Every
 * vault is temporary with a store and a configuration of its own; the
 * property test over staged target paths uses a fixed seed.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import * as fc from "fast-check";

import { readDeviceId } from "../../src/core/config.ts";
import { openNotes } from "../../src/core/brain/notes/index.ts";
import type { NoteRevertSelector } from "../../src/core/brain/notes/index.ts";
import { bootstrapBrain } from "../../src/core/install/init.ts";
import { REVIEW_LANE } from "../../src/core/paths/index.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { noteRefreshOperations } from "../../src/core/search/post-write-refresh.ts";
import { NOTE_LIFECYCLE_EFFECTS, SNAPSHOT_GATE } from "../helpers/destructive-effects.ts";
import { testRulePolicy as policy, testViewGuard } from "../helpers/rule-policy.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { searchOperations } from "../helpers/search-ports.ts";

setDefaultTimeout(60_000);

const {
  abandonSession,
  appendBrainNote,
  applyNoteRevert,
  applyPendingLane,
  applyWriteBatch,
  approveSession,
  createNote,
  dispatchSubmit,
  listNoteWrites,
  listPendingLane,
  noteLifecycle,
  openArtifactSession,
  planNoteRevert,
  readNotePart,
  readWriteSession,
  rejectPendingLane,
  stageForReview,
} = await openNotes().groups(
  "batch",
  "create",
  "history",
  "lifecycle",
  "log",
  "pending",
  "read",
  "session",
);

const mkTemp = tempDirs();
const SEED = 20261222;
const NOTES_APPROVAL = "OPEN_SECOND_BRAIN_WRITE_APPROVAL_NOTES_ENABLED";
/** An instant with nonzero milliseconds. */
const INSTANT = "2026-06-04T10:11:12.345Z";

const savedApproval = process.env[NOTES_APPROVAL];
afterEach(() => {
  if (savedApproval === undefined) delete process.env[NOTES_APPROVAL];
  else process.env[NOTES_APPROVAL] = savedApproval;
});

/** One vault with a store and a configuration of its own, and its notes operations. */
interface Place {
  readonly vault: string;
  readonly configPath: string;
}

function place(agent = "agent-a"): Place {
  const root = mkTemp("o2b-notes-promises-");
  const vault = join(root, "vault");
  const configPath = join(root, "config.yaml");
  mkdirSync(vault, { recursive: true });
  writeFileSync(configPath, `vault: ${vault}\nagent_name: ${agent}\n`, "utf8");
  bootstrapBrain(vault, { configPath });
  return { vault, configPath };
}

const io = ({ configPath }: Place) => ({
  policy,
  configPath,
  platformDirsEnv: processDirsEnv(),
});

function put({ vault }: Place, rel: string, text: string): void {
  const path = join(vault, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "utf8");
}

const read = ({ vault }: Place, rel: string): string => readFileSync(join(vault, rel), "utf8");
const has = ({ vault }: Place, rel: string): boolean => existsSync(join(vault, rel));

/** Every file under `root` with its bytes, by its path. */
function bytesUnder(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).toSorted()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else out[relative(root, path)] = readFileSync(path).toString("base64");
    }
  };
  if (existsSync(root)) walk(root);
  return out;
}

const create = (p: Place, path: string, content: string) =>
  createNote(p.vault, { ...io(p), path, content });

function update(p: Place, path: string, body: string) {
  const { results } = applyWriteBatch(p.vault, [{ kind: "update_note", path, body }], io(p));
  const only = results[0]!;
  if (only.kind !== "update_note") throw new Error(`an update answered as ${only.kind}`);
  if (!only.updated) throw new Error(`the update of ${path} wrote nothing`);
  return only;
}

const revertOpts = ({ configPath }: Place) => ({
  policy,
  platformDirsEnv: processDirsEnv(),
  configPath,
});

const undo = (p: Place, selector: NoteRevertSelector, digest: string) =>
  applyNoteRevert(p.vault, selector, digest, SNAPSHOT_GATE, revertOpts(p));

const move = (
  p: Place,
  input: { readonly path: string; readonly to: string; readonly apply: boolean },
) =>
  noteLifecycle(
    p.vault,
    {
      ...io(p),
      ...input,
      action: "rename",
      refresh: noteRefreshOperations(searchOperations),
      refreshSpawn: async () => {},
      protectToOwner: restrictToOwner,
    },
    NOTE_LIFECYCLE_EFFECTS,
  );

const listed = ({ vault }: Place) => listPendingLane(vault, REVIEW_LANE.notes, policy).entries;

/** The code a refused operation carries, or its answer when it was not refused. */
function codeOf(run: () => unknown): unknown {
  try {
    return { answered: run() };
  } catch (error) {
    return (error as { readonly code?: unknown }).code ?? String(error);
  }
}

describe("promise 1: a landed write returns a receipt, and a recorded write can be undone exactly", () => {
  test("every landed write carries the id of its ledger row or why there is none", () => {
    const p = place();
    const created = create(p, "Notes/a.md", "first\n");
    if (created.outcome !== "created") throw new Error(`the note was ${created.outcome}`);
    const updated = update(p, "Notes/a.md", "second\n");
    const rows = listNoteWrites(p.vault, {}).writes;
    for (const receipt of [created, updated]) {
      if (receipt.write_id === null) expect(receipt.audit_reason).toBeTruthy();
      else expect(rows.map((row) => row.write_id)).toContain(receipt.write_id!);
    }
    expect(rows.map((row) => [row.op, row.target]).toSorted()).toEqual([
      ["create", "Notes/a.md"],
      ["update", "Notes/a.md"],
    ]);
    const [create0, update0] = ["create", "update"].map((op) => rows.find((r) => r.op === op)!);
    expect(update0!.hash_before).toBe(create0!.hash_after);
    expect(read(p, "Notes/a.md")).toContain("second");
  });

  test("two updates are undone to the bytes before the first, once", () => {
    const p = place("agent-b");
    put(p, "Notes/a.md", "# Kept\n\nby hand\n");
    const before = read(p, "Notes/a.md");
    update(p, "Notes/a.md", "one\n");
    update(p, "Notes/a.md", "two\n");
    const selector = { agent: "agent-b" };
    const plan = planNoteRevert(p.vault, selector);
    expect(plan.entries.map((e) => [e.action, e.target, e.writes.length])).toEqual([
      ["restore", "Notes/a.md", 2],
    ]);
    undo(p, selector, plan.digest);
    expect(read(p, "Notes/a.md")).toBe(before);
    const after = bytesUnder(p.vault);
    expect(codeOf(() => undo(p, selector, plan.digest))).toBe("digest_mismatch");
    expect(bytesUnder(p.vault)).toEqual(after);
  });

  test("a created note is removed when its writes are undone, and a drifted one is refused", () => {
    const p = place("agent-b");
    create(p, "Notes/new.md", "new\n");
    update(p, "Notes/new.md", "newer\n");
    create(p, "Notes/drift.md", "mine\n");
    put(p, "Notes/drift.md", "changed by hand\n");
    const selector = { agent: "agent-b" };
    const plan = planNoteRevert(p.vault, selector);
    const reasons = Object.fromEntries(plan.entries.map((e) => [e.target, [e.action, e.reason]]));
    expect(reasons["Notes/new.md"]).toEqual(["delete", undefined]);
    expect(reasons["Notes/drift.md"]).toEqual(["refuse", "drift"]);
    undo(p, selector, plan.digest);
    expect(has(p, "Notes/new.md")).toBe(false);
    expect(read(p, "Notes/drift.md")).toBe("changed by hand\n");
  });
});

describe("promise 2: a refused write leaves the vault unchanged", () => {
  test("outside the vault, a blank overwrite and an occupied target each fail with their error", () => {
    const p = place();
    put(p, "Notes/a.md", "text\n");
    const before = bytesUnder(p.vault);
    expect([
      codeOf(() => create(p, "../outside.md", "x")),
      codeOf(() => update(p, "Notes/a.md", "  \n")),
      codeOf(() => create(p, "Notes/a.md", "other")),
    ]).toEqual(["invalid_path", "blank_overwrite_refused", "exists"]);
    expect(bytesUnder(p.vault)).toEqual(before);
    expect(listNoteWrites(p.vault, {}).writes).toEqual([]);
  });

  test("a policy value without an operation the write reads is refused by its name first", () => {
    const p = place();
    const before = bytesUnder(p.vault);
    const { checkWriteBinding: _dropped, ...partial } = policy;
    const run = () =>
      createNote(p.vault, {
        ...io(p),
        policy: partial as never,
        path: "Notes/a.md",
        content: "x",
      });
    expect(run).toThrow(TypeError);
    expect(run).toThrow(/checkWriteBinding/);
    expect(bytesUnder(p.vault)).toEqual(before);
  });
});

describe("promise 3: nothing that waits for approval reaches a note before it is approved", () => {
  test("staged notes are listed, one is applied as staged and one is rejected", () => {
    const p = place();
    process.env[NOTES_APPROVAL] = "true";
    const [kept, dropped] = ["Notes/kept.md", "Notes/dropped.md"].map((path) => {
      const res = create(p, path, `body of ${path}\n`);
      if (res.outcome !== "staged") throw new Error(`${path} was not staged: ${res.outcome}`);
      expect([path, has(p, path)]).toEqual([path, false]);
      return res;
    });
    expect(
      listed(p)
        .map((e) => e.publishTarget)
        .toSorted(),
    ).toEqual(["Notes/dropped.md", "Notes/kept.md"]);
    const staged = readFileSync(listed(p).find((e) => e.id === kept!.pendingId)!.path, "utf8");
    applyPendingLane(p.vault, kept!.pendingId!, SNAPSHOT_GATE, {
      policy,
      viewGuard: testViewGuard(),
    });
    expect(read(p, "Notes/kept.md")).toBe(staged);
    rejectPendingLane(p.vault, dropped!.pendingId!, "not needed", SNAPSHOT_GATE, { policy });
    expect(has(p, "Notes/dropped.md")).toBe(false);
    expect(listed(p)).toEqual([]);
  });

  test("a staged target path survives the queue", async () => {
    const p = place();
    const segment = fc
      .string({ minLength: 1, maxLength: 12, unit: "grapheme" })
      .filter((s) => !/[/\\\u0000-\u001f]/.test(s) && s.trim() === s && !/^\.+$/.test(s))
      .filter((s) => encodeURIComponent(s).length <= 60);
    await fc.assert(
      fc.property(fc.uniqueArray(segment, { minLength: 1, maxLength: 3 }), (parts) => {
        const target = `Notes/${parts.join("/")}.md`;
        if (listed(p).some((e) => e.publishTarget === target)) return;
        const { pendingId } = stageForReview(p.vault, REVIEW_LANE.notes, target, () => "x\n");
        expect(listed(p).find((e) => e.id === pendingId)?.publishTarget).toBe(target);
      }),
      { seed: SEED, numRuns: 40 },
    );
  });

  test("the permissions document decides over the setting of the lane", () => {
    const p = place();
    delete process.env[NOTES_APPROVAL];
    const document = join(p.vault, "Brain", "_permissions.yaml");
    writeFileSync(document, "version: 1\ndefault_action: ask\n", "utf8");
    expect(create(p, "Notes/asked.md", "x\n").outcome).toBe("staged");
    expect(has(p, "Notes/asked.md")).toBe(false);
    process.env[NOTES_APPROVAL] = "true";
    writeFileSync(document, "version: 1\ndefault_action: allow\n", "utf8");
    expect(create(p, "Notes/allowed.md", "x\n").outcome).toBe("created");
  });

  test("a session in review mode and an abandoned one change no note", () => {
    const p = place();
    const artifact = "---\nkind: note\n---\n\n# Decision\n\nWe adopt it.\n";
    const open = (targetPath: string) =>
      openArtifactSession(p.vault, {
        readDeviceId,
        agent: "agent-a",
        targetPath,
        requireReview: true,
      }).session_id;
    const parked = open("Brain/notes/parked.md");
    const submitted = dispatchSubmit(p.vault, {
      sessionId: parked,
      text: artifact,
      policy,
      configPath: p.configPath,
    });
    expect(submitted.status).toBe("needs-review");
    abandonSession(p.vault, { sessionId: open("Brain/notes/gone.md") });
    expect([has(p, "Brain/notes/parked.md"), has(p, "Brain/notes/gone.md")]).toEqual([
      false,
      false,
    ]);
    expect(approveSession(p.vault, { sessionId: parked, policy }, p.configPath).status).toBe(
      "done",
    );
    expect(read(p, "Brain/notes/parked.md")).toBe(artifact);
  });
});

describe("promise 4: a moved note keeps its bytes and the links that name it", () => {
  test("a plan writes nothing, and the applied move rewrites the links outside code", async () => {
    const p = place();
    put(p, "Projects/Old.md", "# Old\n\nbytes\n");
    put(p, "Notes/one.md", "see [[Old]] and `[[Old]]`\n");
    put(p, "Notes/two.md", "see [[Projects/Old|the plan]]\n");
    const before = bytesUnder(p.vault);
    const target = { path: "Projects/Old.md", to: "Projects/New.md" };
    expect((await move(p, { ...target, apply: false })).applied).toBe(false);
    expect(bytesUnder(p.vault)).toEqual(before);
    expect((await move(p, { ...target, apply: true })).applied).toBe(true);
    expect([has(p, "Projects/Old.md"), read(p, "Projects/New.md")]).toEqual([
      false,
      "# Old\n\nbytes\n",
    ]);
    expect(read(p, "Notes/one.md")).toBe("see [[New]] and `[[Old]]`\n");
    expect(read(p, "Notes/two.md")).toMatch(/^see \[\[(?:Projects\/)?New\|the plan\]\]\n$/);
  });

  test("an occupied destination is refused and nothing changes", async () => {
    const p = place();
    put(p, "Projects/Old.md", "old\n");
    put(p, "Projects/New.md", "new\n");
    const before = bytesUnder(p.vault);
    let code: unknown = "applied";
    try {
      await move(p, { path: "Projects/Old.md", to: "Projects/New.md", apply: true });
    } catch (error) {
      code = (error as { readonly code?: unknown }).code;
    }
    expect(code).toBe("destination_occupied");
    expect(bytesUnder(p.vault)).toEqual(before);
  });

  test("an ambiguous basename and the observation log stay as they are", async () => {
    const p = place();
    put(p, "Projects/Plan.md", "one\n");
    put(p, "Archive2/Plan.md", "two\n");
    put(p, "Notes/one.md", "see [[Plan]]\n");
    put(p, "Brain/log/2026-06-01.md", "# Log\n\n- saw [[Projects/Plan]]\n");
    const log = bytesUnder(join(p.vault, "Brain", "log"));
    const res = await move(p, { path: "Projects/Plan.md", to: "Projects/Next.md", apply: true });
    expect(res.references.basename).toBe("ambiguous");
    expect(read(p, "Notes/one.md")).toBe("see [[Plan]]\n");
    const after = bytesUnder(join(p.vault, "Brain", "log"));
    for (const [path, bytes] of Object.entries(log))
      expect([path, after[path]]).toEqual([path, bytes]);
  });
});

describe("promise 5: a write that names a state of the note never writes over another one", () => {
  test("of two writers that read one state the first is applied and the second is told", () => {
    const p = place();
    create(p, "Notes/a.md", "text\n");
    const { checksum } = readNotePart(p.vault, { ...io(p), path: "Notes/a.md" });
    const write = (body: string) =>
      applyWriteBatch(
        p.vault,
        [{ kind: "update_note", path: "Notes/a.md", body, expectedChecksum: checksum }],
        io(p),
      );
    write("of the first\n");
    const before = bytesUnder(p.vault);
    expect(codeOf(() => write("of the second\n"))).toBe("checksum_mismatch");
    expect(bytesUnder(p.vault)).toEqual(before);
    expect(read(p, "Notes/a.md")).toContain("of the first");
  });
});

describe("promise 6: a page its owner locked stays as it is", () => {
  test("a write, a move, a batch and a revert leave it, and an open page beside it too", async () => {
    const p = place();
    put(p, "Notes/open.md", "open\n");
    create(p, "Notes/mine.md", "text\n");
    const { digest } = planNoteRevert(p.vault, { agent: "agent-a" });
    put(p, "Notes/mine.md", "---\nlocked: true\n---\n\ntext\n");
    const before = bytesUnder(p.vault);
    const both = () =>
      applyWriteBatch(
        p.vault,
        [
          { kind: "append_note", path: "Notes/open.md", content: "more" },
          { kind: "append_note", path: "Notes/mine.md", content: "more" },
        ],
        io(p),
      );
    expect([codeOf(() => update(p, "Notes/mine.md", "other\n")), codeOf(both)]).toEqual([
      "PAGE_LOCKED",
      "PAGE_LOCKED",
    ]);
    const moved = move(p, { path: "Notes/mine.md", to: "Notes/other.md", apply: true });
    expect(await moved.then(String, (error) => (error as { code?: string }).code)).toBe(
      "PAGE_LOCKED",
    );
    const selector = { agent: "agent-a" };
    expect(codeOf(() => undo(p, selector, digest))).not.toHaveProperty("answered");
    // A plan made now names the page and leaves it too.
    const now = planNoteRevert(p.vault, selector);
    expect(now.entries.map(({ target, action, reason }) => [target, action, reason])).toEqual([
      ["Notes/mine.md", "refuse", "PAGE_LOCKED"],
    ]);
    expect(codeOf(() => undo(p, selector, now.digest))).toBe("nothing_to_apply");
    expect(bytesUnder(p.vault)).toEqual(before);
  });
});

/** A write of a note, as an update of its text, its fields or a part, or an append. */
const anyWrite = fc.oneof(
  fc.record({ kind: fc.constant("update_note" as const), body: fc.string({ minLength: 1 }) }),
  fc.record({
    kind: fc.constant("update_note" as const),
    frontmatter: fc.dictionary(
      fc.constantFrom("title", "tags", "due", "locked", "Locked"),
      fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null)),
      { minKeys: 1 },
    ),
  }),
  fc.record({
    kind: fc.constant("update_note" as const),
    edit: fc.record({ mode: fc.constant("prepend" as const), text: fc.constant("Top.") }),
  }),
  fc.record({ kind: fc.constant("append_note" as const), content: fc.constant("More.") }),
);

describe("promise 6: the mark is the one of the file", () => {
  test("whatever a write sends, the page stays until the line is gone from the file", async () => {
    const p = place();
    const path = "Notes/closed.md";
    const line = fc.constantFrom("locked: true", "Locked: TRUE", 'locked: "true"');
    const field = fc.array(fc.constantFrom("title: A", "# mine", "due: 2026-01-31"), {
      maxLength: 2,
    });
    let sent = 0;
    await fc.assert(
      fc.property(
        line,
        field,
        fc.constantFrom("\n", "\r\n"),
        anyWrite,
        (mark, held, end, write) => {
          const page = (lines: ReadonlyArray<string>): string =>
            ["---", ...held, ...lines, "---", "", "# A", "Text.", ""].join(end);
          const run = (): unknown => {
            const [only] = applyWriteBatch(p.vault, [{ ...write, path }], io(p)).results;
            return only;
          };
          put(p, path, page([mark]));
          expect(codeOf(run)).toBe("PAGE_LOCKED");
          expect(read(p, path)).toBe(page([mark]));

          put(p, path, page([]));
          const open = codeOf(run);
          expect(open).not.toBe("PAGE_LOCKED");
          if (read(p, path) !== page([])) sent += 1;
        },
      ),
      { seed: SEED, numRuns: 150 },
    );
    expect(sent).toBeGreaterThan(80);
  });
});

describe("promise 7: vaults do not affect each other", () => {
  test("writes, reverts and staged notes run alternately in two vaults", () => {
    const [a, b] = [place("agent-a"), place("agent-b")];
    create(a, "Notes/same.md", "of a\n");
    create(b, "Notes/same.md", "of b\n");
    update(a, "Notes/same.md", "of a, again\n");
    expect(read(b, "Notes/same.md")).toContain("of b");

    const plan = planNoteRevert(b.vault, { agent: "agent-b" });
    expect(plan.entries.map((e) => e.writes.length)).toEqual([1]);
    const beforeA = bytesUnder(a.vault);
    undo(b, { agent: "agent-b" }, plan.digest);
    expect([has(b, "Notes/same.md"), bytesUnder(a.vault)]).toEqual([false, beforeA]);

    process.env[NOTES_APPROVAL] = "true";
    const [stagedA, stagedB] = [a, b].map((p) => create(p, "Notes/staged.md", "waits\n"));
    if (stagedA!.outcome !== "staged" || stagedB!.outcome !== "staged") {
      throw new Error("both notes were to be staged");
    }
    applyPendingLane(a.vault, stagedA!.pendingId!, SNAPSHOT_GATE, {
      policy,
      viewGuard: testViewGuard(),
    });
    expect([has(a, "Notes/staged.md"), has(b, "Notes/staged.md")]).toEqual([true, false]);
    expect([listed(a).length, listed(b).length]).toEqual([0, 1]);

    expect(
      listNoteWrites(a.vault, {})
        .writes.map((w) => w.agent)
        .every((agent) => agent === "agent-a"),
    ).toBe(true);
    expect(listNoteWrites(b.vault, { agent: "agent-a" }).writes).toEqual([]);
  });
});

describe("stamps keep the text of the instant they are given", () => {
  test("a narrative note is stamped at the whole second of a pinned instant", () => {
    const p = place();
    const res = appendBrainNote({
      vault: p.vault,
      text: "pinned",
      agent: "agent-a",
      now: new Date(INSTANT),
      configPath: p.configPath,
      platformDirsEnv: processDirsEnv(),
    });
    expect(res.logged_at).toBe("2026-06-04T10:11:12Z");
  });

  test("a write session keeps the milliseconds of a pinned instant", () => {
    const p = place();
    const { session_id } = openArtifactSession(p.vault, {
      readDeviceId,
      agent: "agent-a",
      targetPath: "Brain/notes/x.md",
      now: INSTANT,
    });
    expect(readWriteSession(p.vault, session_id, INSTANT).session?.createdAt).toBe(INSTANT);
  });
});
