/**
 * No tool writes what is private onto a page that may be read from elsewhere.
 *
 * The tools come from the server's own registry, so one that is added without a
 * recipe fails here. Each is run as the owner's agent runs it, one after the
 * other over one brain, and after every call the pages are read again: with the
 * pages as files, and with the pages in the store alone.
 */

import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { readLaneText } from "../../src/core/store/lane-pages.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { buildToolTable } from "../../src/mcp/tools.ts";
import type { StoreEnv } from "../core/store/fixtures/store-env.ts";
import { pinHome } from "../helpers/temp-dir.ts";
import { PROBE_ENTRIES, SCOPED_SURFACES } from "../helpers/tool-probe-catalogue.ts";
import {
  citationsOf,
  CLOSED_WORDS,
  findingsOf,
  LAYOUTS,
  newlyShown,
  privateWordsShown,
  putPage,
  seedWritersBrain,
} from "./private-words-fixture.ts";

pinHome("o2b-writers-home-");
setDefaultTimeout(300_000);

type Args = Record<string, unknown>;

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

/** A word for each of {@link citationsOf}, since a name of a person holds no digit alone. */
const CITED_AS = [
  "Path",
  "Linked",
  "Bare",
  "Named",
  "File",
  "Labelled",
  "Headed",
  "Aliased",
  "Coloned",
];

/** Calls that meet a closed page on their own; each must succeed. */
const MEETS_CLOSED: ReadonlyArray<readonly [name: string, args: Args]> = [
  ...CLOSED_WORDS.flatMap((word): Array<readonly [string, Args]> => [
    [
      "brain_intake_entities",
      {
        entities: [
          { category: "person", name: `Open One of ${word.length}` },
          { category: "person", name: `${word} person`, aliases: [`${word}-new`] },
        ],
        relations: [
          { from: `Open One of ${word.length}`, relation: "related", to: `${word} person` },
        ],
        source: "notes/shared.md",
      },
    ],
    ...citationsOf(word).flatMap((source, at): Array<readonly [string, Args]> => [
      [
        "brain_intake_entities",
        {
          entities: [{ category: "person", name: `From ${CITED_AS[at]} ${word.length}` }],
          source,
        },
      ],
      [
        "brain_research_report",
        {
          title: `Report ${at} ${word}`,
          sources: [source],
          findings: [{ statement: `finding ${at}`, sources: [source] }],
        },
      ],
      [
        "brain_distill_source",
        { source_path: source, claims: [{ text: `claim ${at} of ${word}` }] },
      ],
      [
        "brain_ingest_source",
        {
          source_path: source,
          summary: `about ${word} ${at}`,
          entities: [{ category: "project", name: `Told ${CITED_AS[at]} ${word.length}` }],
        },
      ],
    ]),
    [
      "brain_ingest_source",
      {
        source_path: `notes/${word}.md`,
        summary: `about ${word}`,
        entities: [{ category: "project", name: `From A Source ${word.length}` }],
      },
    ],
    ["brain_obligation", { operation: "done", slug: `${word}-duty` }],
    [
      "brain_apply_evidence",
      { pref_id: `pref-${word}`, artifact: "[[shared]]", result: "applied" },
    ],
  ]),
  ["brain_dream", {}],
  ["brain_maintenance", { operation: "run", force: true, relink_apply: true }],
];

const TOOLS = buildToolTable("full").map((tool) => tool.name);

test("every tool of the server has a call here", () => {
  const driven = new Set([...PROBE_ENTRIES, ...SCOPED_SURFACES].map((entry) => entry.name));
  expect(TOOLS.filter((name) => !driven.has(name))).toEqual([]);
});

test.each([...LAYOUTS])("no tool shows a private word, pages kept as %s", async (layout) => {
  env = await seedWritersBrain(layout);
  const { vault, configPath } = env;
  const note = newlyShown(env);
  const server = new MCPServer({ vault, configPath }, { reach: TRANSPORT_REACH.local });
  const call = async (name: string, args: Args): Promise<string> => {
    const answer = await server.handleRequest({
      jsonrpc: JSONRPC_VERSION,
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    });
    note(`${name} ${JSON.stringify(args).slice(0, 160)}`);
    return JSON.stringify(answer);
  };
  const refused: string[] = [];
  for (const [name, args] of MEETS_CLOSED) {
    // oxlint-disable-next-line no-await-in-loop -- the calls build on one brain
    const answer = await call(name, args);
    if (/"error":|"isError":true/.test(answer)) refused.push(`${name}: ${answer.slice(0, 400)}`);
  }
  expect(refused).toEqual([]);
  for (const word of CLOSED_WORDS) {
    // The writer did reach the page it had to keep closed.
    const entity = join(vault, "Brain", "entities", "person", `ent-person-${word}.md`);
    expect(readLaneText(vault, entity)).toContain(`${word}-new`);
  }
  for (const entry of PROBE_ENTRIES) {
    for (const recipe of entry.calls) {
      let args: Args;
      try {
        args = typeof recipe.args === "function" ? recipe.args(vault) : recipe.args;
      } catch {
        // A recipe that looks up a record only its own fixture holds.
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- the calls build on one brain
      await call(entry.name, args);
    }
  }
  expect(findingsOf(env)).toEqual([]);

  // The look itself works: a page that names one by hand is found.
  putPage(vault, "notes/control.md", "names zzheld by hand\n");
  expect([...privateWordsShown(env).keys()]).toEqual(["notes/control.md"]);
});
