/**
 * `brain_search_expand` takes the section a card names, and gives back no
 * more than the caller may be told. It takes the visibility and session/project scope
 * arguments `brain_search` takes, and withholds what they withhold: a card
 * handed out under a scope expands under the same scope, and the bare
 * chunk id of a page outside it is refused like an absent chunk.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { atomicWriteFileSync } from "../../src/core/fs-atomic.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../src/core/paths/index.ts";
import { indexVault } from "../../src/core/search/indexer.ts";
import { resolveSearchConfig } from "../../src/core/search/search-config.ts";
import { SEARCH_TOOLS } from "../../src/mcp/search-tools.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { searchOperations } from "../helpers/search-ports.ts";

const WORD = "zzexpandscopezz";

const GUIDE_WORD = "zzguidewordzz";
/** Two sections with one path, and a private region from the first over a heading of its own. */
const GUIDE = [
  "---\ntitle: Guide\n---",
  "# Guide",
  "## Install",
  `Run the ${GUIDE_WORD} once.`,
  "<private>",
  "The key is under the mat.",
  "## Hidden",
  "It opens the back door.",
  "</private>",
  "### Tools",
  "A hammer.",
  "## Install",
  "The second of its name.",
].join("\n\n");

let vault: string;
let configHome: string;

const searchTool = () => SEARCH_TOOLS.find((t) => t.name === "brain_search")!;
const expandTool = () => SEARCH_TOOLS.find((t) => t.name === "brain_search_expand")!;

function ctx(reach: TransportReach = TRANSPORT_REACH.local): ServerContext {
  return {
    protectToOwner: restrictToOwner,
    vault,
    configPath: join(configHome, "config.yaml"),
    repoRoot: null,
    reach,
  };
}

beforeEach(async () => {
  vault = mkdtempSync(join(tmpdir(), "o2b-expand-scope-vault-"));
  configHome = mkdtempSync(join(tmpdir(), "o2b-expand-scope-cfg-"));
  atomicWriteFileSync(join(configHome, "config.yaml"), `vault: ${vault}\n`);
  const write = (rel: string, frontmatter: string): void => {
    mkdirSync(join(vault, "notes"), { recursive: true });
    writeFileSync(join(vault, rel), `---\n${frontmatter}---\n\nnotes about ${WORD}.\n`);
  };
  write("notes/team.md", "title: Team\nvisibility: [team]\n");
  write("notes/beta.md", "title: Beta\nproject: beta\n");
  writeFileSync(join(vault, "notes/guide.md"), GUIDE);
  await indexVault(
    resolveSearchConfig({
      searchOperations,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      vault,
      configPath: join(configHome, "config.yaml"),
    }),
    {},
  );
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
  rmSync(configHome, { recursive: true, force: true });
});

async function chunkOf(path: string, args: Record<string, unknown>): Promise<number> {
  const out = (await searchTool().handler(ctx(), {
    query: WORD,
    disclosure: "cards",
    ...args,
  })) as { cards?: Array<{ path: string; chunk_id: number }> };
  const card = (out.cards ?? []).find((c) => c.path === path);
  expect(card).toBeDefined();
  return card!.chunk_id;
}

async function expand(args: Record<string, unknown>): Promise<string> {
  const out = (await expandTool().handler(ctx(), args)) as { note: { path: string } };
  return out.note.path;
}

test("a tagged page expands under the visibility scope its card came from, and only then", async () => {
  const chunk = await chunkOf("notes/team.md", { visibility: ["team"] });
  expect(await expand({ chunk_id: chunk, visibility: ["team"] })).toBe("notes/team.md");
  await expect(expand({ chunk_id: chunk })).rejects.toThrow(`chunk not found: ${chunk}`);
  await expect(expand({ chunk_id: chunk, visibility: ["ops"] })).rejects.toThrow(
    `chunk not found: ${chunk}`,
  );
});

test("another project's page is refused under a project scope", async () => {
  const chunk = await chunkOf("notes/beta.md", {});
  expect(await expand({ chunk_id: chunk })).toBe("notes/beta.md");
  expect(await expand({ chunk_id: chunk, project_scope: "beta" })).toBe("notes/beta.md");
  await expect(expand({ chunk_id: chunk, project_scope: "alpha" })).rejects.toThrow(
    `chunk not found: ${chunk}`,
  );
});

/** The guide's card for a caller at `reach`, and the texts its expand gives under a section. */
async function guide(reach: TransportReach) {
  const found = (await searchTool().handler(ctx(reach), {
    query: GUIDE_WORD,
    disclosure: "cards",
  })) as { cards: Array<{ chunk_id: number; heading_path: string; dates: object }> };
  const card = found.cards[0]!;
  const texts = async (section: string): Promise<string> => {
    const out = (await expandTool().handler(ctx(reach), {
      chunk_id: card.chunk_id,
      section,
    })) as { note: { content: string }; raw_content: Array<{ content: string }> };
    return [out.note.content, ...out.raw_content.map((c) => c.content)].join("\n");
  };
  return { card, texts };
}

test("a card names its section, and an expand with it returns the sections of that name in its chunk", async () => {
  const { card, texts } = await guide(TRANSPORT_REACH.local);
  expect(card.heading_path).toBe("Guide > Install");
  expect(card.dates).toMatchObject({ filed_source: "file_time", authored: "unknown" });
  const full = (await searchTool().handler(ctx(), { query: GUIDE_WORD })) as {
    results: Array<{ headingPath: string; dates: object }>;
  };
  const [row] = full.results;
  expect([row!.headingPath, row!.dates]).toEqual([card.heading_path, card.dates]);
  const text = await texts(card.heading_path);
  expect(text).toContain(`Run the ${GUIDE_WORD} once.`);
  expect(text).toContain("under the mat");
  expect(text).toContain("second of its name");
  expect(text).not.toContain("Hidden");
  expect(await texts("Guide > Hidden")).toContain("back door");
  await expect(texts("Guide > Removal")).rejects.toThrow("has no section: Guide > Removal");
});

test("on another machine a section holds no private text, and a private heading names none", async () => {
  const { card, texts } = await guide(TRANSPORT_REACH.remote);
  expect(card.heading_path).toBe("Guide > Install");
  const text = await texts(card.heading_path);
  expect(text).toContain(`Run the ${GUIDE_WORD} once.`);
  expect(text).not.toMatch(/mat|Hidden|back door|second of its name/);
  await expect(texts("Guide > Hidden")).rejects.toThrow("has no section: Guide > Hidden");
  // The subsection of the private heading is reached without its name.
  expect(await texts("Guide > Tools")).toContain("A hammer.");
});
