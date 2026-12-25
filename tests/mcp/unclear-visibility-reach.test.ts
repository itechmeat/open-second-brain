/**
 * A page whose visibility cannot be told from its head is closed to a remote
 * reader as a private one is: the reader gets the answer a missing page gives,
 * and the local reader still reads it. The sweep over every tool is
 * `visibility-matrix.test.ts`; here are the forms of such a head, and what the
 * refusal says.
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { TRANSPORT_REACH, type TransportReach } from "../../src/core/paths/index.ts";
import { isPathReadableAtReach } from "../../src/core/sources/provenance/reach-read.ts";
import { formatFrontmatter, listVaultPages, parseFrontmatterText } from "../../src/core/vault.ts";
import { openSearch } from "../../src/core/search/index.ts";
import { mcpHarness, type McpHarness } from "../helpers/in-process-mcp.ts";
import { makeConfig } from "../helpers/search-fixtures.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { PLAIN_HEADS, UNCLEAR_HEADS } from "../helpers/unclear-heads.ts";

const mkTemp = tempDirs();
const { local, remote } = TRANSPORT_REACH;

/** Whether a reader at `reach` may open the page, and whether a list names it. */
function answers(text: string, reach: TransportReach): readonly [boolean, boolean] {
  const vault = mkTemp("o2b-unclear-head-");
  writeFileSync(join(vault, "page.md"), text);
  const listed = listVaultPages(vault, { reach }).some((page) => page.path.endsWith("page.md"));
  return [isPathReadableAtReach(vault, "page.md", reach, new Map()), listed];
}

describe("the page itself", () => {
  for (const [title, text] of UNCLEAR_HEADS) {
    test(`is for the local reader only: ${title}`, () => {
      expect([answers(text, local), answers(text, remote)]).toEqual([
        [true, true],
        [false, false],
      ]);
    });
  }

  for (const [title, text] of PLAIN_HEADS) {
    test(`stays readable: ${title}`, () => {
      expect(answers(text, remote)).toEqual([true, true]);
    });
  }
});

describe("the parsed fields", () => {
  const [fields] = parseFrontmatterText('---\n"visibility": private\ntitle: Held\n---\ntext\n');

  test("name nothing the page does not say", () => {
    expect([Object.keys(fields), JSON.stringify(fields)]).toEqual([["title"], '{"title":"Held"}']);
  });

  test("are written again with a plain reservation, once", () => {
    const page = "---\ntitle: Held\nvisibility: [private]\n---\n\ntext\n";
    expect(formatFrontmatter(fields, "text")).toBe(page);
    expect(formatFrontmatter({ ...fields, visibility: "private" }, "")).toBe(
      "---\ntitle: Held\nvisibility: private\n---\n",
    );
  });
});

const HELD = "notes/heldmark.md";
const CALLS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ["brain_file_context", { file_path: HELD }],
  ["brain_backlinks", { id: "heldmark" }],
  ["brain_append_note", { path: HELD, content: "more" }],
  ["brain_search", { query: "heldmark lantern" }],
  ["second_brain_query", {}],
];

/** A remote server over an indexed vault with an open page and `held`, if any. */
async function remoteOver(held: string | null, atIndex = held): Promise<McpHarness> {
  const harness = mcpHarness(mkTemp, { runtime: { reach: remote } });
  const { vault, configPath } = harness;
  mkdirSync(join(vault, "notes"));
  writeFileSync(join(vault, "notes", "open.md"), "openmark lantern\n");
  if (atIndex !== null) writeFileSync(join(vault, HELD), atIndex);
  const dbPath = join(vault, ".open-second-brain", "brain.sqlite");
  const { indexVault } = await openSearch().groups("index");
  await indexVault(makeConfig({ vault, dbPath, configPath }), { force: true });
  if (held !== null) writeFileSync(join(vault, HELD), held);
  return harness;
}

describe("what a remote reader is told", () => {
  const BODY = "\n---\nheldmark lantern, see [[open]]\n";
  const UNCLEAR = `---\n"visibility": private${BODY}`;

  for (const [name, args] of CALLS) {
    test(`${name} answers as over a private page and as over none`, async () => {
      const told: string[] = [];
      for (const held of [UNCLEAR, `---\nvisibility: private${BODY}`, null]) {
        const { call } = await remoteOver(held);
        const { isError, text } = await call(name, args);
        const said = text
          .replace(/vault:\/\/[0-9a-f]+/, "<vault>")
          .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>");
        told.push(`${isError} ${said}`);
      }
      expect(told[0]).toBe(told[1]!);
      expect(told[0]).toBe(told[2]!);
    });
  }

  test("text indexed while the page was open is not found any more", async () => {
    const { call } = await remoteOver(UNCLEAR, "heldmark lantern\n");
    const { text } = await call("brain_search", { query: "lantern" });
    expect([text.includes("openmark"), text.includes("heldmark")]).toEqual([true, false]);
  });
});
