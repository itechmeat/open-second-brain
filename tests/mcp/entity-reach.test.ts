/**
 * The entity registry below local reach: an entity whose page is reserved
 * is not listed, resolves no name, makes no name ambiguous and lends no
 * name to a search. Every comparison is of complete answers.
 */

import { afterEach, expect, test } from "bun:test";

import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { searchOperations } from "../helpers/search-ports.ts";
import { openSearch } from "../../src/core/search/index.ts";
import {
  notePage,
  type Pages,
  personPage,
  PRIVATE_LINE,
  type PrivateEntryPair,
  privateEntryPair,
  remoteAnswers,
  toolAnswer,
} from "../helpers/private-entry-pair.ts";

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
let pair: PrivateEntryPair | null = null;

afterEach(() => {
  pair?.remove();
  pair = null;
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
});

const PUBLIC_PERSON: Pages = {
  "Brain/entities/people/ent-people-ada-lovelace.md": personPage(
    "ent-people-ada-lovelace",
    "Ada Lovelace",
  ),
};
/** Shares only the derived form "A. Lovelace" with the public person. */
const RESERVED_NAMESAKE: Pages = {
  "Brain/entities/people/ent-people-arthur-lovelace.md": personPage(
    "ent-people-arthur-lovelace",
    "Arthur Lovelace",
    { reserved: true },
  ),
};
/** A reserved project that also answers to the alias "Bluebird". */
const RESERVED_ALIAS: Pages = {
  "Brain/entities/projects/ent-projects-merger.md": [
    "---",
    "kind: brain-entity",
    "entity_id: ent-projects-merger",
    PRIVATE_LINE,
    "category: projects",
    "name: Merger Plan",
    "aliases: [Bluebird]",
    "status: active",
    "created_at: 2026-06-02T12:30:00Z",
    "updated_at: 2026-06-02T12:30:00Z",
    "---",
    "",
    "The body of the reserved entity.",
    "",
  ].join("\n"),
};
/** A second category holding the public person's own name. */
const RESERVED_SAME_NAME: Pages = {
  "Brain/entities/vendors/ent-vendors-ada-lovelace.md": personPage(
    "ent-vendors-ada-lovelace",
    "Ada Lovelace",
    { reserved: true },
  ).replace("category: people", "category: vendors"),
};

const LOOKUPS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ["brain_entity", { view: "list" }],
  ["brain_entity", { view: "list", category: "projects" }],
  ["brain_entity", { view: "get", query: "Merger Plan" }],
  ["brain_entity", { view: "get", query: "Bluebird" }],
  ["brain_entity", { view: "get", query: "Ada Lovelace" }],
  ["brain_entity", { view: "get", query: "A. Lovelace" }],
  ["brain_diarize", { entity: "Ada Lovelace" }],
  ["brain_diarize", { entity: "A. Lovelace" }],
  ["brain_diarize", { entity: "Bluebird" }],
];

/** The answer of a tool, or the text it refuses with. */
async function answers(
  tool: string,
  args: Record<string, unknown>,
): Promise<{ withEntry: string; withoutEntry: string }> {
  const one = (fixture: PrivateEntryPair["withEntry"]): Promise<string> =>
    toolAnswer(fixture, tool, args).catch((err: unknown) => `refused: ${String(err)}`);
  return { withEntry: await one(pair!.withEntry), withoutEntry: await one(pair!.withoutEntry) };
}

for (const [label, reserved] of [
  ["alone under its name and alias", RESERVED_ALIAS],
  ["sharing a derived form", RESERVED_NAMESAKE],
  ["sharing the whole name", RESERVED_SAME_NAME],
] as const) {
  test(`a reserved entity ${label} changes no remote lookup`, async () => {
    pair = privateEntryPair(PUBLIC_PERSON, reserved);
    for (const [tool, args] of LOOKUPS) {
      const remote = await answers(tool, args);
      expect(remote.withEntry, `${tool} ${JSON.stringify(args)}`).toBe(remote.withoutEntry);
    }
    expect(
      await toolAnswer(pair.withEntry, "brain_entity", { view: "get", query: "A. Lovelace" }),
    ).toContain("ent-people-ada-lovelace");
  });
}

test("the operator's own list and lookup still hold the reserved entity", async () => {
  pair = privateEntryPair(PUBLIC_PERSON, RESERVED_ALIAS);
  for (const args of [{ view: "list" }, { view: "get", query: "Bluebird" }]) {
    expect(await toolAnswer(pair.withEntry, "brain_entity", args, true)).toContain(
      "The body of the reserved entity.",
    );
  }
});

const NOTES: Pages = {
  "Notes/one.md": notePage("# One\n\nMerger Plan and Bluebird meet Ada Lovelace."),
  "Notes/two.md": notePage("# Two\n\nBluebird stands alone, and A. Lovelace replies."),
};
const SEARCHES: ReadonlyArray<Record<string, unknown>> = [
  { query: "Bluebird" },
  { query: '"A. Lovelace"' },
];
/** Scores decay with the clock between two calls; their order stays compared. */
const withoutScores = (text: string): string => text.replace(/\d+\.\d+/g, "<N>");

test("a reserved entity lends no name to a remote search", async () => {
  pair = privateEntryPair(
    { ...PUBLIC_PERSON, ...NOTES },
    { ...RESERVED_ALIAS, ...RESERVED_NAMESAKE },
  );
  const { indexVault, resolveSearchConfig } = await openSearch().groups("config", "index");
  for (const { vault, configPath } of [pair.withEntry, pair.withoutEntry]) {
    await indexVault(
      resolveSearchConfig({
        searchOperations,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        vault,
        configPath,
      }),
    );
  }
  for (const args of SEARCHES) {
    const remote = await remoteAnswers(pair, "brain_search", args);
    expect(remote.withoutEntry).toContain("Notes/");
    expect(withoutScores(remote.withEntry), JSON.stringify(args)).toBe(
      withoutScores(remote.withoutEntry),
    );
  }
  const own = await toolAnswer(pair.withEntry, "brain_search", SEARCHES[0]!, true);
  expect(own).toContain("ent-projects-merger");
  const form = await toolAnswer(pair.withEntry, "brain_search", SEARCHES[1]!, true);
  expect(form).toContain("ent-people-arthur-lovelace");
});
