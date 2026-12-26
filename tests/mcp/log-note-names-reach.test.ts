/**
 * What the log and the telemetry say about a private note, below local reach,
 * however they name it: in a field that holds a reference alone, and in a link
 * inside a sentence.
 */

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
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

const reserved = true;
const PRIVATE = ["Quarry", "Notes/deep/Cavern"];
const LINKS = [
  ...PRIVATE.flatMap((path) => [...wikilinksTo(path), ...markdownLinksTo(path)]),
  // An alias, and names that an open note has too.
  "[[the old pit]]",
  "[[Plan]]",
  "[[Plan.md]]",
  "[it](Plan.md)",
];
const NAMES = [...PRIVATE.flatMap(plainNamesOf), "the old pit", "Plan"];
/** What names an open note, no note, or something that is none. */
const OPEN = [
  "[[Meadow]]",
  "[it](Meadow.md)",
  "Meadow",
  "[[src/cli/main.ts:12-14]]",
  "[[nowhere]]",
];

/** One mark for each text of each kind of record. */
const marksOf = (kind: string, texts: ReadonlyArray<string>) =>
  texts.map((text, index) => ({ text, mark: `${kind}zq${index}q` }));
const ARTIFACTS = marksOf("a", [...LINKS, ...NAMES]);
const SENTENCES = marksOf("s", LINKS);
const RECALLS = marksOf("r", [...LINKS, ...NAMES]);
const OPEN_ARTIFACTS = marksOf("x", OPEN);
const OPEN_SENTENCES = marksOf("y", OPEN);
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
      "Quarry.md": "---\nvisibility: [private]\naliases: [The old pit]\n---\n\nPrivate.\n",
      "Notes/deep/Cavern.md": notePage("Private.", { reserved }),
      "Archive/Plan.md": notePage("The private plan.", { reserved }),
      "Plan.md": notePage("The open plan."),
      "Notes/Meadow.md": notePage("Open."),
    })) {
      mkdirSync(dirname(join(vault, rel)), { recursive: true });
      writeFileSync(join(vault, rel), text, "utf8");
    }
    const timestamp = `${fixture.date}T00:00:01Z`;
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
              [...ARTIFACTS, ...SENTENCES],
              [...OPEN_ARTIFACTS, ...OPEN_SENTENCES],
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
