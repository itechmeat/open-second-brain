/**
 * A page the product writes about something private either says so itself or
 * leaves the private thing out. One test for each writer that names or repeats
 * another page: what the open page shows, and that nothing is lost where the
 * owner looks for it.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { DEFAULT_BRAIN_CONFIG_YAML } from "../../../src/core/brain/config-template.ts";
import { brainDirs } from "../../../src/core/brain/paths.ts";
import { writeHandoffNote } from "../../../src/core/delivery/handoff.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import { isPathReadableAtReach } from "../../../src/core/sources/provenance/reach-read.ts";
import { parseFrontmatter, readPageToReplace } from "../../../src/core/vault.ts";
import { dream } from "../../helpers/dream.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { makeTestVault, type TestVault } from "../../helpers/test-vault.ts";

const { mergePreferences, moveToRetired, writePreference } = await openRules().groups(
  "preferences",
  "dreamPass",
  "upkeepWork",
);

/** The word only private things carry. */
const MARK = "lawsuitmark";
/** The heads that reserve a page: as the reader takes them, and in forms it cannot read. */
const HEADS = ["visibility: private", "access: confidential", '"visibility": private'];

let made: TestVault;
let vault: string;

beforeEach(() => {
  made = makeTestVault("o2b-open-page-");
  vault = made.vault;
  const dirs = brainDirs(vault);
  for (const dir of [dirs.inbox, dirs.processed, dirs.preferences, dirs.retired, dirs.log]) {
    mkdirSync(dir, { recursive: true });
  }
  mkdirSync(join(vault, "Daily"));
  writeFileSync(join(dirs.brain, "_brain.yaml"), DEFAULT_BRAIN_CONFIG_YAML);
});

afterEach(() => made.cleanup());

const read = (rel: string): string => readFileSync(join(vault, rel), "utf8");
const write = (rel: string, text: string): void => writeFileSync(join(vault, rel), text);
const remote = (rel: string): boolean => isPathReadableAtReach(vault, rel, "remote", new Map());
const cli = (...args: string[]) =>
  runCli(args, { cwd: vault, env: { OPEN_SECOND_BRAIN_CONFIG: made.configPath } });

/** Every file of the log, as one text. */
const logText = (): string =>
  readdirSync(join(vault, "Brain/log"), { recursive: true, encoding: "utf8" })
    .filter((name) => /\.(md|jsonl)$/.test(name))
    .map((name) => read(`Brain/log/${name}`))
    .join("\n");

function rule(slug: string, principle: string, extra: object = {}): void {
  writePreference(
    vault,
    {
      slug,
      topic: "commits",
      principle,
      created_at: "2026-12-01T00:00:00Z",
      unconfirmed_until: "2026-12-08T00:00:00Z",
      status: "confirmed",
      confirmed_at: "2026-12-02T00:00:00Z",
      evidenced_by: [],
      ...extra,
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), configPath: made.configPath },
  );
}

function merge(keep: string, drop: string) {
  return mergePreferences(vault, `pref-${keep}`, `pref-${drop}`, {
    policy: testRulePolicy,
    configPath: made.configPath,
    now: new Date("2026-12-20T10:00:00Z"),
    platformDirsEnv: processDirsEnv(),
  });
}

describe("the merge of two rules", () => {
  test("an open rule merged into a private one stays readable and does not name it", () => {
    rule("held", `Call the lawyer about the ${MARK}.`, { visibility: ["private"] });
    rule("open", "Call the lawyer first.");
    merge("held", "open");

    const page = read("Brain/retired/ret-open.md");
    expect(remote("Brain/retired/ret-open.md")).toBe(true);
    expect(page).toContain("Call the lawyer first.");
    expect(page).toContain("retired_reason: merged-into");
    expect(page).not.toContain(MARK);
    expect(page).not.toContain("held");
    // The owner finds the successor through the log entry the page links to.
    const [meta] = parseFrontmatter(join(vault, "Brain/retired/ret-open.md"));
    expect(String(meta["retired_by"])).toContain("log");
    expect(logText()).toContain("pref-held");
  });

  for (const head of HEADS) {
    test(`a rule with ${head} that is merged away stays private`, () => {
      rule("held", `Call the lawyer about the ${MARK}.`);
      rule("open", "Call the lawyer first.");
      const page = "Brain/preferences/pref-held.md";
      write(page, read(page).replace("---\n", `---\n${head}\n`));
      merge("open", "held");
      expect(read("Brain/retired/ret-held.md")).toContain(MARK);
      expect(remote("Brain/retired/ret-held.md")).toBe(false);
    });
  }

  test("a rule merged into one of the same visibility names it", () => {
    for (const visibility of [undefined, ["private"]]) {
      const slug = visibility === undefined ? "a" : "b";
      const extra = visibility === undefined ? {} : { visibility };
      rule(`keep-${slug}`, `Call the ${slug} lawyer about it.`, extra);
      rule(`drop-${slug}`, `Call the ${slug} lawyer first.`, extra);
      merge(`keep-${slug}`, `drop-${slug}`);
      expect(read(`Brain/retired/ret-drop-${slug}.md`)).toContain(`pref-keep-${slug}|Call the`);
    }
  });

  test("a successor that has no page is named: nothing says that it is private", () => {
    rule("open", "Call the lawyer first.");
    moveToRetired(vault, join(vault, "Brain/preferences/pref-open.md"), "user-rejected", {
      now: new Date("2026-12-20T10:00:00Z"),
      retired_by: "[[Brain/log/2026-12-20]]",
      superseded_by: "[[pref-gone]]",
    });
    expect(read("Brain/retired/ret-open.md")).toContain("pref-gone");
  });

  test("an open rule takes over no private signal of the rule merged into it", () => {
    const signal = (id: string, head: string): void =>
      write(
        `Brain/inbox/${id}.md`,
        `---\nkind: brain-signal\nid: ${id}\n${head}topic: commits\n---\n`,
      );
    signal(`sig-2026-12-01-${MARK}`, "visibility: private\n");
    signal("sig-2026-12-01-plain", "");
    rule("open", "Call the lawyer first.");
    rule("held", "Call the lawyer about it.", {
      visibility: ["private"],
      evidenced_by: [`[[sig-2026-12-01-${MARK}]]`, "[[sig-2026-12-01-plain]]"],
    });
    merge("open", "held");
    expect(read("Brain/preferences/pref-open.md")).toContain("sig-2026-12-01-plain");
    expect(read("Brain/preferences/pref-open.md")).not.toContain(MARK);
    expect(read("Brain/preferences/pref-open.md")).not.toContain("held");
    expect(read("Brain/retired/ret-held.md")).toContain(MARK);
  });
});

describe("the evidence on the page of a rule", () => {
  const evidence = (artifact: string, note: string) =>
    cli(
      ...["brain", "apply-evidence", "--pref", "pref-open", "--artifact", artifact],
      ...["--result", "applied", "--note", note],
    );
  const page = (): string => read("Brain/preferences/pref-open.md");

  for (const head of HEADS) {
    test(`an open rule shows no line of a note with ${head}`, async () => {
      rule("open", "Call the lawyer first.");
      write(`Daily/${MARK}.md`, `---\n${head}\n---\nbody\n`);
      write("Daily/plain.md", "body\n");
      await evidence(`[[Daily/${MARK}]]`, "about the lawsuit");
      await evidence("[[Daily/plain]]", `as in [[Daily/${MARK}]]`);
      await evidence("[[Daily/plain]]", "plain use");
      dream(vault, { configPath: made.configPath });
      expect(page()).toContain("plain use");
      expect(page()).not.toContain(MARK);
      expect(page()).not.toContain("about the lawsuit");
      // The counters and the log keep all three.
      expect(page()).toContain("_applied_count: 3");
      expect(logText()).toContain("about the lawsuit");
    });
  }

  test("the page of an open rule that is retired shows no such line either", async () => {
    rule("open", "Call the lawyer first.");
    rule("next", "Call the lawyer about it.");
    write(`Daily/${MARK}.md`, "---\nvisibility: private\n---\nbody\n");
    await evidence(`[[Daily/${MARK}]]`, "about the lawsuit");
    await evidence("[[Daily/plain]]", "plain use");
    merge("next", "open");
    const page = read("Brain/retired/ret-open.md");
    expect(page).toContain("plain use");
    expect(page).not.toContain(MARK);
  });

  test("a private rule shows every line", async () => {
    rule("open", "Call the lawyer first.", { visibility: ["private"] });
    write(`Daily/${MARK}.md`, "---\nvisibility: private\n---\nbody\n");
    await evidence(`[[Daily/${MARK}]]`, "about the lawsuit");
    dream(vault, { configPath: made.configPath });
    expect(page()).toContain(MARK);
  });

  test("a page written while the note was open loses the line at the next pass, once", async () => {
    rule("open", "Call the lawyer first.");
    write(`Daily/${MARK}.md`, "body\n");
    await evidence(`[[Daily/${MARK}]]`, "about it");
    dream(vault, { configPath: made.configPath });
    expect(page()).toContain(MARK);
    write(`Daily/${MARK}.md`, "---\nvisibility: private\n---\nbody\n");
    dream(vault, { configPath: made.configPath });
    const after = page();
    expect(after).not.toContain(MARK);
    dream(vault, { configPath: made.configPath });
    expect(page()).toBe(after);
  });
});

describe("a visibility the reader cannot read", () => {
  for (const [head, visibility] of [
    ['"visibility": private', ["private"]],
    ['visibility: [team]\n"access": [private, team]', ["team", "private"]],
    ["visibility: [team]", ["team"]],
    ["title: Plain", undefined],
  ] as const) {
    test(`a writer that replaces the page gets it: ${head.replaceAll("\n", ", ")}`, () => {
      write("Daily/n.md", `---\n${head}\n---\nbody\n`);
      const [fields, body] = readPageToReplace(join(vault, "Daily/n.md"));
      expect(fields["visibility"]).toEqual(visibility as unknown as string[]);
      expect(body).toBe("body");
    });
  }
});

/** The Markdown pages below `folder` that hold `word` in their text or name. */
function pagesWith(word: string, folder: string): string[] {
  return readdirSync(join(vault, folder), { recursive: true, encoding: "utf8" })
    .map((name) => `${folder}/${name.replaceAll("\\", "/")}`)
    .filter((rel) => rel.endsWith(".md") && (rel.includes(word) || read(rel).includes(word)));
}

test("a stub is private when a note it cites is", async () => {
  write(`Daily/${MARK}.md`, "---\nvisibility: private\n---\n[[Held Target]] [[Open Target]]\n");
  write("Daily/plain.md", "[[Open Target]]\n");
  const stub = (target: string, source: string) =>
    cli("brain", "scaffold-stub", "write", target, "--source", source, "--apply");
  await stub("Held Target", `Daily/${MARK}.md`);
  await stub("Open Target", "Daily/plain.md");
  expect(read("Held Target.md")).toContain(MARK);
  expect([remote("Held Target.md"), remote("Open Target.md")]).toEqual([false, true]);
});

test("a handoff is private when the session changed a private page", () => {
  write(`Daily/${MARK}.md`, "---\nvisibility: private\n---\nbody\n");
  write("Daily/plain.md", "body\n");
  const handoff = (sessionId: string, ...files: string[]): string => {
    const toolCalls = files.map((file_path) => ({ name: "Write", input: { file_path } }));
    const turns = [{ role: "assistant", text: "Done.", toolCalls }] as never;
    writeHandoffNote(vault, { turns, sessionId, agent: "tester" });
    return pagesWith(sessionId, "Brain/handoffs")[0]!;
  };
  const held = handoff("held-session", join(vault, "Daily", `${MARK}.md`));
  const open = handoff(
    "open-session",
    join(vault, "Daily", "plain.md"),
    join(vault, "..", "code.ts"),
  );
  expect(read(held)).toContain(MARK);
  expect([remote(held), remote(open)]).toEqual([false, true]);
});
