/**
 * What the command line says about paths of the vault that cannot be read:
 * a refresh names them, a rebuild that would lose their notes is refused
 * unless `--skip-unreadable` accepts it, and the status names them.
 */
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { denyReads } from "../helpers/deny-reads.ts";
import { runCli } from "../helpers/run-cli.ts";
import { writeMd } from "../helpers/search-fixtures.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let tmp: string;
let vault: string;
let dbPath: string;
let configPath: string;
let restore: () => void;

const search = (...args: string[]) =>
  runCli(["search", ...args], { env: { OPEN_SECOND_BRAIN_CONFIG: configPath } });

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-unread-cli-"));
  vault = join(tmp, "vault");
  dbPath = join(vault, ".open-second-brain", "brain.sqlite");
  configPath = join(tmp, "config.yaml");
  // The record of a self-repair is written into a vault that has a brain.
  mkdirSync(join(vault, "Brain"), { recursive: true });
  writeFileSync(configPath, `vault: ${vault}\n`);
  for (const rel of ["Notes/a.md", "Projects/one.md", "Projects/two.md"]) {
    writeMd(vault, rel, `# ${rel}\n\nbody\n`);
  }
  restore = () => {};
  expect((await search("index")).returncode).toBe(0);
});

afterEach(() => {
  restore();
  rmSync(tmp, { recursive: true, force: true });
});

function denyProjects(): void {
  restore = denyReads([join(vault, "Projects")]);
}

function indexedPaths(): string[] {
  const db = new Database(dbPath, { readonly: true });
  try {
    return db
      .query<{ path: string }, []>("SELECT path FROM documents ORDER BY path")
      .all()
      .map((row) => row.path);
  } finally {
    db.close();
  }
}

test("a run that read every path says nothing about unread ones", async () => {
  expect((await search("index")).stdout).not.toContain("could not be read");
  expect(JSON.parse((await search("index", "--json")).stdout)).not.toHaveProperty("unread");
  expect((await search("status")).stdout).not.toMatch(/^unread:/m);
  expect(JSON.parse((await search("status", "--json")).stdout)).not.toHaveProperty("unread");
});

test("a refresh names the folder and how many of its notes it kept", async () => {
  denyProjects();
  const text = await search("index");
  expect(text.returncode).toBe(0);
  expect(text.stdout).toContain("could not be read: 1 path(s)");
  expect(text.stdout).toContain("- Projects: 2 indexed note(s) kept (EACCES");
  // It is an error of the run as well, and is not told twice.
  expect(text.stdout).not.toContain("errors:");
  const json = JSON.parse((await search("index", "--json")).stdout);
  expect(json.unread).toEqual([
    { path: "Projects", kept: 2, message: expect.stringMatching(/^EACCES/) },
  ]);
  expect(indexedPaths()).toEqual(["Notes/a.md", "Projects/one.md", "Projects/two.md"]);
});

test("the status names the folder whose notes the next run keeps, and counts none as behind", async () => {
  denyProjects();
  const text = await search("status");
  expect(text.stdout).toContain("unread:              Projects (2 indexed note(s) kept)");
  expect(text.stdout).toContain("index_behind:        0 docs");
  const json = JSON.parse((await search("status", "--json")).stdout);
  expect(json.unread).toEqual([
    { path: "Projects", kept: 2, message: expect.stringMatching(/^EACCES/) },
  ]);
  expect(json.freshen.index_behind).toBe(0);
});

test("a rebuild that would lose the notes is refused, names the folder, and changes nothing", async () => {
  denyProjects();
  const before = readFileSync(dbPath);
  const run = await search("reindex");
  expect(run.returncode).toBe(1);
  expect(run.stderr).toContain("[INDEX_SOURCE_UNREADABLE]");
  expect(run.stderr).toContain("--skip-unreadable");
  expect(run.stderr).toMatch(/could not be read: Projects \(2 indexed note\(s\)\): EACCES/);
  expect(readFileSync(dbPath).equals(before)).toBe(true);
});

test("a refusal names twenty paths and says how many more there are", async () => {
  const many = Array.from({ length: 22 }, (_, i) => `Many/${String(i).padStart(2, "0")}.md`);
  for (const rel of many) writeMd(vault, rel, `# ${rel}\n\nbody\n`);
  expect((await search("index")).returncode).toBe(0);
  restore = denyReads(many.map((rel) => join(vault, rel)));
  const run = await search("reindex");
  expect(run.returncode).toBe(1);
  expect(run.stderr.match(/^could not be read: Many\//gm)).toHaveLength(20);
  expect(run.stderr).toContain("could not be read: 2 more path(s) (--json names all)");
  const all = await search("reindex", "--json");
  expect(all.stderr.match(/^could not be read: Many\//gm)).toHaveLength(22);
});

test("--skip-unreadable publishes the index without them and says how many are left out", async () => {
  denyProjects();
  const run = await search("reindex", "--skip-unreadable");
  expect(run.returncode).toBe(0);
  expect(run.stdout).toContain("- Projects: 0 indexed note(s) kept, 2 left out");
  expect(indexedPaths()).toEqual(["Notes/a.md"]);
});

test("--skip-unreadable is refused with the script template, which does not hold it", async () => {
  const run = await search("reindex", "--cron-template", "--skip-unreadable");
  expect(run.returncode).toBe(2);
  expect(run.stdout).toBe("");
  expect(run.stderr).toContain("--skip-unreadable is not part of the template");
});

test("--skip-unreadable is reported in the JSON answer", async () => {
  denyProjects();
  const json = JSON.parse((await search("reindex", "--skip-unreadable", "--json")).stdout);
  expect(json.unread).toEqual([
    { path: "Projects", kept: 0, left_out: 2, message: expect.stringMatching(/^EACCES/) },
  ]);
});

test("a refused self-repair is recorded in the vault without the paths", async () => {
  const db = new Database(dbPath);
  db.run("UPDATE index_state SET value = '1' WHERE key = 'chunker_version'");
  db.close();
  denyProjects();
  const run = await search("reindex", "--self-heal", "run-1");
  expect(run.returncode).toBe(1);
  expect(run.stderr).toContain("could not be read: Projects");
  const metrics = join(vault, "Brain", "metrics");
  const recorded = readdirSync(metrics)
    .map((name) => readFileSync(join(metrics, name), "utf8"))
    .join("");
  expect(recorded).toContain("run-1");
  expect(recorded).toContain("INDEX_SOURCE_UNREADABLE");
  expect(recorded).not.toContain("Projects");
  expect(indexedPaths()).toHaveLength(3);
});
