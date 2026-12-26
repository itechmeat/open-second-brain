/**
 * `brain_read_note` at the boundary: the answer a caller gets, what it is
 * refused, and that a caller on another machine learns nothing of a part it
 * may not see, by no line, number, heading, count or checksum.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { atomicWriteFileSync } from "../../src/core/fs-atomic.ts";
import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { writeLanePage } from "../../src/core/store/lane-pages.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { switchDevice, writeMemoryFixture } from "../core/brain/fixtures/memory-twins.ts";
import { makeLaneEnv } from "../core/lanes/fixtures/lane-env.ts";
import { makeStoreEnv } from "../core/store/fixtures/store-env.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const bases: string[] = [];
afterEach(() => {
  for (const base of bases.splice(0)) rmSync(base, { recursive: true, force: true });
});

interface Fixture {
  readonly vault: string;
  readonly here: MCPServer;
  readonly afar: MCPServer;
}

function fixture(pages: Readonly<Record<string, string>>, config = "", brain = ""): Fixture {
  const base = mkTemp("read-note-tool-");
  bases.push(base);
  const vault = join(base, "vault");
  mkdirSync(vault);
  const configPath = join(base, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\nagent_name: claude\n${config}`);
  mkdirSync(join(vault, "Brain"));
  writeFileSync(join(vault, "Brain/_brain.yaml"), `schema_version: 1\n${brain}`);
  for (const [rel, text] of Object.entries(pages)) {
    mkdirSync(dirname(join(vault, rel)), { recursive: true });
    writeFileSync(join(vault, rel), text);
  }
  return {
    vault,
    here: new MCPServer({ vault, configPath }, { reach: TRANSPORT_REACH.local }),
    afar: new MCPServer({ vault, configPath }),
  };
}

type Args = Record<string, unknown>;

const read = async (server: MCPServer, args: Args): Promise<Record<string, unknown>> => {
  const { content } = await server.callTool("brain_read_note", args);
  return JSON.parse((content as ReadonlyArray<{ readonly text: string }>)[0]!.text);
};

/** The refusal as the caller gets it: message and data. */
async function refusal(server: MCPServer, args: Args): Promise<string> {
  try {
    await read(server, args);
  } catch (err) {
    const { message, data } = err as Error & { data?: unknown };
    return `${message} ${JSON.stringify(data)}`;
  }
  throw new Error("the read was answered");
}

/** The numbered lines of an answer, without the frame of a foreign text. */
const linesOf = (answer: Record<string, unknown>): string[] =>
  String(answer["content"])
    .split("\n")
    .filter((line) => /^\[\d+\]/.test(line));

const LONG = Array.from({ length: 300 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
const PAGE = "# Plan\n## Decisions\none\n### Auth\ntwo\n## Log\nthree\n";

describe("on this machine", () => {
  test("lines by start and count, and the same by the pointer of a hit", async () => {
    const { here } = fixture({ "Notes/a.md": LONG });
    const answer = await read(here, { path: "Notes/a.md", line_start: 120, line_count: 40 });
    expect(answer).toMatchObject({
      path: "Notes/a.md",
      line_start: 120,
      line_end: 159,
      lines_before: 119,
      lines_after: 141,
      total_lines: 300,
      pointer: "Notes/a.md:L120-L159",
    });
    expect(linesOf(answer).at(0)).toBe("[120] line 120");
    expect(linesOf(answer)).toHaveLength(40);
    expect(await read(here, { path: "Notes/a.md:L120-L159" })).toEqual(answer);
  });

  test("a section with its heading path", async () => {
    const { here } = fixture({ "Notes/a.md": PAGE });
    expect(await read(here, { path: "Notes/a.md", section: "Auth" })).toMatchObject({
      section: "Plan > Decisions > Auth",
      content: "[4] ### Auth\n[5] two",
    });
  });

  test("a cut answer names the next line and the end that was asked for", async () => {
    const { here } = fixture({ "Notes/a.md": `${"x".repeat(15_000)}\n`.repeat(3) });
    expect(await read(here, { path: "Notes/a.md" })).toMatchObject({
      line_end: 1,
      next_line: 2,
      asked_end: 3,
    });
  });

  test("two ways to name the part exclude each other", async () => {
    const { here } = fixture({ "Notes/a.md": PAGE });
    for (const args of [
      { path: "Notes/a.md:L1", line_start: 1 },
      { path: "Notes/a.md:L1", section: "Log" },
      { path: "Notes/a.md", line_count: 1, section: "Log" },
    ]) {
      expect(await refusal(here, args)).toContain("exclude each other");
    }
    expect(await refusal(here, { path: "Notes/a.md", line_start: 0 })).toContain("line_start");
  });

  test("a page below Brain can be read, a path of no write can not", async () => {
    const { here, vault } = fixture(
      { "Brain/ideas.md": "# Ideas\n", "Closed/a.md": PAGE, "Notes/a.md": PAGE },
      "",
      "vault:\n  ignore_paths:\n    - Closed\nnotes:\n  write_binding:\n    - Projects\n",
    );
    expect(linesOf(await read(here, { path: "Brain/ideas.md" }))).toEqual(["[1] # Ideas"]);
    // The write binding limits writes only.
    expect(linesOf(await read(here, { path: "Notes/a.md" }))).toHaveLength(7);
    for (const args of [
      { path: "Closed/a.md" },
      { path: "Closed/a.md:L1" },
      { path: "Closed/a.md", section: "Log" },
    ]) {
      expect(await refusal(here, args)).toContain('"code":"excluded"');
    }
    symlinkSync(dirname(vault), join(vault, "out"), "junction");
    expect(await refusal(here, { path: "out/config.md" })).toContain('"code":"outside_vault"');
    expect(await refusal(here, { path: "../config.md" })).toContain('"code":"invalid_path"');
  });
});

test("a code block on the first line of the text hides what looks like a heading in it", async () => {
  const { here } = fixture({ "Notes/a.md": "---\nt: A\n---\n\n  ```\n# not\n  ```\n\n# B\nend\n" });
  expect(await refusal(here, { path: "Notes/a.md", section: "not" })).toContain(
    "section_not_found",
  );
  const b = await read(here, { path: "Notes/a.md", section: "B" });
  expect(linesOf(b)).toEqual(["[9] # B", "[10] end"]);
});

describe("a caller on another machine", () => {
  const edge = (word: string): string => `-----${word} ${["PRIVATE", "KEY"].join(" ")}-----`;
  const PEM = [edge("BEGIN"), "bm90IGEga2V5", edge("END")];

  test("reads lines below a private part under the same numbers", async () => {
    const { here, afar } = fixture({
      "Notes/a.md": "# A\n<private>\n## Hidden\nx\ny\n</private>\n## Open\nend\n",
    });
    const open = { path: "Notes/a.md", section: "Open" };
    expect(linesOf(await read(afar, open))).toEqual(["[7] ## Open", "[8] end"]);
    expect(linesOf(await read(here, open))).toEqual(["[7] ## Open", "[8] end"]);
    expect(linesOf(await read(afar, { path: "Notes/a.md" }))).toEqual([
      "[1] # A",
      "[2] ***PRIVATE***",
      "[3] ",
      "[4] ",
      "[5] ",
      "[6] ",
      "[7] ## Open",
      "[8] end",
    ]);
  });

  test("asks for a hidden heading and for one that is not there, and hears the same", async () => {
    const { afar } = fixture({
      "Notes/a.md": "# A\n<private>\n## Hidden\n</private>\n",
      "Notes/b.md": "# A\n<private>\n## Other\n</private>\n",
    });
    const ask = async (path: string): Promise<string> =>
      (await refusal(afar, { path, section: "Hidden" })).replaceAll(path, "<path>");
    expect(await ask("Notes/a.md")).toBe(await ask("Notes/b.md"));
  });

  test("gets the answer of a missing page for a withheld one, a link to it too", async () => {
    const closedPage = "---\nvisibility: private\n---\n# Plan\n";
    const withheld = fixture({ "Notes/s.md": closedPage });
    const missing = fixture({});
    symlinkSync(join(withheld.vault, "Notes/s.md"), join(withheld.vault, "Notes/link.md"));
    for (const args of [
      { path: "Notes/s.md" },
      { path: "Notes/s.md:L4" },
      { path: "Notes/s.md", section: "Plan" },
      { path: "Notes/s.md", line_start: 99 },
      { path: "Notes/link.md" },
    ]) {
      expect(await refusal(withheld.afar, args)).toBe(await refusal(missing.afar, args));
    }
    expect(linesOf(await read(withheld.here, { path: "Notes/link.md" }))).toHaveLength(4);
  });

  test("gets that answer here too for a page of another owner, where the owner says so", async () => {
    const page = { "Notes/s.md": "---\nowner: somebody-else\n---\n# Plan\n" };
    const scoped = "integrity:\n  owner_scope_delivery: fail\n";
    const args = { path: "Notes/s.md" };
    expect(await refusal(fixture(page, "", scoped).here, args)).toBe(
      await refusal(fixture({}, "", scoped).here, args),
    );
    expect(linesOf(await read(fixture(page).here, args))).toHaveLength(4);
  });

  test("sees no line of a key of several lines, and the lines below keep their numbers", async () => {
    const { afar, here } = fixture({
      "Notes/a.md": ["# A", ...PEM, ["pass", "word: hunter2hunter2"].join(""), "# End", ""].join(
        "\n",
      ),
    });
    const lines = linesOf(await read(afar, { path: "Notes/a.md" }));
    expect(lines.at(-1)).toBe("[6] # End");
    expect(lines.join("\n")).not.toContain("bm90");
    expect(lines.join("\n")).not.toContain("hunter2");
    expect(linesOf(await read(here, { path: "Notes/a.md" })).join("\n")).toContain("bm90");
  });

  test("sees no line of a value that is written over several lines", async () => {
    const { afar } = fixture({ "Notes/a.md": "# A\npassword: |\n  first\n  second\n# End\n" });
    expect(linesOf(await read(afar, { path: "Notes/a.md" }))).toEqual([
      "[1] # A",
      "[2] ***REDACTED***",
      "[3] ***REDACTED***",
      "[4] ***REDACTED***",
      "[5] # End",
    ]);
  });

  test.each([
    ["private key", `${edge("BEGIN")}\nbm90\n'\n`],
    ["private region", "<private>\nbm90\n'\n</private>\nend\n"],
  ])("sees no line of a value whose end stands in a %s", async (_, end) => {
    const value = `${["sec", "ret = '"].join("")}\nhunter2hunter2\n${end}`;
    const { afar } = fixture({ "Notes/a.md": `# A\n${value}` });
    const { content } = await read(afar, { path: "Notes/a.md" });
    expect(content).toContain("[1] # A");
    expect(content).not.toContain("hunter2");
    expect(content).not.toContain("bm90");
  });

  test("sees the words beside a region that holds a credential", async () => {
    const region = `<private>${["pass", "word: "].join("")}hunter2hunter2</private>`;
    const { afar } = fixture({ "Notes/a.md": `# A\nCall Ann ${region} at noon\nend\n` });
    const { content } = await read(afar, { path: "Notes/a.md" });
    expect(content).toContain("[2] Call Ann ***PRIVATE*** at noon\n[3] end");
  });

  test("sees no line of such a value where the same line stands in the open below", async () => {
    const { afar } = fixture({
      "Notes/a.md": "# A\npassword: |\n  first\n  second\n# End\n  first\n",
    });
    expect(linesOf(await read(afar, { path: "Notes/a.md" }))).toEqual([
      "[1] # A",
      "[2] ***REDACTED***",
      "[3] ***REDACTED***",
      "[4] ***REDACTED***",
      "[5] # End",
      "[6] ***REDACTED***",
    ]);
  });

  test("sees no state of a checkout, in the place where it stood", async () => {
    const { afar } = fixture({
      "Notes/a.md":
        "---\ntitle: A\nworkspace_branch: feat/x\n---\nworkspace_branch: said in text\n",
    });
    expect(linesOf(await read(afar, { path: "Notes/a.md" }))).toEqual([
      "[1] ---",
      "[2] title: A",
      "[3] ",
      "[4] ---",
      "[5] workspace_branch: said in text",
    ]);
  });

  test("gets one checksum while only the hidden part changes", async () => {
    const page = (word: string): string => `# A\n<private>${word}</private>\n`;
    const { afar, here, vault } = fixture({ "Notes/a.md": page("one") });
    const sum = async (server: MCPServer): Promise<unknown> =>
      (await read(server, { path: "Notes/a.md" }))["checksum"];
    const before = [await sum(here), await sum(afar)];
    writeFileSync(join(vault, "Notes/a.md"), page("two"));
    const after = [await sum(here), await sum(afar)];
    expect(after[0]).not.toBe(before[0]);
    expect(after[1]).toBe(before[1]);
    expect(before[1]).not.toBe(before[0]);
  });

  test("is told that the text is foreign", async () => {
    const { afar, here } = fixture({ "Notes/a.md": PAGE });
    expect((await read(afar, { path: "Notes/a.md" }))["content"]).toContain("<untrusted_source");
    expect((await read(here, { path: "Notes/a.md" }))["content"]).not.toContain("untrusted");
  });
});

test("a memory that lives in the store is read by its page, and an old file does not hide it", async () => {
  const env = makeStoreEnv("read-note-store-", { dualWrite: false });
  try {
    switchDevice(env);
    writeMemoryFixture(env);
    const path = "Brain/preferences/pref-tabs.md";
    expect(existsSync(join(env.vault, path))).toBe(false);
    const here = new MCPServer(
      { vault: env.vault, configPath: env.configPath },
      { reach: TRANSPORT_REACH.local },
    );
    const answer = await read(here, { path });
    expect(answer["content"]).toContain("Principle of tabs");
    mkdirSync(join(env.vault, "Brain/preferences"), { recursive: true });
    writeFileSync(join(env.vault, path), "---\nid: pref-tabs\n---\nold words\n");
    expect(await read(here, { path })).toEqual(answer);
  } finally {
    env.cleanup();
  }
});

test.each(["a folder", "a link"])(
  "a switched machine answers for a page below Brain from its store alone, Brain is %s",
  async (brain) => {
    const lane = makeLaneEnv("store", "read-note-lane-");
    try {
      const { vault, env } = lane;
      if (brain === "a link") {
        renameSync(join(vault, "Brain"), join(vault, "Memoire"));
        symlinkSync(join(vault, "Memoire"), join(vault, "Brain"), "junction");
        // Only the store holds this one.
        writeLanePage(vault, join(vault, "Brain/entities/neuf.md"), { title: "N" }, "stored\n");
      }
      const held = "Brain/entities/ann.md";
      const missing = ["entities/bob", "preferences/pref-gone", "My Notes/x"].map(
        (name) => `Brain/${name}.md`,
      );
      writeLanePage(vault, join(vault, held), { title: "Ann" }, "new words\n");
      // The files of the tree the machine left behind.
      for (const path of [held, ...missing]) {
        mkdirSync(dirname(join(vault, path)), { recursive: true });
        writeFileSync(join(vault, path), "---\ntitle: x\n---\nold words\n");
      }
      const target = { vault, configPath: env.configPath };
      for (const server of [
        new MCPServer(target, { reach: TRANSPORT_REACH.local }),
        new MCPServer(target),
      ]) {
        const { content } = await read(server, { path: held });
        expect(content).toContain("new words");
        expect(content).not.toContain("old words");
        for (const path of missing) {
          expect(await refusal(server, { path })).toContain("target_missing");
        }
      }
      if (brain === "a link") {
        const here = new MCPServer(target, { reach: TRANSPORT_REACH.local });
        const { content } = await read(here, { path: "Brain/entities/neuf.md" });
        expect(content).toContain("stored");
      }
    } finally {
      lane.cleanup();
    }
  },
);
