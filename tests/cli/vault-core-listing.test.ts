/**
 * The page lists that read the vault themselves (`src/core/vault.ts`) leave
 * out the folders of the fixed core as the search index does: what
 * `second_brain_query` answers, what `o2b index` writes, and every list a
 * caller asks for with folders of its own to skip.
 *
 * What a judge of privacy walks keeps them: a text that names a private note
 * of a key folder names a private note.
 */
import { beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { isPathReadableAtReach } from "../../src/core/sources/provenance/reach-read.ts";
import { pinnedTextIsPrivate } from "../../src/core/store/reference-privacy.ts";
import {
  listVaultBasenames,
  listVaultNotePaths,
  listVaultPages,
  vaultNoteNames,
} from "../../src/core/vault.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { mcpHarness, type McpHarness } from "../helpers/in-process-mcp.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();

let harness: McpHarness;
let vault: string;

function write(rel: string, text: string): void {
  const path = join(vault, ...rel.split("/"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** A vault with one ordinary note and notes beside keys, one of them through a link. */
function start(reach: keyof typeof TRANSPORT_REACH): void {
  harness = mcpHarness(mkTemp, { runtime: { reach: TRANSPORT_REACH[reach] } });
  vault = harness.vault;
  write("Notes/plain.md", "---\ntitle: Plain page\n---\nBody.\n");
  write(".ssh/keynote.md", "---\ntitle: Key page\naliases: [hostlist]\n---\nBody.\n");
  write("deep/.GNUPG/more.md", "---\ntitle: Key page two\n---\nBody.\n");
  write("deep/.hg/last.md", "---\ntitle: Key page three\n---\nBody.\n");
  symlinkSync(join(vault, ".ssh"), join(vault, "keys"), "junction");
}

beforeEach(() => start("local"));

describe("a page list of the vault", () => {
  for (const reach of ["local", "remote"] as const) {
    test(`second_brain_query at ${reach} reach names no page of the core`, async () => {
      start(reach);
      const all = await harness.call("second_brain_query", {});
      expect(all.isError).toBe(false);
      expect(all.text).toContain("Plain page");
      expect(all.text).not.toMatch(/Key page|hostlist|keynote/);
      const asked = await harness.call("second_brain_query", { pattern: "Key page" });
      expect(asked.text).not.toMatch(/keynote|hostlist/);
    });
  }

  test("o2b index writes no page of the core", async () => {
    const run = await runCli(["index", "--vault", vault]);
    expect(run.returncode).toBe(0);
    const written = readFileSync(join(vault, "Brain", "_INDEX.md"), "utf8");
    expect(written).toContain("Plain page");
    expect(written).not.toMatch(/Key page|keynote/);
  });

  test("a caller with folders of its own to skip does not bring the core back", () => {
    const pages = listVaultPages(vault, { reach: TRANSPORT_REACH.local, skipDirs: ["Brain"] });
    expect(pages.map((page) => page.title)).toEqual(["Plain page"]);
    expect(listVaultNotePaths(vault, { skipDirs: ["Brain"] })).toEqual(["Notes/plain.md"]);
    expect([...listVaultBasenames(vault)]).toEqual(["plain"]);
  });
});

describe("a judge of privacy", () => {
  test("still knows a private note of the core by its name and its alias", () => {
    write(
      ".ssh/keynote.md",
      "---\ntitle: Key page\naliases: [hostlist]\nvisibility: private\n---\n",
    );
    expect(vaultNoteNames(vault).named("keynote")).toEqual([".ssh/keynote.md"]);
    for (const name of ["keynote", "hostlist"]) {
      expect(pinnedTextIsPrivate(vault, `see [[${name}]]`, harness.configPath)).toBe(true);
    }
    expect(pinnedTextIsPrivate(vault, "see [[plain]]", harness.configPath)).toBe(false);
  });

  test("still withholds a page that restates a private note of the core from a remote reader", async () => {
    start("remote");
    write(
      "Notes/summary.md",
      "---\nkind: brain-source\ntitle: Told\nsource_path: .ssh/keynote.md\n---\n",
    );
    const told = async () => (await harness.call("second_brain_query", {})).text.includes("Told");
    expect(await told()).toBe(true);
    write(".ssh/keynote.md", "---\ntitle: Key page\nvisibility: private\n---\n");
    expect(await told()).toBe(false);
  });

  test("still withholds a tension whose subject a private note of the core declares as its id", () => {
    write("Notes/a.md", "---\nid: note-a\n---\nBody.\n");
    write("Notes/b.md", "---\nid: note-b\n---\nBody.\n");
    write(
      "Notes/tension.md",
      "---\ntype: tension\nid: told\nsubject_a: note-a\nsubject_b: note-b\n---\nBody.\n",
    );
    const readable = () =>
      isPathReadableAtReach(vault, "Notes/tension.md", TRANSPORT_REACH.remote, new Map());
    expect(readable()).toBe(true);
    write(".ssh/keynote.md", "---\nid: note-b\nvisibility: private\n---\nBody.\n");
    expect(readable()).toBe(false);
  });
});
