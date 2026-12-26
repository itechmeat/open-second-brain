/**
 * A claim taken from a private note, below local reach, however its source
 * names that note. Each answer is the one of a vault that never held the
 * claims: none is quoted, counted or paired with another.
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";

import { markdownLinksTo, plainNamesOf, wikilinksTo } from "../helpers/note-spellings.ts";
import {
  notePage,
  type PrivateEntryPair,
  privateEntryPair,
  remoteAnswers,
  toolAnswer,
} from "../helpers/private-entry-pair.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// A brain with many notes is built before the cases; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const reserved = true;
const HOUR_MS = 60 * 60 * 1000;
const start = Date.now() - 24 * HOUR_MS;

/** One recorded claim, `second` seconds after the first. */
const claim = (
  agent: string,
  entity: string,
  value: string,
  source: string,
  second: number,
): string =>
  `${JSON.stringify({
    v: 1,
    ts: new Date(start + second * 1000).toISOString(),
    agent,
    entity,
    aspect: "date",
    value,
    valueKind: "text",
    source,
  })}\n`;

/** Where the private notes are, without `.md`. */
const NOTES = ["Quarry", "Notes/Lagoon", "Notes/deep/Cavern"];

const SPELLED = [
  ...NOTES.flatMap((path) => [
    ...wikilinksTo(path),
    ...markdownLinksTo(path),
    ...plainNamesOf(path),
  ]),
  // A link inside a sentence, an alias, and names that an open note has too.
  "read in [[Quarry]] and elsewhere",
  "read in [it](Lagoon.md) and elsewhere",
  "read in [[Notes/a]] and [[Lagoon]]",
  "[[the old pit]]",
  "[[The Old Pit|pit]]",
  "[[Plan]]",
  "[[plan#Part one]]",
  "[[Plan.md]]",
  "[it](Plan.md)",
  "Plan",
];

/** Marks the claims of one spelling in an answer. */
const mark = (index: number): string => `zq${index}q`;
const leaked = (answer: string): ReadonlyArray<string> =>
  SPELLED.filter((_, index) => answer.includes(mark(index)));

const shared = {
  "Notes/a.md": notePage("Launch in May."),
  "Notes/b.md": notePage("Launch in June."),
  "Plan.md": notePage("The open plan."),
  "Brain/truth/claims.device-a.jsonl":
    claim("agent-a", "launch", "may", "[[Notes/a]]", 1) +
    claim("agent-b", "launch", "june", "[[b]]", 2) +
    claim("agent-a", "budget", "ten", "a talk on Monday", 3) +
    claim("agent-b", "budget", "eleven", "https://example.com/Quarry", 4) +
    // Nobody has written these notes, so there is nothing to hold back.
    claim("agent-a", "venue", "hall", "[[a note to write]]", 5) +
    claim("agent-b", "venue", "barn", "[[hygiene-resolver]]", 6) +
    claim("agent-c", "venue", "tent", "[it](to-write.md)", 7),
};

const SURFACES: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ["brain_truth", { operation: "conflicts" }],
  ["brain_truth", { operation: "slots" }],
  ["brain_truth", { operation: "collisions" }],
  ["brain_truth", { operation: "events", limit: 5000 }],
  ["brain_hygiene", { mode: "scan", detectors: ["conflicts"] }],
  ["brain_hygiene", { mode: "scan" }],
  ["brain_design_note", { topic: "launch budget" }],
  ["brain_trigger", { operation: "scan" }],
  ["brain_trigger", { operation: "list" }],
];

describe("a claim of a private note, below local reach", () => {
  const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
  let pair: PrivateEntryPair;

  beforeAll(() => {
    pair = privateEntryPair(shared, {
      "Quarry.md": "---\nvisibility: [private]\naliases: [The old pit]\n---\n\nIn July.\n",
      "Notes/Lagoon.md": notePage("In July.", { reserved }),
      "Notes/deep/Cavern.md": notePage("In July.", { reserved }),
      "Archive/Plan.md": notePage("The private plan.", { reserved }),
      // The first of them also contests what the open notes say.
      "Brain/truth/claims.device-c.jsonl": SPELLED.slice(0, 5)
        .map((source, index) =>
          claim(`agent-${mark(index)}`, "launch", `july ${mark(index)}`, source, 5),
        )
        .join(""),
      "Brain/truth/claims.device-b.jsonl": SPELLED.map(
        (source, index) =>
          claim("agent-c", `deal ${mark(index)}`, `one ${mark(index)}`, source, 10 + index) +
          claim("agent-d", `deal ${mark(index)}`, `two ${mark(index)}`, source, 10 + index),
      ).join(""),
    });
  });

  afterAll(() => pair.remove());

  afterEach(() => {
    if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
    else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
  });

  for (const [tool, args] of SURFACES) {
    test(`${tool} ${JSON.stringify(args)}`, async () => {
      const remote = await remoteAnswers(pair, tool, args);
      expect(leaked(remote.withEntry)).toEqual([]);
      expect(remote.withEntry).toBe(remote.withoutEntry);
    });
  }

  test("the claims of open notes and of no note are still there", async () => {
    const { withEntry } = await remoteAnswers(pair, "brain_truth", { operation: "conflicts" });
    for (const value of ["may", "june", "ten", "eleven", "hall", "barn", "tent"])
      expect(withEntry).toContain(`"${value}"`);
  });

  test("a local caller is given every one", async () => {
    for (const [tool, args] of [SURFACES[1]!, SURFACES[3]!]) {
      expect(leaked(await toolAnswer(pair.withEntry, tool, args, true)), tool).toEqual(SPELLED);
    }
  });
});
