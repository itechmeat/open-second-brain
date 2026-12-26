/**
 * `o2b brain links normalize` (Workspace Insight Suite, t_5f31b5f1):
 * CLI surface over the wikilink format kernel.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cmdBrainLinks } from "../../src/cli/brain/verbs/links.ts";
import { runCli } from "../helpers/run-cli.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { holdNote, withStepBeforeLock } from "../helpers/held-note.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let tmp: string;
let vault: string;
let config: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-links-cli-"));
  vault = join(tmp, "vault");
  mkdirSync(join(vault, "Brain", "notes", "deep"), { recursive: true });
  writeFileSync(join(vault, "Brain", "notes", "alpha.md"), "# Alpha\n");
  writeFileSync(join(vault, "Brain", "notes", "deep", "beta.md"), "# Beta deep\n");
  writeFileSync(join(vault, "Brain", "beta.md"), "# Beta top\n");
  writeFileSync(
    join(vault, "Brain", "notes", "index.md"),
    "Links: [[alpha]], [[beta]], [[Brain/notes/deep/beta]].\n",
  );
  config = join(tmp, "config.yaml");
  writeFileSync(config, `vault: "${vault}"\n`);
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

const env = () => ({ OPEN_SECOND_BRAIN_CONFIG: config });

test("dry-run reports rewrites and ambiguities without touching files", async () => {
  const before = readFileSync(join(vault, "Brain", "notes", "index.md"), "utf8");
  const r = await runCli(["brain", "links", "normalize", "--mode", "full", "--json"], {
    env: env(),
  });
  expect(r.returncode).toBe(0);
  const parsed = JSON.parse(r.stdout) as {
    applied: boolean;
    total_changed: number;
    files: Array<{ path: string; ambiguous: string[] }>;
  };
  expect(parsed.applied).toBe(false);
  expect(parsed.total_changed).toBe(1); // [[alpha]] -> full; [[beta]] ambiguous; deep/beta already full
  expect(parsed.files[0]!.ambiguous).toEqual(["beta"]);
  expect(readFileSync(join(vault, "Brain", "notes", "index.md"), "utf8")).toBe(before);
});

test("--write applies the full-path rewrite", async () => {
  const r = await runCli(["brain", "links", "normalize", "--mode", "full", "--write"], {
    env: env(),
  });
  expect(r.returncode).toBe(0);
  const after = readFileSync(join(vault, "Brain", "notes", "index.md"), "utf8");
  expect(after).toContain("[[Brain/notes/alpha]]");
  expect(after).toContain("[[beta]]"); // ambiguous, untouched
});

test("a locked page still reports the links only its owner can settle", async () => {
  const index = join(vault, "Brain", "notes", "index.md");
  rmSync(index);
  const locked = "---\nlocked: true\n---\nLinks: [[alpha]], [[beta]].\n";
  writeFileSync(join(vault, "Open.md"), locked);
  const args = ["brain", "links", "normalize", "", "--mode", "full", "--write"];
  const json = JSON.parse((await runCli([...args, "--json"], { env: env() })).stdout) as {
    total_changed: number;
    files: unknown;
  };
  expect(json.total_changed).toBe(0);
  expect(json.files).toEqual([{ path: "Open.md", changed: 0, ambiguous: ["beta"] }]);
  writeFileSync(join(vault, "Open.md"), locked.replace(", [[beta]]", ""));
  const { stdout } = await runCli(args, { env: env() });
  expect(stdout).toContain("PAGE_LOCKED");
  expect(stdout).toContain("no other links to rewrite");
  expect(readFileSync(join(vault, "Open.md"), "utf8")).toContain("[[alpha]]");
});

test("--write names a note another writer holds, leaves it and exits 1", async () => {
  const index = join(vault, "Brain", "notes", "index.md");
  const before = readFileSync(index, "utf8");
  const release = holdNote(index);
  try {
    const args = ["brain", "links", "normalize", "--mode", "full", "--write"];
    const waits = { ...env(), OPEN_SECOND_BRAIN_LOCK_WAIT_MS: "40" };
    const r = await runCli([...args, "--json"], { env: waits });
    expect(r.returncode).toBe(1);
    const parsed = JSON.parse(r.stdout) as {
      ok: boolean;
      total_changed: number;
      left_as_is: Array<{ path: string; reason: string }>;
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.total_changed).toBe(0);
    expect(parsed.left_as_is.map((note) => note.path)).toEqual(["Brain/notes/index.md"]);
    expect(parsed.left_as_is[0]!.reason).toContain("another writer");
    const text = await runCli(args, { env: waits });
    expect(text.returncode).toBe(1);
    expect(text.stdout).toContain("Brain/notes/index.md: left as it is");
    expect(readFileSync(index, "utf8")).toBe(before);
  } finally {
    release();
  }
});

describe("--write on a note that changed after it was read", () => {
  const index = (): string => join(vault, "Brain", "notes", "index.md");

  /** The answer of the command, with `step` run right before it takes the lock of the note. */
  async function normalizedAfter(step: () => void): Promise<{
    ok: boolean;
    total_changed: number;
    files: Array<{ path: string; changed: number; ambiguous: string[] }>;
  }> {
    let out = "";
    const before = process.env["OPEN_SECOND_BRAIN_CONFIG"];
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = config;
    const spy = spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out += String(chunk);
      return true;
    });
    try {
      await withStepBeforeLock(index(), step, () =>
        cmdBrainLinks(["normalize", "--mode", "full", "--write", "--json"]),
      );
    } finally {
      spy.mockRestore();
      if (before === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
      else process.env["OPEN_SECOND_BRAIN_CONFIG"] = before;
    }
    return JSON.parse(out);
  }

  test("reports the links of the text it wrote", async () => {
    const answer = await normalizedAfter(() => writeFileSync(index(), "Only [[beta]] now.\n"));
    expect(answer).toMatchObject({ ok: true, total_changed: 0 });
    expect(answer.files).toEqual([
      { path: "Brain/notes/index.md", changed: 0, ambiguous: ["beta"] },
    ]);
    expect(readFileSync(index(), "utf8")).toBe("Only [[beta]] now.\n");
  });

  test("goes on when the note is gone", async () => {
    const answer = await normalizedAfter(() => rmSync(index()));
    expect(answer).toMatchObject({ ok: true, total_changed: 0, files: [] });
  });

  test("goes on when a later note is gone before its turn", async () => {
    const later = join(vault, "Brain", "notes", "zeta.md");
    writeFileSync(later, "See [[alpha]].\n");
    const answer = await normalizedAfter(() => rmSync(later));
    expect(answer).toMatchObject({ ok: true, total_changed: 1 });
  });

  test("keeps the folder of a private note off a page that was opened meanwhile", async () => {
    const mark = "---\nvisibility: private\n---\n";
    writeFileSync(join(vault, "Brain", "notes", "alpha.md"), `${mark}# Alpha\n`);
    writeFileSync(index(), `${mark}See [[alpha]].\n`);
    const answer = await normalizedAfter(() => writeFileSync(index(), "See [[alpha]] now.\n"));
    expect(answer.total_changed).toBe(0);
    expect(readFileSync(index(), "utf8")).toBe("See [[alpha]] now.\n");
  });
});

test("config key supplies the default mode; unknown --mode fails", async () => {
  writeFileSync(config, `vault: "${vault}"\nwiki_link_format: "short"\n`);
  const r = await runCli(["brain", "links", "normalize", "--write", "--json"], { env: env() });
  expect(r.returncode).toBe(0);
  const after = readFileSync(join(vault, "Brain", "notes", "index.md"), "utf8");
  expect(after).toContain("[[deep/beta]]");

  const bad = await runCli(["brain", "links", "normalize", "--mode", "fancy"], { env: env() });
  expect(bad.returncode).not.toBe(0);
});

test("preserve mode (default) changes nothing", async () => {
  const r = await runCli(["brain", "links", "normalize", "--write", "--json"], { env: env() });
  expect(r.returncode).toBe(0);
  const parsed = JSON.parse(r.stdout) as { mode: string; total_changed: number };
  expect(parsed.mode).toBe("preserve");
  expect(parsed.total_changed).toBe(0);
});

test("a frozen vault refuses --write and leaves every note untouched; a dry run still reports", async () => {
  const indexPath = join(vault, "Brain", "notes", "index.md");
  const before = readFileSync(indexPath, "utf8");
  const frozen = await runCli(["brain", "freeze", "--reason", "migrating"], { env: env() });
  expect(frozen.returncode).toBe(0);

  const write = await runCli(["brain", "links", "normalize", "--mode", "full", "--write"], {
    env: env(),
  });
  expect(write.returncode).not.toBe(0);
  expect(write.stderr).toContain("frozen");
  expect(readFileSync(indexPath, "utf8")).toBe(before);

  const dry = await runCli(["brain", "links", "normalize", "--mode", "full", "--json"], {
    env: env(),
  });
  expect(dry.returncode).toBe(0);
  expect((JSON.parse(dry.stdout) as { total_changed: number }).total_changed).toBe(1);

  expect((await runCli(["brain", "unfreeze"], { env: env() })).returncode).toBe(0);
});

test("the folder of a private note is written onto a private page only", async () => {
  mkdirSync(join(vault, "Clinic folder"), { recursive: true });
  const secret = join(vault, "Clinic folder", "visit.md");
  const open = join(vault, "Brain", "notes", "index.md");
  const hidden = join(vault, "Brain", "notes", "diary.md");
  for (const mark of ["visibility: private", '"visibility": private']) {
    writeFileSync(secret, `---\n${mark}\n---\n# Visit\n`);
    writeFileSync(open, "Links: [[alpha]], [[visit]].\n");
    writeFileSync(hidden, "---\nvisibility: private\n---\n[[visit]]\n");
    const r = await runCli(["brain", "links", "normalize", "--mode", "full", "--write"], {
      env: env(),
    });
    expect(r.returncode).toBe(0);
    expect(readFileSync(open, "utf8")).toBe("Links: [[Brain/notes/alpha]], [[visit]].\n");
    expect(readFileSync(hidden, "utf8")).toContain("[[Clinic folder/visit]]");
  }
});
