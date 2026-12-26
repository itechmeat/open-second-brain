/**
 * What the log and the telemetry say about a private note, below local reach,
 * however they name it: in a field that holds a reference alone, and in a link
 * inside a sentence.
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
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { appendContinuityRecord } from "../../src/core/audit/continuity/store.ts";
import { appendLogEvent } from "../../src/core/brain/log.ts";
import {
  BRAIN_LOG_EVENT_KIND,
  TRANSPORT_REACH,
  type TransportReach,
} from "../../src/core/paths/index.ts";
import { markdownLinksTo, plainNamesOf, wikilinksTo } from "../helpers/note-spellings.ts";
import { notePage } from "../helpers/private-entry-pair.ts";
import { buildReachLogFixture, type ReachLogFixture } from "../helpers/reach-log-fixture.ts";
import { callTool, request } from "./remote-reader-fixture.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// A brain with many notes is built before the cases; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const reserved = true;
const PRIVATE = ["Quarry", "Notes/deep/Cavern", "Notes/deep/Survey.draft", "Notes/ret-ro"];
/** The addresses that open a note in Obsidian. */
const ADDRESSES = [
  ...["Notes%2Fdeep%2FCavern", "Cavern", "Cavern.md%23Part", "R%26D%20(old)"].map(
    (file) => `obsidian://open?vault=v&file=${file}`,
  ),
  "obsidian://vault/v/Notes/deep/Cavern",
];
const LINKS = [
  ...PRIVATE.flatMap((path) => [...wikilinksTo(path), ...markdownLinksTo(path)]),
  // An alias, and names that an open note has too.
  "[[the old pit]]",
  "[[Plan]]",
  "[[Plan.md]]",
  "[it](Plan.md)",
  // Names that end as a place in a page does.
  "[[Size:L]]",
  "[[Pit:12]]",
  // A path with its lines, as plain text.
  "Notes/deep/Cavern.md:L3-L9",
  "Notes/deep/Cavern.md:-5",
  ...ADDRESSES.flatMap((address) => [address, `[it](${address})`]),
  // A path as Windows writes it, with an ending in capitals, and one with spaces.
  "Notes\\deep\\Cavern.md",
  "Notes\\my pit plan.md",
  "Notes/deep/Cavern.MD",
  "Notes/deep/Cavern.MD:12",
  "Notes/my pit plan.md",
  "Notes/My Pit plan.MD",
  // A rule, live and retired, whose id stands in another letter case.
  "[[pref-QUARRIED]]",
  "[it](pref-QUARRIED.md)",
  "[[ret-SPENT]]",
  // A rule, live and retired since, whose id holds a space and a sign.
  ...["pref-tea & milk", "pref-a^b", "pref-old & gone", "ret-old & gone"].flatMap((id) => [
    `[[${id}]]`,
    `[[${id}.md|a label]]`,
    `[[${id}\\|a label]]`,
    `[[${id}:L3-L9]]`,
    `[[./${id}]]`,
    `[[.\\${id}]]`,
    ...(id.includes("^") ? [] : [`[[${id}^b1]]`]),
    `[it](${id}.md)`,
    `[it](./${id}.md)`,
    `[it](<${id}.md>)`,
    `[it](${encodeURIComponent(id)}.md#part)`,
  ]),
];
/** In a log row alone: a name in the form of an id, before a line that is not finished. */
const LOGGED = "[[ret-ro:]]";
/** As a whole reference alone: the page of a rule that is gone may have been private. */
const GONE = "[[pref-nowhere.md:12]]";
/** The same: an id without brackets, which the timeline makes of a link. */
const BARE_IDS = ["pref-tea & milk", "ret-old & gone", "pref-old & gone", "pref-a^b"].flatMap(
  (id) => [`./${id}`, `/${id}`, `.\\${id}`, `${id}.md:-5`],
);
const NAMES = [
  ...PRIVATE.flatMap(plainNamesOf),
  "the old pit",
  "Plan",
  "pref-QUARRIED",
  "ret-SPENT",
];
/** What names an open note, no note, or something that is none. */
const OPEN = [
  // A path without a link is the page there alone, whatever others have its name.
  "Plan.md",
  "[[Meadow]]",
  "[it](Meadow.md)",
  "Meadow",
  "[[src/cli/main.ts:12-14]]",
  "[[Meadow.md:L3-L9]]",
  "docs/mcp.md:L3-L9",
  "docs/mcp.MD",
  "Notes/Meadow.MD",
  "obsidian://open?vault=v&file=Notes%2FMeadow",
  "[it](obsidian://open?vault=v&file=Meadow)",
  "[[nowhere]]",
];

/** One mark for each text of each kind of record. */
const marksOf = (kind: string, texts: ReadonlyArray<string>) =>
  texts.map((text, index) => ({ text, mark: `${kind}zq${index}q` }));
const ARTIFACTS = marksOf("a", [...LINKS, ...NAMES, LOGGED, GONE, ...BARE_IDS]);
/** The second of the artifacts one event lists. */
const LISTED = marksOf("l", ["Quarry", "[[Cavern]]", "Notes/deep/Cavern"]);
/** The rule an event is about, by its id alone. */
const RULES = marksOf("p", [
  "pref-QUARRIED",
  "PREF-QUARRIED",
  "Pref-quarried",
  "ret-SPENT",
  "pref-quarried",
  "pref-TEA & MILK",
  "pref-tea & milk",
  "pref-old & gone",
  "pref-QUARRIED#part",
  "PREF-QUARRIED|a label",
]);
const OPEN_RULES = marksOf("q", ["pref-shared"]);
const SENTENCES = marksOf("s", [
  ...LINKS,
  LOGGED,
  ...ADDRESSES.flatMap((address) => [`(${address}).`, `"${address}",`]),
]);
const RECALLS = marksOf("r", [...LINKS, ...NAMES]);
const OPEN_ARTIFACTS = marksOf("x", OPEN);
const OPEN_LISTED = marksOf("w", ["Meadow", "Plan.md"]);
const OPEN_SENTENCES = marksOf("y", [...OPEN, "docs\\mcp.md", "Notes\\Meadow.md"]);
const OPEN_RECALLS = marksOf("z", OPEN);

const namedIn = (answer: string, marks: ReturnType<typeof marksOf>): ReadonlyArray<string> =>
  marks.filter(({ mark }) => answer.includes(mark)).map(({ text }) => text);

describe("a private note named by its name, below local reach", () => {
  const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
  let base: string;
  let fixture: ReachLogFixture;

  beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), "o2b-note-names-"));
    fixture = buildReachLogFixture(base, false);
    const { vault } = fixture;
    for (const [rel, text] of Object.entries({
      "Quarry.md":
        "---\nvisibility: [private]\naliases: [The old pit, 'Size:L', 'Pit:12']\n---\n\nPrivate.\n",
      "Notes/deep/Cavern.md": notePage("Private.", { reserved }),
      "Notes/deep/Survey.draft.md": notePage("Private.", { reserved }),
      "Notes/My Pit plan.md": notePage("Private.", { reserved }),
      "Notes/R&D (old).md": notePage("Private.", { reserved }),
      // A note whose name has the form of an id.
      "Notes/ret-ro.md": notePage("Private.", { reserved }),
      "Brain/preferences/pref-quarried.md": notePage("Private.", { reserved }),
      "Brain/preferences/pref-tea & milk.md": notePage("Private.", { reserved }),
      "Brain/preferences/pref-a^b.md": notePage("Private.", { reserved }),
      "Brain/retired/ret-old & gone.md":
        "---\nvisibility: [private]\naliases: [pref-old & gone]\n---\n\nPrivate.\n",
      "Brain/retired/ret-spent.md": notePage("Private.", { reserved }),
      "Archive/Plan.md": notePage("The private plan.", { reserved }),
      "Plan.md": notePage("The open plan."),
      "Notes/Meadow.md": notePage("Open."),
    })) {
      mkdirSync(dirname(join(vault, rel)), { recursive: true });
      writeFileSync(join(vault, rel), text, "utf8");
    }
    const timestamp = `${fixture.date}T00:00:01Z`;
    for (const { text, mark } of [...LISTED, ...OPEN_LISTED]) {
      appendLogEvent(vault, {
        timestamp,
        eventType: BRAIN_LOG_EVENT_KIND.applyEvidence,
        body: { preference: "[[pref-shared]]", artifact: ["Notes/Meadow.md", text], agent: mark },
      });
    }
    for (const { text, mark } of [...RULES, ...OPEN_RULES]) {
      appendLogEvent(vault, {
        timestamp,
        eventType: BRAIN_LOG_EVENT_KIND.applyEvidence,
        body: { preference: text, artifact: "Notes/Meadow.md", agent: mark },
      });
    }
    for (const { text, mark } of [...ARTIFACTS, ...OPEN_ARTIFACTS]) {
      appendLogEvent(vault, {
        timestamp,
        eventType: BRAIN_LOG_EVENT_KIND.applyEvidence,
        body: {
          preference: "[[pref-shared]]",
          artifact: text,
          agent: mark,
          result: "applied",
          note: `about ${mark}`,
        },
      });
    }
    for (const { text, mark } of [...SENTENCES, ...OPEN_SENTENCES]) {
      appendLogEvent(vault, {
        timestamp,
        eventType: BRAIN_LOG_EVENT_KIND.note,
        body: { text: `read ${text} today, ${mark}`, agent: "tester" },
      });
    }
    for (const { text, mark } of [...RECALLS, ...OPEN_RECALLS]) {
      appendContinuityRecord(vault, {
        kind: "recall_telemetry",
        createdAt: timestamp,
        sourceRefs: [{ id: text }],
        payload: { mode: "recall", status: "ok", session_id: mark, top_artifacts: [{ id: text }] },
      });
    }
  });

  afterAll(() => rmSync(base, { recursive: true, force: true }));

  afterEach(() => {
    if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
    else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
  });

  const readers: ReadonlyArray<
    readonly [string, (reach: TransportReach) => Promise<string>, "log" | "rule" | "recall"]
  > = [
    ["brain_query", (at) => callTool(fixture, at, "brain_query", { since: fixture.date }), "log"],
    [
      "brain_event_trace",
      (at) => callTool(fixture, at, "brain_event_trace", { date: fixture.date }),
      "log",
    ],
    [
      "the log of the day",
      async (at) =>
        JSON.stringify(
          await request(fixture, at, "resources/read", { uri: `o2b://log/${fixture.date}` }),
        ),
      "log",
    ],
    [
      "the evidence of a rule",
      (at) => callTool(fixture, at, "brain_query", { preference: "pref-shared" }),
      "rule",
    ],
    [
      "brain_recall_telemetry",
      (at) => callTool(fixture, at, "brain_recall_telemetry", { operation: "list", limit: 1000 }),
      "recall",
    ],
  ];

  for (const [name, ask, kind] of readers) {
    const [hidden, open] =
      kind === "recall"
        ? [RECALLS, OPEN_RECALLS]
        : kind === "rule"
          ? [ARTIFACTS, OPEN_ARTIFACTS]
          : [
              [...ARTIFACTS, ...LISTED, ...RULES, ...SENTENCES],
              [...OPEN_ARTIFACTS, ...OPEN_LISTED, ...OPEN_RULES, ...OPEN_SENTENCES],
            ];
    test(`${name} leaves out what names it, and nothing else`, async () => {
      const answer = await ask(TRANSPORT_REACH.remote);
      expect(namedIn(answer, hidden)).toEqual([]);
      expect(namedIn(answer, open)).toEqual(open.map(({ text }) => text));
    });

    test(`${name} gives a local caller all of it`, async () => {
      const answer = await ask(TRANSPORT_REACH.local);
      const all = [...hidden, ...open];
      expect(namedIn(answer, all)).toEqual(all.map(({ text }) => text));
    });
  }
});
