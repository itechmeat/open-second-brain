/**
 * The change text of every change of an item (design D15; spec
 * `pulse-board` "An agent writes a text for every change of an item", "A
 * change text is refused by an exact rule", "A change no agent makes
 * gets a fixed sentence"): required on every change an agent makes,
 * refused by the exact rule, stored on the record as written; the English
 * fixed sentences, whatever the board language, where the owner's command
 * acts or no agent acts at all, as the record and the snapshot hold them.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { PULSE_CHANGE_PHRASES, PULSE_STRINGS } from "../../../src/core/pulse/i18n.ts";
import {
  PULSE_CHANGE_TEXT_MAX as CHANGE_TEXT_MAX,
  PULSE_STREAM,
} from "../../../src/core/pulse/constants.ts";
import type {
  PulseCaller,
  PulseWriteAnswer,
  PulseWriteInput,
} from "../../../src/core/pulse/handler.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { recordMs } from "../../../src/core/pulse/fold.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { LINES_CHANGE_TEXT, SPOKEN_TEXT, withSpokenText } from "./fixtures/change-text.ts";
import { claimAndItem, editRec } from "./fixtures/records.ts";
import { on } from "./fixtures/store-on.ts";
import { adoptPulseGroup } from "../../../src/core/pulse/adopt.ts";
import {
  deliver,
  machines,
  putRecords,
  recordsOfKind,
  snapshotOn,
  writeOn,
  type Machine,
} from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";

const stores: TestStore[] = [];
let a: Machine;
beforeEach(() => {
  a = machines(stores, "dev-a")[0]!;
});
afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const agent: PulseCaller = {
  project: repoProject("alpha"),
  agent: "agent-1",
  session: "change-text-session",
  authority: "agent",
};
const owner: PulseCaller = { project: null, session: null, authority: "human" };

/**
 * A write on the machine as `caller`, with every change of an item given
 * `text` unless it names one, and its work lines the fixture's sentence
 * unless they name one.
 */
function write(
  input: PulseWriteInput,
  caller: PulseCaller = agent,
  text: string | null = "Changed for the test.",
): PulseWriteAnswer {
  const withLines: PulseWriteInput =
    input.lines === undefined || input.lines.change_text !== undefined
      ? input
      : { ...input, lines: { ...input.lines, change_text: LINES_CHANGE_TEXT } };
  const given: PulseWriteInput =
    input.changes === undefined || text === null || caller.authority !== "agent"
      ? withLines
      : {
          ...withLines,
          changes: input.changes.map((change) =>
            change["change_text"] === undefined &&
            change.action !== "checkpoint" &&
            change.action !== "rename"
              ? { ...change, change_text: text }
              : change,
          ),
        };
  return writeOn(a, caller, caller.authority === "agent" ? withSpokenText(given) : given);
}

type Ok = Extract<PulseWriteAnswer, { status: "ok" }>;
function ok(answer: PulseWriteAnswer): Ok {
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer;
}

/** Raise one question and return its token. */
const raise = (summary = "Which database?"): string =>
  ok(write({ changes: [{ action: "raise", kind: "question", summary, waiting: "blocked" }] }))
    .results[0]!.token!;

const records = (): StoreRecord[] => [
  ...readStreamRecords(a.root, "shared", { stream: PULSE_STREAM }).records,
];

/** The board language `fr`, a language other than English, set as the owner sets it. */
function boardLanguageNonEnglish(): void {
  appendRecord(openStore({ root: a.root, device: a.device }), {
    partition: "shared",
    stream: "settings",
    kind: "setting-set",
    agent: "owner",
    body: { key: "pulse.language", value: "fr", authority: "human" },
  });
}

/** The ISO instant of a record's clock. */
const atOf = (record: StoreRecord): string => new Date(recordMs(record)).toISOString();

/** The recent changes of the item raised with `summary`, as the snapshot holds them. */
function diffOf(summary: string) {
  const snapshot = snapshotOn(a);
  for (const group of snapshot.groups) {
    const item = group.items.find((i) => i.summary === summary);
    if (item !== undefined) return item.diff;
  }
  throw new Error(`no item ${summary} on the board`);
}

describe("a change of an item by an agent carries its change text", () => {
  test.each([
    ["raise", { action: "raise", kind: "notice", summary: "x" }],
    ["edit", { action: "edit", number: "al1", summary: "y" }],
    ["close", { action: "close", number: "al1", answer: "done" }],
    ["withdraw", { action: "withdraw", number: "al1" }],
    ["reopen", { action: "reopen", number: "al1", reason: "again" }],
  ] as const)(
    "a %s without change_text is refused invalid naming it, and nothing is written",
    (action, change) => {
      const token = raise();
      // The item the change names is the one raised, whatever its token.
      const named = { ...change, ...("number" in change ? { number: token } : {}) };
      const before = records().length;
      const answer = write({ changes: [named] }, agent, null);
      expect(answer).toMatchObject({
        status: "refused",
        reason: "invalid",
        refusals: [{ index: 0, action, field: "change_text" }],
      });
      expect(records()).toHaveLength(before);
    },
  );

  test("an answer an agent records by the item's id carries its change text beside the owner's words", () => {
    const token = raise();
    const item = records().find((r) => r.kind === "pulse-raise")!.body["item"];
    expect(
      write({ changes: [{ action: "answer", item: String(item), text: "use B" }] }, agent, null),
    ).toMatchObject({ status: "refused", refusals: [{ field: "change_text" }] });
    ok(
      write({
        changes: [
          {
            action: "answer",
            item: String(item),
            text: "use B",
            change_text: "The owner answered.",
          },
        ],
      }),
    );
    expect(recordsOfKind(a, "pulse-transition")[0]!.body).toMatchObject({
      op: "answered",
      answer: "use B",
      text: "The owner answered.",
    });
    expect(token).toBe("al1");
  });

  test("the text is stored on the record as written, trimmed", () => {
    raise();
    ok(
      write({
        changes: [
          {
            action: "edit",
            number: "al1",
            deadline: "2026-12-04",
            change_text: "  Deadline moved to Friday so the review fits  ",
          },
        ],
      }),
    );
    expect(recordsOfKind(a, "pulse-transition")[0]!.body["text"]).toBe(
      "Deadline moved to Friday so the review fits",
    );
    const [raiseRecord] = recordsOfKind(a, "pulse-raise");
    const [editRecord] = recordsOfKind(a, "pulse-transition");
    expect(diffOf("Which database?")).toEqual([
      {
        id: raiseRecord!.id,
        at: atOf(raiseRecord!),
        op: "raised",
        text: "Changed for the test.",
        spoken_text: SPOKEN_TEXT,
        language: null,
        authority: "agent",
        fixed: false,
        via: null,
        answer: null,
        reason: null,
        sentence_key: null,
        sentence_values: null,
      },
      {
        id: editRecord!.id,
        at: atOf(editRecord!),
        op: "edited",
        text: "Deadline moved to Friday so the review fits",
        spoken_text: SPOKEN_TEXT,
        language: null,
        authority: "agent",
        fixed: false,
        via: null,
        answer: null,
        reason: null,
        sentence_key: null,
        sentence_values: null,
      },
    ]);
  });
});

/** An edit of the first item of the project with the text `change_text`. */
const EDIT = (change_text: string): PulseWriteInput => ({
  changes: [{ action: "edit", number: "al1", deadline: "2026-12-04", change_text }],
});

describe("the refusal rule (design D15)", () => {
  test.each([
    ["empty", ""],
    ["white space only", "   "],
    ["one code point over the limit", "a".repeat(CHANGE_TEXT_MAX + 1)],
    ["two lines", "moved to Friday\nfor the review"],
    ["a carriage return", "moved to Friday\rfor the review"],
    ["a text in square brackets", "[note] moved"],
    ["a path in backticks", "moved `src/core/pulse/handler.ts` to the verb"],
    ["an address", "see http://example.org for the plan"],
    ["a phrase of the en row, in capitals", "Moved As Before"],
    ["a phrase of the en row inside a word sequence", "the deadline, Same As Before, holds"],
  ])("%s is refused invalid naming change_text, and nothing is written", (_name, change_text) => {
    raise();
    const before = records().length;
    const answer = write(EDIT(change_text), agent, null);
    expect(answer).toMatchObject({
      status: "refused",
      reason: "invalid",
      refusals: [{ index: 0, field: "change_text" }],
    });
    expect(records()).toHaveLength(before);
  });

  test("a text at the limit is accepted, and a sentence with no phrase of the table", () => {
    raise();
    const atMost = "a".repeat(CHANGE_TEXT_MAX);
    expect(write(EDIT(atMost), agent, null)).toMatchObject({ status: "ok" });
    expect(
      write(EDIT("Moved to Friday at the owner's request in this call."), agent, null),
    ).toMatchObject({ status: "ok" });
  });

  test("every phrase of the list is refused", () => {
    expect(PULSE_CHANGE_PHRASES).toEqual([
      "since last time",
      "since the last time",
      "like last time",
      "as last time",
      "as before",
      "same as before",
      "as earlier",
      "as above",
      "see above",
      "as mentioned",
      "as discussed",
      "as previously",
    ]);
    raise();
    for (const phrase of PULSE_CHANGE_PHRASES) {
      const answer = write(EDIT(`moved ${phrase}`), agent, null);
      expect(answer).toMatchObject({ status: "refused", refusals: [{ field: "change_text" }] });
      expect(String((answer as { message: string }).message)).toContain(
        "refers to an earlier reading",
      );
    }
    expect(recordsOfKind(a, "pulse-transition")).toHaveLength(0);
  });

  test("on a board whose language is fr the English list applies and a sentence in the board language is accepted as written", () => {
    boardLanguageNonEnglish();
    const token = raise("Quel schéma faut-il garder ?");
    const edit = (change_text: string) =>
      write(
        { changes: [{ action: "edit", number: token, deadline: "2026-12-04", change_text }] },
        agent,
        null,
      );
    expect(edit("moved as before")).toMatchObject({
      status: "refused",
      refusals: [{ field: "change_text" }],
    });
    expect(edit("reporté à vendredi, pour arriver à temps pour la revue")).toMatchObject({
      status: "ok",
    });
  });
});

describe("the fixed sentences (design D15)", () => {
  test("the sentences are English", () => {
    expect(PULSE_STRINGS.changeSentence).toEqual({
      raised: "Raised by an earlier version.",
      edited: "Edited by an earlier version.",
      closed: "Closed by the owner from a terminal.",
      withdrawn: "Withdrawn by the owner from a terminal.",
      reopened: "Reopened by the owner from a terminal.",
      answered: "Answered by the owner from a terminal.",
      renumbered: "Given a new number after two machines raised at once.",
      renamed: "Given new letters for its project.",
      adopted: "Moved to its project.",
      moved: "Moved to another project by the owner.",
      archived: "Archived after its retention ended.",
    });
    expect(PULSE_STRINGS.staleSentence).toBe("No news from the agent for three days.");
  });

  test("the owner's commands store the English fixed sentence, whatever the board language", () => {
    boardLanguageNonEnglish();
    const token = raise();
    ok(write({ changes: [{ action: "answer", number: token, text: "use B" }] }, owner));
    ok(write({ changes: [{ action: "close", number: token, answer: "use B" }] }, owner));
    ok(write({ changes: [{ action: "reopen", number: token, reason: "again" }] }, owner));
    ok(write({ changes: [{ action: "withdraw", number: token }] }, owner));
    ok(write({ changes: [{ action: "reopen", number: token, reason: "again" }] }, owner));
    ok(write({ changes: [{ action: "close", number: token }] }, owner));
    expect(recordsOfKind(a, "pulse-transition").map((r) => [r.body["op"], r.body["text"]])).toEqual(
      [
        ["answered", "Answered by the owner from a terminal."],
        ["closed", "Closed by the owner from a terminal."],
        ["reopened", "Reopened by the owner from a terminal."],
        ["withdrawn", "Withdrawn by the owner from a terminal."],
        ["reopened", "Reopened by the owner from a terminal."],
        ["closed", "Closed by the owner from a terminal."],
      ],
    );
    // An agent's own change of the same board keeps its own text.
    expect(diffOf("Which database?").map((e) => e.text)).toEqual([
      "Changed for the test.",
      "Answered by the owner from a terminal.",
      "Closed by the owner from a terminal.",
      "Reopened by the owner from a terminal.",
      "Withdrawn by the owner from a terminal.",
      "Reopened by the owner from a terminal.",
      "Closed by the owner from a terminal.",
    ]);
  });

  test("an item raised under 2.2.0 gets the raised sentence with the 2.2.0 record's id and time, and its 2.2.0 edit the edited one", () => {
    const now = Date.now();
    const { item: ref, records: old } = claimAndItem({
      at: now - 120_000,
      project: "notes",
      summary: "an old question",
    });
    const edit = editRec({ at: now - 60_000, item: ref, fields: { deadline: "2026-12-04" } });
    putRecords(a, [...old, edit]);
    const item = old.find((r) => r.kind === "pulse-item")!;
    expect(diffOf("an old question")).toEqual([
      {
        id: item.id,
        at: atOf(item),
        op: "raised",
        text: "Raised by an earlier version.",
        spoken_text: null,
        language: null,
        authority: "agent",
        // The record carries no sentence: the fixed one stands (change
        // pulse-spoken-ear decides it where the text is chosen).
        fixed: true,
        via: null,
        answer: null,
        reason: null,
        sentence_key: "item.raised_by_earlier_version",
        sentence_values: {},
      },
      {
        id: edit.id,
        at: atOf(edit),
        op: "edited",
        text: "Edited by an earlier version.",
        spoken_text: null,
        language: null,
        authority: "agent",
        fixed: true,
        via: null,
        answer: null,
        reason: null,
        sentence_key: "item.edited_by_earlier_version",
        sentence_values: {},
      },
    ]);
  });

  test("a rename and an archive store theirs", () => {
    raise("one");
    const token = raise("two");
    // A rename by the owner's command: every item of the project gains the renamed sentence.
    ok(write({ changes: [{ action: "rename", from: "al", letters: "ax" }] }, owner));
    const rename = recordsOfKind(a, "pulse-rename")[0]!;
    expect(rename.body["text"]).toBeUndefined();
    for (const summary of ["one", "two"]) {
      expect(diffOf(summary).at(-1)).toEqual({
        id: rename.id,
        at: atOf(rename),
        op: "renamed",
        text: "Given new letters for its project.",
        spoken_text: null,
        language: null,
        authority: "human",
        fixed: true,
        via: null,
        answer: null,
        reason: null,
        sentence_key: "item.renamed",
        sentence_values: {},
      });
    }
    // An archive: a close kept until yesterday, then any write of the board.
    const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    ok(write({ changes: [{ action: "close", number: token, keep_until: day }] }));
    ok(write({ lines: { now: "moving on" } }));
    const archive = recordsOfKind(a, "pulse-archive-2");
    expect(archive.map((r) => r.body["text"])).toEqual(["Archived after its retention ended."]);
  });

  test("a renumber stores no sentence: the board shows the English fixed one, also after the board language changes", () => {
    raise("seed");
    // Two machines raise the same number before they sync.
    const [b] = machines(stores, "dev-b") as [Machine];
    deliver(a, b);
    ok(
      writeOn(
        b,
        agent,
        withSpokenText({
          changes: [
            {
              action: "raise",
              kind: "notice",
              summary: "from b",
              change_text: "Raised on the other machine.",
            },
          ],
        }),
      ),
    );
    ok(
      write({
        changes: [
          { action: "raise", kind: "notice", summary: "from a", change_text: "Raised here." },
        ],
      }),
    );
    deliver(b, a);
    ok(write({ lines: { now: "after the sync" } }));
    const renumbers = recordsOfKind(a, "pulse-renumber");
    expect(renumbers).toHaveLength(1);
    const renumber = renumbers[0]!;
    expect(renumber.body).not.toHaveProperty("text");
    const entry = () =>
      [...diffOf("from a"), ...diffOf("from b")].find((e) => e.id === renumber.id);
    expect(entry()).toEqual({
      id: renumber.id,
      at: atOf(renumber),
      op: "renumbered",
      text: "Given a new number after two machines raised at once.",
      spoken_text: null,
      language: null,
      authority: "agent",
      fixed: true,
      via: null,
      answer: null,
      reason: null,
      sentence_key: "item.renumbered",
      sentence_values: {},
    });
    boardLanguageNonEnglish();
    expect(entry()).toEqual({
      id: renumber.id,
      at: atOf(renumber),
      op: "renumbered",
      text: "Given a new number after two machines raised at once.",
      spoken_text: null,
      language: null,
      authority: "agent",
      fixed: true,
      via: null,
      answer: null,
      reason: null,
      sentence_key: "item.renumbered",
      sentence_values: {},
    });
  });

  test("an adoption stores its sentence for every item of the old group raised before it", () => {
    putRecords(
      a,
      claimAndItem({ at: Date.now() - 60_000, project: "notes", summary: "an old question" })
        .records,
    );
    // Its item is open, so the owner allows its move into outside projects
    // (change pulse-project-names, D9, D10), then the folder writes.
    on(a.root, a.device, () =>
      adoptPulseGroup(openStore({ root: a.root, device: a.device }), "notes", "outside", {
        agent: "owner",
      }),
    );
    ok(
      write(
        { changes: [{ action: "raise", kind: "notice", summary: "from the folder" }] },
        { ...agent, project: "outside", folderKey: "notes" },
      ),
    );
    const adopt = recordsOfKind(a, "pulse-adopt")[0]!;
    expect(diffOf("an old question").map((e) => [e.op, e.id, e.text])).toEqual([
      ["raised", expect.any(String), "Raised by an earlier version."],
      ["adopted", adopt.id, "Moved to its project."],
    ]);
    // The new item is in outside projects already: no adoption for it.
    expect(diffOf("from the folder").map((e) => e.op)).toEqual(["raised"]);
  });

  test("an adoption the first write from a repository makes by itself stores the same sentence", () => {
    putRecords(
      a,
      claimAndItem({ at: Date.now() - 60_000, project: "my-app", summary: "an old app question" })
        .records,
    );
    ok(
      write(
        { changes: [{ action: "raise", kind: "notice", summary: "from the repository" }] },
        { ...agent, project: repoProject("my-app") },
      ),
    );
    const adopt = recordsOfKind(a, "pulse-adopt")[0]!;
    expect(adopt.body).toMatchObject({ old_key: "my-app", authority: "agent" });
    expect(diffOf("an old app question").map((e) => [e.op, e.id, e.text])).toEqual([
      ["raised", expect.any(String), "Raised by an earlier version."],
      ["adopted", adopt.id, "Moved to its project."],
    ]);
    expect(diffOf("from the repository").map((e) => e.op)).toEqual(["raised"]);
  });
});
