/**
 * Every way in by which a caller gives frontmatter refuses a key that nearly
 * says `visibility`: a create, a staged one, one of a batch, an update and an
 * artifact of a write session. A refused write changes no byte of the vault,
 * except the record of the session that takes the corrected artifact.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { defaultConfigPath, readDeviceId } from "../../../../src/core/config.ts";
import { openNotes } from "../../../../src/core/brain/notes/index.ts";
import type { NotesBatchGroup } from "../../../../src/core/brain/notes/index.ts";
import { CreateNoteError, WriteBatchError } from "../../../../src/core/paths/index.ts";
import { processDirsEnv } from "../../../../src/core/runtime/index.ts";
import type { FrontmatterMap } from "../../../../src/core/text/index.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";

type WriteOperation = Parameters<NotesBatchGroup["applyWriteBatch"]>[1][number];

const notes = openNotes();
const { createNote } = await notes.create();
const { applyWriteBatch } = await notes.batch();
const { dispatchSubmit, openArtifactSession } = await notes.session();

const CODE = "misspelled_visibility_key";
const MISSPELLED = { visiblity: "private" } as const;
const STAGE_NOTES_ENV = "OPEN_SECOND_BRAIN_WRITE_APPROVAL_NOTES_ENABLED";
const NOTE = "Notes/New.md";

let vault: string;
let staging: string | undefined;

beforeEach(() => {
  staging = process.env[STAGE_NOTES_ENV];
  vault = mkdtempSync(join(tmpdir(), "o2b-misspelled-key-"));
  // A folder of the brain in the vault: an unswitched machine with page files.
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

afterEach(() => {
  if (staging === undefined) delete process.env[STAGE_NOTES_ENV];
  else process.env[STAGE_NOTES_ENV] = staging;
  rmSync(vault, { recursive: true, force: true });
});

const caller = () => ({
  policy: testRulePolicy,
  platformDirsEnv: processDirsEnv(),
  configPath: defaultConfigPath(),
});

const create = (frontmatter: FrontmatterMap, over: object = {}) =>
  createNote(vault, { ...caller(), path: NOTE, frontmatter, content: "Text.", ...over });

const batch = (operations: ReadonlyArray<WriteOperation>) =>
  applyWriteBatch(vault, operations, caller());

/** Every file and folder of the vault, a file with its text. */
function tree(): Record<string, string | null> {
  const entries = readdirSync(vault, { recursive: true, withFileTypes: true });
  return Object.fromEntries(
    entries.map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return [path, entry.isFile() ? readFileSync(path, "utf8") : null];
    }),
  );
}

function seed(rel: string, text: string): string {
  const path = join(vault, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/** The error of a write that must be refused and must leave the vault as it was. */
function refused<E extends Error>(
  kind: abstract new (...args: never[]) => E,
  write: () => unknown,
) {
  const before = tree();
  let error: unknown;
  try {
    write();
  } catch (err) {
    error = err;
  }
  expect(error).toBeInstanceOf(kind);
  expect(tree()).toEqual(before);
  return error as E;
}

describe("a create", () => {
  test("is refused with both keys named and nothing written", () => {
    const error = refused(CreateNoteError, () => create({ title: "N", ...MISSPELLED }));
    expect(error.code).toBe(CODE);
    expect(error.message).toContain('"visiblity"');
    expect(error.message).toContain('"visibility"');
  });

  test("is refused for an informal key with a closing value, and not for another value", () => {
    const error = refused(CreateNoteError, () => create({ sensitvity: "confidential" }));
    expect(error.code).toBe(CODE);
    expect(error.message).toContain('"sensitivity"');
    expect(create({ acces: "by bus" }).outcome).toBe("created");
  });

  test("is refused before its body is judged and before an occupied target is", () => {
    seed(NOTE, "Taken.\n");
    const both = { template: "{{#open}}", content: "x", strict: true, ifExists: "skip" as const };
    expect(refused(CreateNoteError, () => create(MISSPELLED, both)).code).toBe(CODE);
  });

  test("is refused when notes are staged for review, and nothing is staged", () => {
    process.env[STAGE_NOTES_ENV] = "true";
    expect(refused(CreateNoteError, () => create(MISSPELLED)).code).toBe(CODE);
    expect(create({ visibility: "private" }).outcome).toBe("staged");
  });

  test("is refused without a row about the owner it names", () => {
    appendFileSync(
      join(vault, "Brain", "_brain.yaml"),
      "schema_version: 1\nintegrity:\n  owner_scope_writes: warn\n",
    );
    const owned = { owner: "somebody-else" };
    expect(refused(CreateNoteError, () => create({ ...owned, ...MISSPELLED })).code).toBe(CODE);
    const content = headed("visiblity");
    expect(refused(CreateNoteError, () => create(owned, { content })).code).toBe(CODE);
    // The same claim without the slip leaves its row, so the setting is in force.
    const before = Object.keys(tree()).length;
    create(owned);
    expect(Object.keys(tree()).length).toBeGreaterThan(before + 2);
  });

  test("is accepted with the exact key in any case and with ordinary words", () => {
    const accepted: ReadonlyArray<FrontmatterMap> = [
      { visibility: "private" },
      { Visibility: "private" },
      { visible: "shown", viability: "high", disability: "none", usability: "good" },
    ];
    for (const [at, frontmatter] of accepted.entries()) {
      const path = `Notes/Accepted-${at}.md`;
      expect(create(frontmatter, { path }).outcome).toBe("created");
      const [key, value] = Object.entries(frontmatter)[0]!;
      expect(readFileSync(join(vault, path), "utf8")).toContain(`${key}: ${value}`);
    }
  });
});

/** A body that begins with a page head of its own, which closes a page as the first head does. */
const headed = (key: string) => `\n---\n${key}: private\n---\n\nText.\n`;

describe("a page head at the beginning of a body", () => {
  const OLD = "Notes/Old.md";

  test("is asked in a create, of a content and of a template", () => {
    const misspelled = headed("visiblity");
    for (const over of [{ content: misspelled }, { content: undefined, template: misspelled }]) {
      const error = refused(CreateNoteError, () => create({ title: "N" }, over));
      expect(error.code).toBe(CODE);
      expect(error.message).toContain('"visiblity"');
      expect(error.message).toContain("at the beginning of the body");
    }
    expect(create({ title: "N" }, { content: headed("visibility") }).outcome).toBe("created");
  });

  test.each([
    ["of TOML", '+++\nvisiblity = "private"\n+++\n\nText.\n'],
    ["with a quoted key", '---\n"visiblity": private\n---\n\nText.\n'],
    ["with an informal key", "+++\nsensitvity = 'confidential'\n+++\n\nText.\n"],
    ["with a list", '+++\nsensitvity = ["work", "confidential"]\n+++\n\nText.\n'],
    ["with a comment", '+++\nsensitvity = "confidential" # ours\n+++\n\nText.\n'],
    ["with a sign of a comment in quotes", '+++\nsensitvity = ["team #1", "confidential"]\n+++\n'],
    ["with items below a comment", '---\n"sensitvity":\n\n  # ours\n  - confidential\n---\n'],
    ["with a tag ahead of the items", "---\nsensitvity: !!seq\n- confidential\n---\n"],
    ["with an apostrophe in a word", "---\nsensitvity: [confidential, team's] # it's ours\n---\n"],
    ["with a key and its value in one word", '---\n- visiblity:private\n"other": x\n---\n'],
    ["with a key in two items", "+++\n- sensitvity: confidential\n- sensitvity: low\n+++\n"],
    ["with items like keys", '---\n"sensitvity":\n- team:core\n- note: x\n- confidential\n---\n'],
    ["with items below", '---\n"sensitvity":\n  - confidential\n---\n\nText.\n'],
  ])("is asked in a head %s", (_name, content) => {
    expect(refused(CreateNoteError, () => create({ title: "N" }, { content })).code).toBe(CODE);
  });

  test.each([
    ["a sentence with commas", "---\nacces: staff, private, guests\n---\n\nText.\n"],
    ["a quoted one", '+++\nacces = "by bus, private, or taxi"\n+++\n\nText.\n'],
    ["a comment like a key", '---\n#visibility: private\n"other": x\n---\n\nText.\n'],
    ["an item beside a key", "---\n- acces: by bus\n- private\n---\n\nText.\n"],
  ])("closes nothing in a head with %s, and is accepted", (_name, content) => {
    expect(create({ title: "N" }, { content }).outcome).toBe("created");
  });

  test("a long list of keys in a head is read once", () => {
    const began = performance.now();
    for (const [k, line] of ["- a: b", "- a:", "#a:", "a:"].entries()) {
      const content = `---\n${`${line}\n`.repeat(20_000)}---\n\nText.\n`;
      expect(create({}, { content, path: `Notes/N${k}.md` }).outcome).toBe("created");
    }
    expect(performance.now() - began).toBeLessThan(5_000);
  });

  test("is asked in a batch, for a create and for a new body, before anything is written", () => {
    seed(OLD, "---\ntitle: O\n---\n\nText.\n");
    const first = { kind: "create_note", path: "Notes/First.md", content: "First." } as const;
    for (const [operation, path] of [
      [{ kind: "create_note", path: NOTE, content: headed("visiblity") }, NOTE],
      [{ kind: "update_note", path: OLD, body: headed("visiblity") }, OLD],
    ] as const) {
      const error = refused(WriteBatchError, () => batch([first, operation]));
      expect(error).toMatchObject({ code: CODE, index: 1, details: { path, key: "visiblity" } });
      // The body is the caller's to correct, in an update too.
      expect(error.message).not.toContain("edit the note directly");
    }
    batch([{ kind: "update_note", path: OLD, body: headed("visibility") }]);
  });

  test("is asked in an append that begins the text of a note, and in no other", () => {
    const text = headed("visiblity");
    for (const empty of ["", "---\ntitle: O\n---\n\n"]) {
      seed(OLD, empty);
      const error = refused(WriteBatchError, () =>
        batch([{ kind: "append_note", path: OLD, content: text }]),
      );
      expect(error).toMatchObject({ code: CODE, details: { path: OLD, key: "visiblity" } });
    }
    const path = seed(OLD, "---\ntitle: O\n---\n\nText.\n");
    batch([{ kind: "append_note", path: OLD, content: text }]);
    expect(readFileSync(path, "utf8")).toContain("Text.\n\n---\nvisiblity");
  });

  test("a rule and a key further down are text", () => {
    const text = "Text.\n\n---\nvisiblity: private\n---\n";
    expect(create({ title: "N" }, { content: text }).outcome).toBe("created");
  });
});

describe("a batch", () => {
  test("is refused as a whole, the operation and both keys named", () => {
    const error = refused(WriteBatchError, () =>
      batch([
        { kind: "create_note", path: "Notes/First.md", content: "First." },
        { kind: "create_note", path: NOTE, frontmatter: MISSPELLED, content: "Second." },
      ]),
    );
    expect(error).toMatchObject({ code: CODE, index: 1 });
    expect(error.message).toContain('did you mean "visibility"?');
  });

  test("is refused as a whole when creates are staged", () => {
    process.env[STAGE_NOTES_ENV] = "true";
    const error = refused(WriteBatchError, () =>
      batch([
        { kind: "create_note", path: "Notes/First.md", content: "First." },
        { kind: "create_note", path: NOTE, frontmatter: MISSPELLED, content: "Second." },
      ]),
    );
    expect(error).toMatchObject({ code: CODE, index: 1 });
  });
});

describe("an update", () => {
  const OLD = "Notes/Old.md";

  test("that sets a misspelled key is refused and points at the note itself", () => {
    seed(OLD, "---\ntitle: O\n---\n\nText.\n");
    for (const [frontmatter, key, meant] of [
      [{ visiblity: "private" }, "visiblity", "visibility"],
      [{ sensitvity: "secret" }, "sensitvity", "sensitivity"],
    ] as const) {
      const error = refused(WriteBatchError, () =>
        batch([{ kind: "update_note", path: OLD, frontmatter }]),
      );
      expect(error).toMatchObject({ code: CODE, details: { path: OLD, key } });
      expect(error.message).toContain(`did you mean "${meant}"?`);
      expect(error.message).toContain("edit the note directly");
    }
  });

  test("of a page that already holds one, with other keys or a body, is accepted", () => {
    const path = seed(OLD, "---\ntitle: O\nvisiblity: private\n---\n\nText.\n");
    batch([{ kind: "update_note", path: OLD, frontmatter: { title: "P" } }]);
    batch([{ kind: "update_note", path: OLD, body: "Other text." }]);
    const text = readFileSync(path, "utf8");
    expect(text).toContain("title: P\nvisiblity: private\n");
    expect(text).toContain("Other text.");
  });
});

const artifact = (key: string) => `---\nkind: note\n${key}: private\n---\n\n# Record\n\nText.\n`;

describe("a write session", () => {
  const TARGET = "Brain/notes/record.md";

  test("answers with the finding and takes the corrected artifact", () => {
    const opened = openArtifactSession(vault, {
      readDeviceId,
      agent: "fixture-agent",
      targetPath: TARGET,
    });
    const submit = (text: string) =>
      dispatchSubmit(vault, {
        sessionId: opened.session_id,
        text,
        policy: testRulePolicy,
        configPath: defaultConfigPath(),
      });
    const answer = submit(artifact("visiblity"));
    expect(answer.status).toBe("needs-correction");
    expect(answer.errors).toEqual([
      {
        code: "misspelled-visibility-key",
        path: "visiblity",
        message: expect.stringContaining('did you mean "visibility"?'),
      },
    ]);
    expect(answer.prompt).toContain('did you mean "visibility"?');
    expect(existsSync(join(vault, TARGET))).toBe(false);

    const inner = submit(`---\nkind: note\n---\n${headed("visiblity")}`);
    expect(inner.errors).toMatchObject([{ code: "misspelled-visibility-key", path: "visiblity" }]);

    expect(submit(artifact("visibility")).status).toBe("done");
    expect(readFileSync(join(vault, TARGET), "utf8")).toContain("visibility: private");
  });
});
