/**
 * A tension page quotes a sentence of each of its two notes. It is stamped
 * with their visibility when it is written, so below local reach every route
 * that returns pages asks about the two notes again: one reserved, deleted or
 * moved since takes the page with it, one that declares an `id:` may move.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openSearch } from "../../src/core/search/index.ts";
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { listVaultPages } from "../../src/core/vault.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import {
  PRIVATE_LINE,
  type PrivateEntryPair,
  privateEntryPair,
  toolAnswer,
} from "../helpers/private-entry-pair.ts";
import type { ReachLogFixture } from "../helpers/reach-log-fixture.ts";
import { searchOperations } from "../helpers/search-ports.ts";

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
const PAGE = "Brain/tensions/tension-";
let pair: PrivateEntryPair;
let f: ReachLogFixture;
const inVault = (rel: string): string => join(f.vault, rel);

const note = (front: ReadonlyArray<string>, body: string): string =>
  ["---", ...front, "---", body, ""].join("\n");
const ONE = "Always indent zzquoted files with tabs.";
const TWO = "Never indent zzquoted files with tabs.";

/** Two public notes, the tension between them, and the index over all three. */
async function detected(ids: boolean): Promise<void> {
  pair = privateEntryPair(
    {
      "Notes/one.md": note(ids ? ["id: note-a"] : ["title: One"], ONE),
      "Notes/two.md": note(ids ? ["id: note-b"] : ["title: Two"], TWO),
    },
    {},
  );
  f = pair.withEntry;
  const config = inVault("Brain/_brain.yaml");
  writeFileSync(config, `${readFileSync(config, "utf8")}\nnotes:\n  read_paths:\n    - Notes\n`);
  await toolAnswer(f, "brain_tension", { action: "detect" }, true);
  const { indexVault, resolveSearchConfig } = await openSearch().groups("config", "index");
  await indexVault(
    resolveSearchConfig({
      searchOperations,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      vault: f.vault,
      configPath: f.configPath,
    }),
    {},
  );
}

afterEach(() => {
  pair.remove();
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
});

const reserve = (front: string): void =>
  writeFileSync(inVault("Notes/one.md"), note([front, PRIVATE_LINE], ONE));

/** Whether each route shows the tension page. */
async function routes(chunk: number, local = false): Promise<Record<string, boolean>> {
  const shows = async (tool: string, args: Record<string, unknown>): Promise<boolean> =>
    (await toolAnswer(f, tool, args, local)).includes(PAGE);
  const expanded = shows("brain_search_expand", { chunk_id: chunk }).catch(() => false);
  return {
    // Asked twice: the second answer comes from the stored results.
    search: await shows("brain_search", { query: "zzquoted" }),
    stored: await shows("brain_search", { query: "zzquoted" }),
    expand: await expanded,
    pages: await shows("second_brain_query", { limit: 500 }),
    tensions: (await toolAnswer(f, "brain_tension", { action: "list" }, local)).includes('"slug"'),
  };
}
const all = (shown: boolean) => ({
  search: shown,
  stored: shown,
  expand: shown,
  pages: shown,
  tensions: shown,
});

async function chunkOfPage(): Promise<number> {
  const cards = { query: "zzquoted", disclosure: "cards" };
  const answer = JSON.parse(await toolAnswer(f, "brain_search", cards, true));
  return answer.cards.find((card: { path: string }) => card.path.startsWith(PAGE)).chunk_id;
}

describe.each([
  ["by their paths", false],
  ["by the ids they declare", true],
])("a tension that names its notes %s", (_how, ids) => {
  beforeEach(() => detected(ids));

  test.each([
    ["is reserved", () => reserve(ids ? "id: note-a" : "title: One"), false],
    ["is deleted", () => rmSync(inVault("Notes/one.md")), false],
    ["is moved", () => renameSync(inVault("Notes/one.md"), inVault("Notes/three.md")), ids],
    [
      "has a reserved namesake",
      () => writeFileSync(inVault("Notes/other.md"), note(["id: note-a", PRIVATE_LINE], "Text.")),
      !ids,
    ],
  ])("follows them on every route when one %s", async (_what, change, stays) => {
    const chunk = await chunkOfPage();
    expect(await routes(chunk)).toEqual(all(true));
    change();
    expect(await routes(chunk)).toEqual(all(stays));
    expect(await routes(chunk, true)).toEqual(all(true));
  });
});

test("a note of the type tension that quotes nothing stays, and two that quote each other end", async () => {
  await detected(false);
  writeFileSync(inVault("Notes/muscle.md"), note(["type: tension"], "Text."));
  const quoting = (other: string): string =>
    note(["type: tension", "subject_a: Notes/two.md", `subject_b: Notes/${other}.md`], "Text.");
  writeFileSync(inVault("Notes/left.md"), quoting("right"));
  writeFileSync(inVault("Notes/right.md"), quoting("left"));
  const listed = listVaultPages(f.vault, { reach: TRANSPORT_REACH.remote }).map(
    (page) => page.path,
  );
  expect(listed).toContain(inVault("Notes/muscle.md"));
  expect(listed).not.toContain(inVault("Notes/left.md"));
});
