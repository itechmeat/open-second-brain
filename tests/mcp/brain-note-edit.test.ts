/**
 * The `edit` argument of `brain_update_note` and of the update in
 * `brain_write_batch` at the boundary: what is written, what is refused, and
 * that a caller on another machine learns nothing of a part it is not shown.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { setConfigJsonValue } from "../../src/core/config.ts";
import {
  DECLARED_PATTERNS_SETTING,
  TRANSPORT_REACH,
  type TransportReach,
} from "../../src/core/paths/index.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { withStepBeforeLock } from "../helpers/held-note.ts";
import { pinHome, tempDirs } from "../helpers/temp-dir.ts";
import { callTool } from "./remote-reader-fixture.ts";

pinHome("o2b-note-edit-");
const makeTemp = tempDirs();
const { local, remote } = TRANSPORT_REACH;

const NOTE = "Notes/plan.md";
const PAGE =
  "---\ntitle: Plan\n---\n\n# Plan\n\n## Decisions\n\nKeys expire.\n\n## Log\n\nKeys expire.\n";
/** A line whose value no caller on another machine is shown. */
const MASKED = ["pass", "word: hunter2hunter2"].join("");

type Args = Record<string, unknown>;
let at: { vault: string; configPath: string };

beforeEach(() => {
  const root = makeTemp("o2b-note-edit-");
  const vault = join(root, "vault");
  at = { vault, configPath: join(root, "config.yaml") };
  for (const dir of ["Notes", "Brain"]) mkdirSync(join(vault, dir), { recursive: true });
  writeFileSync(at.configPath, `vault: ${vault}\nagent_name: claude\n`);
  writeFileSync(join(vault, "Brain", "_brain.yaml"), "schema_version: 1\n");
  put(PAGE);
});

const put = (text: string): void => writeFileSync(join(at.vault, NOTE), text);
const page = (): string => readFileSync(join(at.vault, NOTE), "utf8");

interface Answer {
  readonly text: string;
  readonly refused: boolean;
  readonly body: Args;
}

async function call(reach: TransportReach, name: string, args: Args): Promise<Answer> {
  const text = await callTool(at, reach, name, args);
  const { result } = JSON.parse(text) as {
    result?: { isError?: boolean; structuredContent?: Args };
  };
  const refused = result === undefined || result.isError === true;
  return { text, refused, body: result?.structuredContent ?? {} };
}

const update = (edit: Args, more: Args = {}, reach: TransportReach = local): Promise<Answer> =>
  call(reach, "brain_update_note", { path: NOTE, edit, ...more });
const batch = (edit: Args, more: Args = {}, reach: TransportReach = local): Promise<Answer> =>
  call(reach, "brain_write_batch", {
    operations: [{ op: "update_note", path: NOTE, edit, ...more }],
  });
/** The single tool and the batch. */
const WAYS = [
  ["brain_update_note", update],
  ["brain_write_batch", batch],
] as const;

describe("an edit of a part", () => {
  for (const [name, send] of WAYS) {
    test(`${name}: each mode changes its place and nothing else`, async () => {
      const section = { mode: "replace_section", section: "Plan/Decisions" };
      const steps: ReadonlyArray<readonly [Args, string]> = [
        [{ ...section, text: "## Decisions\n\nNone." }, PAGE.replace("Keys expire.", "None.")],
        [
          { mode: "insert_before", section: "Log", text: "New." },
          PAGE.replace("## Log", "New.\n\n## Log"),
        ],
        [{ mode: "insert_after", section: "Log", text: "New." }, `${PAGE}\nNew.\n`],
        [{ mode: "prepend", text: "New." }, PAGE.replace("# Plan", "New.\n\n# Plan")],
        [
          { mode: "replace_text", find: "Keys", expected_count: 2, text: "Tokens" },
          PAGE.replaceAll("Keys", "Tokens"),
        ],
      ];
      for (const [edit, expected] of steps) {
        put(PAGE);
        const { refused, text } = await send(edit);
        expect(refused, text).toBe(false);
        expect(page()).toBe(expected);
      }
    });

    test(`${name}: the refusals name their reason and leave the page`, async () => {
      const refusals: ReadonlyArray<readonly [string, Args, Args?]> = [
        ["section_not_found", { mode: "insert_after", section: "Nowhere", text: "x" }],
        ["section_heading_missing", { mode: "replace_section", section: "Log", text: "x" }],
        ["count_mismatch", { mode: "replace_text", find: "Keys", expected_count: 1, text: "x" }],
        ["blank_overwrite_refused", { mode: "replace_section", section: "Log", text: "" }],
        ["invalid_operation", { mode: "prepend", text: "```\nopen" }],
        ["edit", { mode: "prepend", text: "x" }, { content: "whole" }],
        ["needs a 'mode'", { mode: "append", text: "x" }],
        ["takes no 'find'", { mode: "prepend", text: "x", find: "y" }],
        ["needs 'section'", { mode: "insert_after", text: "x" }],
        ["needs 'expected_count'", { mode: "replace_text", find: "x", text: "y" }],
        ["must be an object", ["prepend"] as unknown as Args],
      ];
      for (const [reason, edit, more] of refusals) {
        const { refused, text } = await send(edit, more);
        expect(refused, text).toBe(true);
        expect(text).toContain(reason);
        expect(page()).toBe(PAGE);
      }
    });

    test(`${name}: an edit takes fields along and says when nothing changed`, async () => {
      const same = { mode: "replace_section", section: "Log", text: "## Log\n\nKeys expire." };
      const { text } = await send(same);
      expect(text).toContain("updated");
      expect(page()).toBe(PAGE);
      const sent = await send(same, { frontmatter: { title: null, state: "42" } });
      expect(sent.refused, sent.text).toBe(false);
      expect(page()).toBe(PAGE.replace("title: Plan", 'state: "42"'));
    });

    test(`${name}: the last text goes only with allow_empty`, async () => {
      put("# Plan\n\nx\n");
      const everything = {
        mode: "replace_text",
        find: "# Plan\n\nx\n",
        expected_count: 1,
        text: "",
      };
      expect((await send(everything)).text).toContain("blank_overwrite_refused");
      const section = { mode: "replace_section", section: "Plan", text: "" };
      expect((await send(section, { allow_empty: true })).refused).toBe(false);
      expect(page()).toBe("");
    });
  }

  for (const [name, send] of WAYS) {
    test(`${name}: an edit names the checksum of the read`, async () => {
      const { body } = await call(local, "brain_read_note", { path: NOTE });
      const edit = { mode: "insert_after", section: "Log", text: "New." };
      const old = { expected_checksum: body["checksum"] };
      expect((await send(edit, old)).refused).toBe(false);
      const changed = page();
      // The checksum is judged before the heading is looked up.
      const again = await send({ ...edit, section: "Nowhere" }, old);
      expect(again.text).toContain("checksum_mismatch");
      const now = await call(local, "brain_read_note", { path: NOTE });
      expect(again.text).toContain(String(now.body["checksum"]));
      expect(page()).toBe(changed);
    });

    test(`${name}: a value that is no checksum is refused by name`, async () => {
      for (const value of ["", "0123", "0123456789ABCDEF", "0123456789abcdef0", 7, ["x"]]) {
        const { text } = await send({ mode: "prepend", text: "x" }, { expected_checksum: value });
        expect(text).toContain("'expected_checksum' must be the 16 hexadecimal digits");
        expect(page()).toBe(PAGE);
      }
    });
  }

  test("a byte-identical edit is answered as not updated", async () => {
    const { body } = await update({
      mode: "replace_text",
      find: "Keys",
      expected_count: 2,
      text: "Keys",
    });
    expect(body["updated"]).toBe(false);
  });

  test("the lines of a CRLF page and a text sent with plain ends fit together", async () => {
    put(PAGE.replaceAll("\n", "\r\n"));
    await update({
      mode: "replace_text",
      find: "expire.\n\n## Log",
      expected_count: 1,
      text: "a\nb",
    });
    expect(page()).toBe(PAGE.replace("expire.\n\n## Log", "a\nb").replaceAll("\n", "\r\n"));
  });

  test("a byte-order mark and a page without front matter keep every byte in front", async () => {
    put("\uFEFFFirst.\n\n# A\n");
    await update({ mode: "insert_after", section: "A", text: "x" });
    expect(page()).toBe("\uFEFFFirst.\n\n# A\n\nx\n");
    // Lines are numbered as in the file, fields included.
    put("---\ntitle: Plan\n---\n\n# A\n# A\n");
    const { text } = await update({ mode: "insert_after", section: "A", text: "x" });
    expect(text).toContain("A (line 5), A (line 6)");
  });

  test("a text that starts with indented code stays code below what is put on top", async () => {
    const head = "---\ntitle: A\n---\n\n";
    put(`${head}    code one\n    code two\n`);
    await update({ mode: "prepend", text: "Intro." });
    expect(page()).toBe(`${head}Intro.\n\n    code one\n    code two\n`);
    // The indented line is no heading, for a reader and for an edit alike.
    put(`${head}    # install\n\n# install\n\nold\n`);
    const { refused, text } = await update({ mode: "insert_after", section: "install", text: "x" });
    expect(refused, text).toBe(false);
    expect(page()).toBe(`${head}    # install\n\n# install\n\nold\n\nx\n`);
  });

  test("a text is put on top of a page whose body it could turn into fields", async () => {
    put("Text.\n");
    const { refused } = await update({ mode: "prepend", text: "---\na: b\n---" });
    expect(refused).toBe(false);
    expect(page()).toBe("---\n---\n\n---\na: b\n---\n\nText.\n");
  });

  test("a placeholder at local reach does not take the place of a private part", async () => {
    const kept = "# Plan\n\n<private>\nkept words\n</private>\n";
    put(kept);
    const { text } = await update({
      mode: "replace_section",
      section: "Plan",
      text: "# Plan\n\n***PRIVATE***\n",
    });
    expect(text).toContain("private_parts_held");
    expect(page()).toBe(kept);
    // The owner's machine sees the part and may change it.
    await update({
      mode: "replace_text",
      find: "kept words",
      expected_count: 1,
      text: "other words",
    });
    expect(page()).toBe(kept.replace("kept", "other"));
  });

  test("a missing page is refused and not made", async () => {
    for (const reach of [local, remote]) {
      const { text } = await call(reach, "brain_update_note", {
        path: "Notes/none.md",
        edit: { mode: "prepend", text: "x" },
      });
      expect(text).toContain("target_missing");
    }
    expect(existsSync(join(at.vault, "Notes/none.md"))).toBe(false);
  });
});

describe("a caller on another machine", () => {
  const PRIVATE = `${PAGE}\n<private>\n## Hidden\nzzkept\n</private>\n`;
  const CREDENTIAL = `${PAGE}\n${MASKED}\n`;

  for (const [name, send] of WAYS) {
    test(`${name}: edits a page it is shown whole`, async () => {
      const edit = { mode: "replace_text", find: "Keys", expected_count: 2, text: "Tokens" };
      const { refused, text } = await send(edit, {}, remote);
      expect(refused, text).toBe(false);
      expect(page()).toBe(PAGE.replaceAll("Keys", "Tokens"));
    });

    test(`${name}: gets one answer for a page with a hidden part, whatever it names`, async () => {
      const guesses: Args[] = [
        { mode: "replace_text", find: "zzkept", expected_count: 1, text: "x" },
        { mode: "replace_text", find: "hunter2", expected_count: 2, text: "x" },
        { mode: "replace_text", find: "zznowhere", expected_count: 1, text: "x" },
        { mode: "replace_text", find: "Keys", expected_count: 2, text: "x" },
        { mode: "replace_section", section: "Hidden", text: "## Hidden\n" },
        { mode: "insert_after", section: "Nowhere", text: "x" },
        { mode: "prepend", text: "```\nopen" },
      ];
      for (const held of [PRIVATE, CREDENTIAL]) {
        put(held);
        const answers = new Set<string>();
        for (const guess of guesses) answers.add((await send(guess, {}, remote)).text);
        expect(answers.size).toBe(1);
        expect([...answers][0]).toContain("private_parts_held");
        expect(page()).toBe(held);
      }
    });
  }

  test("edits a page it is shown whole, however the text begins", async () => {
    const pages = [
      ["---\ntitle: A\n---\n\n    code\n", "---\ntitle: A\n---\n\nx\n\n    code\n"],
      ["\uFEFF# Real\n\nold\n", "\uFEFFx\n\n# Real\n\nold\n"],
      ["---\ntitle: A\n---", "---\ntitle: A\n---\nx\n"],
    ] as const;
    for (const [held, expected] of pages) {
      put(held);
      const { refused, text } = await update({ mode: "prepend", text: "x" }, {}, remote);
      expect(refused, text).toBe(false);
      expect(page()).toBe(expected);
    }
  });

  test("names the checksum of the text it is shown, and gets no other", async () => {
    const held = (secret: string): string => PRIVATE.replace("zzkept", secret);
    const append = (more: Args, reach: TransportReach) =>
      call(reach, "brain_append_note", { path: NOTE, content: "Added.", ...more });
    const sum = async (reach: TransportReach): Promise<unknown> =>
      (await call(reach, "brain_read_note", { path: NOTE })).body["checksum"];
    put(held("zzfirst"));
    const [seen, whole] = [await sum(remote), await sum(local)];
    expect(seen).not.toBe(whole);
    // The checksum of the whole page is none this caller may name or hears of.
    const guess = await append({ expected_checksum: whole }, remote);
    expect(guess.text).toContain("checksum_mismatch");
    expect(guess.text).toContain(String(seen));
    // A change of the hidden part alone is nothing this caller is told of.
    put(held("zzsecond"));
    expect(await sum(remote)).toBe(seen);
    expect((await append({ expected_checksum: whole }, local)).text).toContain("checksum_mismatch");
    const sent = await append({ expected_checksum: seen }, remote);
    expect(sent.refused, sent.text).toBe(false);
    expect(page()).toContain("zzsecond");
    expect(sent.body["checksum"]).toBe(await sum(remote));
    expect(sent.text).not.toContain(String(await sum(local)));
  });

  test("a note made private while it writes to it answers as a missing one", async () => {
    const { body } = await call(remote, "brain_read_note", { path: NOTE });
    const hidden = PAGE.replace("title: Plan", "visibility: private").replaceAll("Keys", "zzkept");
    const { text } = await withStepBeforeLock(
      join(at.vault, NOTE),
      () => put(hidden),
      () =>
        call(remote, "brain_append_note", {
          path: NOTE,
          content: "x",
          expected_checksum: body["checksum"],
        }),
    );
    expect(text).toContain("target_missing");
    expect(text).not.toContain("checksum");
    expect(page()).toBe(hidden);
  });

  test("a repeated request of this machine is answered without a checksum", async () => {
    put(PRIVATE);
    const args = {
      request_id: "request-1",
      operations: [{ op: "append_note", path: NOTE, content: "Added." }],
    };
    expect((await call(local, "brain_write_batch", args)).text).toContain("checksum");
    const again = await call(remote, "brain_write_batch", args);
    expect(again.text).toContain("duplicate");
    expect(again.text).not.toContain("checksum");
  });

  test("a whole text with the mark of a hidden credential does not replace the credential", async () => {
    put(CREDENTIAL);
    const shown = CREDENTIAL.split("---\n\n")[1]!;
    const masked = shown.replace(MASKED, `${MASKED.split(" ")[0]} ***REDACTED***`);
    const { text } = await call(remote, "brain_update_note", { path: NOTE, content: masked });
    expect(text).toContain("private_parts_held");
    expect(text).not.toContain("hunter2");
    expect(page()).toBe(CREDENTIAL);
    // Nor beside a mark of the text itself, where the marks do not add up to more.
    const beside = `${CREDENTIAL}\nWritten ***REDACTED*** by hand.\n`;
    put(beside);
    const swapped = await call(remote, "brain_update_note", { path: NOTE, content: masked });
    expect(swapped.text).toContain("private_parts_held");
    expect(page()).toBe(beside);
    // Nor where the hidden value takes in the mark that stands behind it.
    const behind = CREDENTIAL.replace(MASKED, `${MASKED} ***REDACTED***`);
    put(behind);
    const taken = await call(remote, "brain_update_note", { path: NOTE, content: masked });
    expect(taken.text).toContain("private_parts_held");
    expect(page()).toBe(behind);
    // On a page that holds the mark itself, it is a text like any other.
    put(`${masked}`);
    const again = await call(remote, "brain_update_note", { path: NOTE, content: `${masked}\nx` });
    expect(again.refused, again.text).toBe(false);
  });

  test("a hidden field of the front matter does not keep the text from being edited", async () => {
    const fields = `---\ntitle: Plan\n${MASKED}\n---\n\nText.\n`;
    put(fields);
    const { refused, text } = await update({ mode: "prepend", text: "Top." }, {}, remote);
    expect(refused, text).toBe(false);
    expect(page()).toBe(fields.replace("Text.", "Top.\n\nText."));
  });
});

describe("a note that is written with its checksum", () => {
  test("a creation returns the checksum the next write names", async () => {
    for (const reach of [local, remote]) {
      const path = `Notes/new-${reach}.md`;
      const made = await call(reach, "brain_create_note", {
        path,
        content: "New.\n\n<private>zz</private>",
      });
      const { body, text } = await call(reach, "brain_append_note", {
        path,
        content: "More.",
        expected_checksum: made.body["checksum"],
      });
      expect(body["appended"], text).toBe(true);
    }
  });

  test("a batch takes an edit for an update and for nothing else", async () => {
    const edit = { mode: "prepend", text: "Top." };
    for (const op of [
      { op: "create_note", path: "Notes/other.md", content: "x" },
      { op: "append_note", path: NOTE, content: "x" },
      { op: "append_log_line", text: "x" },
    ]) {
      const operations = [{ ...op, edit }];
      const { refused, text } = await call(local, "brain_write_batch", { operations });
      expect([refused, text]).toEqual([true, expect.stringContaining(`${op.op} takes no 'edit'`)]);
    }
    expect([existsSync(join(at.vault, "Notes/other.md")), page()]).toEqual([false, PAGE]);
  });

  test("a page that would be locked is refused before anything of its batch is written", async () => {
    const operations = [
      { op: "append_note", path: NOTE, content: "x" },
      { op: "create_note", path: "Notes/other.md", content: "x", frontmatter: { Locked: true } },
    ];
    const { text } = await call(local, "brain_write_batch", { operations });
    expect(text).toContain("reserved_frontmatter_key");
    expect([existsSync(join(at.vault, "Notes/other.md")), page()]).toEqual([false, PAGE]);
  });

  test("a batch takes a checksum for an update or an append and for nothing else", async () => {
    const send = (op: Args) => call(local, "brain_write_batch", { operations: [op] });
    const expected_checksum = "0123456789abcdef";
    for (const op of [
      { op: "create_note", path: "Notes/other.md" },
      { op: "append_log_line", text: "x" },
      { op: "apply_evidence", pref_id: "pref-x", artifact: "[[x]]", result: "applied" },
    ]) {
      const { text } = await send({ ...op, expected_checksum });
      expect(text).toContain(`${op.op} takes no 'expected_checksum'`);
    }
    expect(existsSync(join(at.vault, "Notes/other.md"))).toBe(false);
    const { text } = await send({
      op: "append_note",
      path: NOTE,
      content: "x",
      expected_checksum,
    });
    expect(text).toContain("checksum_mismatch");
  });
});

describe("where an edit of a part does not reach", () => {
  const EDIT = { mode: "insert_after", section: "Log", text: "more" };

  test("a server that only reads shows the part and refuses the edit", async () => {
    const server = new MCPServer(at, { reach: local, readOnly: true });
    const shown = await server.callTool("brain_read_note", { path: NOTE, section: "Log" });
    expect(JSON.stringify(shown)).toContain("Keys expire.");
    for (const [name, args] of [
      ["brain_update_note", { path: NOTE, edit: EDIT }],
      ["brain_write_batch", { operations: [{ op: "update_note", path: NOTE, edit: EDIT }] }],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one tool after the other over one page
      await expect(server.callTool(name, args)).rejects.toThrow("read");
      expect(page()).toBe(PAGE);
    }
  });

  for (const [name, send] of WAYS) {
    test(`${name}: a folder the owner closed is neither edited nor quoted`, async () => {
      writeFileSync(
        join(at.vault, "Brain", "_brain.yaml"),
        "schema_version: 1\nvault:\n  ignore_paths:\n    - Closed\n",
      );
      const closed = join(at.vault, "Closed", "plan.md");
      mkdirSync(join(at.vault, "Closed"));
      writeFileSync(closed, PAGE);
      for (const reach of [local, remote]) {
        for (const edit of [EDIT, { ...EDIT, section: "none" }]) {
          // oxlint-disable-next-line no-await-in-loop -- one caller after the other over one page
          const answer = await send(edit, { path: "Closed/plan.md" }, reach);
          expect(answer.refused).toBe(true);
          expect(answer.text).not.toContain("Decisions");
          expect(readFileSync(closed, "utf8")).toBe(PAGE);
        }
      }
    });

    test(`${name}: a head that nearly closes the page is refused, one that stood there is not`, async () => {
      const head = "---\nvisiblity: private\n---";
      const refused = await send({ mode: "prepend", text: head });
      expect(refused.text).toContain("misspelled_visibility_key");
      expect(page()).toBe(PAGE);
      put(`---\ntitle: Plan\n---\n\n${head}\n\n## Log\n\nold\n`);
      expect((await send(EDIT)).refused).toBe(false);
      expect(page()).toContain("more");
    });

    test(`${name}: a declared word stays in the page and out of the rows of the write`, async () => {
      setConfigJsonValue(DECLARED_PATTERNS_SETTING, [{ pattern: "northwind" }], at.configPath);
      const wrong = await send({
        mode: "replace_text",
        find: "northwind",
        expected_count: 2,
        text: "x",
      });
      expect(wrong.text).toContain("count_mismatch");
      expect(wrong.text).not.toContain("northwind");
      expect((await send({ ...EDIT, section: "Northwind" })).text).toContain("section_not_found");
      expect((await send({ ...EDIT, text: "Call Northwind." })).refused).toBe(false);
      expect((await send({ ...EDIT, text: "Again." })).refused).toBe(false);
      expect(page()).toContain("Call Northwind.");
      const holding = readdirSync(at.vault, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .filter((file) => /northwind/i.test(readFileSync(file, "latin1")))
        .map((file) => file.slice(at.vault.length + 1).replaceAll("\\", "/"));
      // The page, and the bytes a revert of the write puts back.
      expect(holding.map((file) => file.replace(/[0-9a-f]{64}$/, "*")).toSorted()).toEqual([
        "Brain/.state/write-images/*",
        NOTE,
      ]);
    });
  }
});
