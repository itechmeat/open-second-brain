/**
 * Board record validation (task-board WP1, task 1.2; design D2, D4, D5,
 * L1; spec board-cards "A card carries a fixed set of fields", "Closing
 * needs a reason").
 *
 * Every kind of design D2 is validated before it is written: each case
 * below is refused with the field named, so the writer of WP2 refuses a
 * malformed record before writing and the fold's refusal is only the
 * second line.
 */
import { describe, expect, test } from "bun:test";

import {
  BOARD_LINE_MAX_CHARS,
  BOARD_PROJECTED_IDENTITY_MAX_CHARS,
  BOARD_RECORD_KINDS,
  BOARD_TEXT_MAX_CHARS,
  BOARD_TITLE_MAX_CHARS,
} from "../../../src/core/board/constants.ts";
import { newCardId, shortCardId, validateBoardRecord } from "../../../src/core/board/records.ts";
import { isUlid } from "../../../src/core/store-engine/index.ts";
import {
  observedCreate,
  RULE,
  RULE_DONE,
  RULE_NOTE,
  RULE_TO_DOING,
  RULE_TO_TODO,
} from "./fixtures/observed-rule.ts";
import { createBody, evidenceEntry, T0, ulidAt } from "./fixtures/records.ts";

const CARD = ulidAt(T0);
const OTHER = ulidAt(T0 + 1);
const SEEN = { lifecycle: [ulidAt(T0 + 2)] };

/** The field a record is refused for; a body without an authority gets the actor's. */
function fieldOf(kind: string, body: Record<string, unknown>, actor = "agent"): string | null {
  const authority = actor === "rule" ? "model" : actor;
  const verdict = validateBoardRecord(kind, { authority, ...body }, actor as never);
  return verdict === null ? null : verdict.field;
}

/** One valid body of every kind of design D2. */
const VALID: Readonly<Record<string, Record<string, unknown>>> = {
  "card-create": createBody(CARD),
  "card-move": { authority: "agent", card: CARD, to: "doing", seen: SEEN },
  "card-close": {
    authority: "agent",
    card: CARD,
    reason: "done",
    evidence: "tests pass",
    seen: SEEN,
  },
  "card-reopen": { authority: "human", card: CARD, seen: SEEN },
  "card-defer": { authority: "human", card: CARD, until: "2026-12-01", seen: SEEN },
  "card-expire": { authority: "model", card: CARD, rule: "expiry", seen: SEEN },
  "card-edit": { authority: "human", card: CARD, title: "Renew both policies", seen: {} },
  "card-evidence": { authority: "agent", card: CARD, evidence: [evidenceEntry()], seen: {} },
  "card-claim": { authority: "agent", card: CARD, seen: SEEN },
  "card-release": { authority: "agent", card: CARD, seen: SEEN },
  "card-note": {
    authority: "agent",
    card: CARD,
    progress: "drafted",
    remainder: "send",
    seen: {},
  },
  "card-proposal": { authority: "model", card: CARD, proposal: "quiet", seen: {} },
  "card-ack": { authority: "human", card: CARD, proposal: ulidAt(T0 + 3), seen: {} },
  "board-placement": {
    authority: "agent",
    identity: "pledge:renew-policy",
    column: "doing",
    seen: {},
  },
  "board-receipt": {
    authority: "agent",
    retry: "k-1/on-board",
    identity: "obligation:rent@2026-12-01",
  },
  "board-done": {
    authority: "agent",
    identity: "milestone:01JZ0000000000000000000000/m1",
    actor: "agent:claude",
    evidence: "shipped",
    seen: {},
  },
  "board-undo": { authority: "human", target: ulidAt(T0 + 4), seen: {} },
};

describe("validateBoardRecord: valid records", () => {
  test("one valid body of every kind passes", () => {
    for (const kind of BOARD_RECORD_KINDS) {
      expect(VALID[kind]).toBeDefined();
      expect({ kind, verdict: validateBoardRecord(kind, VALID[kind]!, "agent") }).toEqual({
        kind,
        verdict: null,
      });
    }
  });

  test("an unknown kind is refused", () => {
    expect(fieldOf("card-rename", { card: CARD })).toBe("kind");
  });
});

describe("validateBoardRecord: a card's fields", () => {
  test("a create without a title, a source or evidence names the field", () => {
    const { title: _t, ...noTitle } = createBody(CARD);
    const { source: _s, ...noSource } = createBody(CARD);
    const { evidence: _e, ...noEvidence } = createBody(CARD);
    expect(fieldOf("card-create", noTitle)).toBe("title");
    expect(fieldOf("card-create", createBody(CARD, { title: "  " }))).toBe("title");
    expect(fieldOf("card-create", noSource)).toBe("source");
    expect(fieldOf("card-create", createBody(CARD, { source: "somewhere" }))).toBe("source");
    expect(fieldOf("card-create", noEvidence)).toBe("evidence");
    expect(fieldOf("card-create", createBody(CARD, { evidence: [] }))).toBe("evidence");
  });

  test("an evidence entry without the fields the rule checks read is refused", () => {
    for (const missing of ["quote", "role", "lineage_root", "checked", "generated"]) {
      const entry = evidenceEntry();
      delete entry[missing];
      expect(fieldOf("card-create", createBody(CARD, { evidence: [entry] }))).toBe("evidence");
    }
    expect(
      fieldOf("card-create", createBody(CARD, { evidence: [evidenceEntry({ role: "system" })] })),
    ).toBe("evidence");
  });

  test("an unknown column is refused, at create and at a move", () => {
    expect(fieldOf("card-create", createBody(CARD, { column: "backlog" }))).toBe("column");
    expect(fieldOf("card-create", createBody(CARD, { column: "done" }))).toBe("column");
    expect(fieldOf("card-move", { card: CARD, to: "backlog", seen: SEEN })).toBe("to");
    expect(fieldOf("card-move", { card: CARD, to: "inbox", seen: SEEN })).toBe("to");
  });

  test("priority, estimate, sprint and assignee are fields a card does not have", () => {
    for (const field of ["priority", "estimate", "sprint", "assignee"]) {
      expect(fieldOf("card-create", createBody(CARD, { [field]: "x" }))).toBe(field);
      expect(fieldOf("card-edit", { card: CARD, title: "t", [field]: 1, seen: {} })).toBe(field);
    }
  });

  test("no board record carries a privacy field", () => {
    expect(fieldOf("card-create", createBody(CARD, { privacy: "shared" }))).toBe("privacy");
    expect(fieldOf("card-create", createBody(CARD, { private: false }))).toBe("private");
    expect(fieldOf("card-move", { ...VALID["card-move"]!, privacy: "private" })).toBe("privacy");
    expect(fieldOf("board-placement", { ...VALID["board-placement"]!, privacy: "x" })).toBe(
      "privacy",
    );
  });

  test("a project boardProjectKey refuses is invalid-project", () => {
    const verdict = validateBoardRecord(
      "card-create",
      createBody(CARD, { project: "!!!", project_via: "explicit" }),
      "agent",
    );
    expect(verdict).toEqual({ field: "project", reason: "invalid-project" });
    expect(
      validateBoardRecord(
        "card-edit",
        { authority: "human", card: CARD, project: "---", seen: {} },
        "human",
      ),
    ).toEqual({ field: "project", reason: "invalid-project" });
  });

  test("a stored project is a key and names how it was found", () => {
    expect(
      fieldOf("card-create", createBody(CARD, { project: "café", project_via: "explicit" })),
    ).toBeNull();
    expect(
      fieldOf("card-create", createBody(CARD, { project: "Café", project_via: "explicit" })),
    ).toBe("project");
    expect(fieldOf("card-create", createBody(CARD, { project: "café" }))).toBe("project_via");
    expect(
      fieldOf("card-create", createBody(CARD, { project: "café", project_via: "folder" })),
    ).toBe("project_via");
  });

  test("waiting_on is user, agent or other", () => {
    const waiting = { card: CARD, to: "waiting", waiting_for: "the bank", seen: SEEN };
    for (const who of ["user", "agent", "other"]) {
      expect(fieldOf("card-move", { ...waiting, waiting_on: who })).toBeNull();
    }
    expect(fieldOf("card-move", { ...waiting, waiting_on: "bank" })).toBe("waiting_on");
    expect(fieldOf("card-edit", { card: CARD, waiting_on: "nobody", seen: {} })).toBe("waiting_on");
  });

  test("a Waiting move without waiting_for is refused from every actor", () => {
    for (const actor of ["human", "agent", "model", "rule"]) {
      expect(fieldOf("card-move", { card: CARD, to: "waiting", seen: SEEN }, actor)).toBe(
        "waiting_for",
      );
    }
    expect(fieldOf("card-create", createBody(CARD, { column: "waiting" }))).toBe("waiting_for");
  });

  test("a transition without seen is refused", () => {
    const { seen: _seen, ...noSeen } = VALID["card-move"]!;
    expect(fieldOf("card-move", noSeen)).toBe("seen");
    expect(fieldOf("card-move", { ...VALID["card-move"]!, seen: { lifecycle: "x" } })).toBe("seen");
    expect(fieldOf("card-move", { ...VALID["card-move"]!, seen: { colour: [] } })).toBe("seen");
  });

  test("a rule the first version does not have is refused", () => {
    expect(fieldOf("card-move", { ...VALID["card-move"]!, to: "todo", rule: "clustered" })).toBe(
      "rule",
    );
    expect(fieldOf("card-expire", { card: CARD, seen: SEEN })).toBe("rule");
  });

  test("a parent that is the card itself is refused", () => {
    expect(fieldOf("card-create", createBody(CARD, { parent: CARD }))).toBe("parent");
    expect(fieldOf("card-edit", { card: CARD, parent: CARD, seen: {} })).toBe("parent");
  });
});

describe("validateBoardRecord: closing needs a reason", () => {
  test("a close without a reason, or with an unknown one, is refused", () => {
    expect(fieldOf("card-close", { card: CARD, seen: SEEN })).toBe("reason");
    expect(fieldOf("card-close", { card: CARD, reason: "finished", seen: SEEN })).toBe("reason");
  });

  test("a merge or a supersede names another card in into", () => {
    for (const reason of ["merged", "superseded"]) {
      expect(fieldOf("card-close", { card: CARD, reason, seen: SEEN })).toBe("into");
      expect(fieldOf("card-close", { card: CARD, reason, into: CARD, seen: SEEN })).toBe("into");
      expect(fieldOf("card-close", { card: CARD, reason, into: OTHER, seen: SEEN })).toBeNull();
    }
    expect(
      fieldOf("card-close", { card: CARD, reason: "cancelled", into: OTHER, seen: SEEN }),
    ).toBe("into");
  });
});

describe("validateBoardRecord: projected items", () => {
  test("a board-done without an identity is refused", () => {
    const { identity: _i, ...noIdentity } = VALID["board-done"]!;
    expect(fieldOf("board-done", noIdentity)).toBe("identity");
  });

  test("an agent's board-done with neither evidence nor relay is refused", () => {
    const { evidence: _e, ...bare } = VALID["board-done"]!;
    expect(fieldOf("board-done", bare, "agent")).toBe("evidence");
    expect(fieldOf("board-done", { ...bare, relay: "I paid it myself" }, "agent")).toBeNull();
    expect(fieldOf("board-done", { ...bare, actor: "human" }, "human")).toBeNull();
  });

  test("a board-receipt needs a retry key and a projected identity, and carries no title", () => {
    const valid = VALID["board-receipt"]!;
    const { retry: _r, ...noRetry } = valid;
    const { identity: _i, ...noIdentity } = valid;
    expect(fieldOf("board-receipt", noRetry)).toBe("retry");
    expect(fieldOf("board-receipt", noIdentity)).toBe("identity");
    expect(fieldOf("board-receipt", { ...valid, identity: "c-0a1b2c3d" })).toBe("identity");
    expect(fieldOf("board-receipt", { ...valid, identity: CARD })).toBe("identity");
    expect(fieldOf("board-receipt", { ...valid, title: "Pay rent" })).toBe("title");
  });

  test("a board-placement holds the column and the wait only", () => {
    const valid = VALID["board-placement"]!;
    const { identity: _i, ...noIdentity } = valid;
    expect(fieldOf("board-placement", noIdentity)).toBe("identity");
    expect(fieldOf("board-placement", { ...valid, identity: "c-0a1b2c3d" })).toBe("identity");
    expect(fieldOf("board-placement", { ...valid, identity: CARD })).toBe("identity");
    expect(fieldOf("board-placement", { ...valid, title: "Renew" })).toBe("title");
    expect(fieldOf("board-placement", { ...valid, due: "2026-12-01" })).toBe("due");
    expect(fieldOf("board-placement", { ...valid, completed: "2026-12-01" })).toBe("completed");
    expect(fieldOf("board-placement", { ...valid, column: "done" })).toBe("column");
    expect(fieldOf("board-placement", { ...valid, column: "waiting" })).toBe("waiting_for");
  });
});

describe("card ids", () => {
  test("newCardId is a ULID of the given time", () => {
    const id = newCardId(T0);
    expect(isUlid(id)).toBe(true);
    expect(newCardId(T0)).not.toBe(id);
    expect(id.slice(0, 10)).toBe(ulidAt(T0).slice(0, 10));
  });

  test("shortCardId is c- and the last eight characters in lower case", () => {
    const id = "01JZ8Q4V2W3X4Y5Z6A7B8C9DEF";
    expect(shortCardId(id)).toBe("c-7b8c9def");
    expect(shortCardId(id)).toBe(`c-${id.slice(-8).toLowerCase()}`);
    expect(shortCardId(id)).toMatch(/^c-[0-9a-z]{8}$/);
  });
});

// ----- the closing review of WP1: bounds, the allow-list, identities ----------

const long = (n: number): string => "a".repeat(n);

describe("validateBoardRecord: every text field has a bound (review finding 4)", () => {
  test("a title is one line of at most BOARD_TITLE_MAX_CHARS characters", () => {
    expect(BOARD_TITLE_MAX_CHARS).toBe(200);
    expect(fieldOf("card-create", createBody(CARD, { title: long(200) }))).toBeNull();
    expect(fieldOf("card-create", createBody(CARD, { title: long(201) }))).toBe("title");
    expect(fieldOf("card-create", createBody(CARD, { title: "one\u2028two" }))).toBe("title");
    expect(fieldOf("card-edit", { card: CARD, title: long(201), seen: {} })).toBe("title");
    // A character is a code point: 200 emoji are 400 code units and pass.
    expect(fieldOf("card-create", createBody(CARD, { title: "\u{1F600}".repeat(200) }))).toBeNull();
  });

  test("every other one-line field holds at most BOARD_LINE_MAX_CHARS characters on one line", () => {
    expect(BOARD_LINE_MAX_CHARS).toBe(500);
    const cases: Array<[string, (v: string) => Record<string, unknown>, string]> = [
      [
        "card-move",
        (v) => ({ card: CARD, to: "waiting", waiting_for: v, seen: SEEN }),
        "waiting_for",
      ],
      ["card-edit", (v) => ({ card: CARD, waiting_for: v, seen: {} }), "waiting_for"],
      ["card-note", (v) => ({ card: CARD, progress: v, seen: {} }), "progress"],
      ["card-note", (v) => ({ card: CARD, remainder: v, seen: {} }), "remainder"],
      ["card-defer", (v) => ({ card: CARD, condition: v, seen: SEEN }), "condition"],
      ["card-claim", (v) => ({ card: CARD, relay: v, seen: SEEN }), "relay"],
      ["card-claim", (v) => ({ card: CARD, retry: v, seen: SEEN }), "retry"],
      ["card-create", (v) => createBody(CARD, { debtor: `agent:${v}` }), "debtor"],
      ["card-create", (v) => createBody(CARD, { source: `session:${v}` }), "source"],
      ["board-done", (v) => ({ ...VALID["board-done"]!, actor: `agent:${v}`, seen: {} }), "actor"],
    ];
    for (const [kind, body, field] of cases) {
      // The prefix of debtor, source and actor counts: pad to exactly the bound.
      const pad = field === "debtor" || field === "actor" ? 6 : field === "source" ? 8 : 0;
      expect({ kind, field, at: fieldOf(kind, body(long(500 - pad))) }).toEqual({
        kind,
        field,
        at: null,
      });
      expect({ kind, field, over: fieldOf(kind, body(long(501 - pad))) }).toEqual({
        kind,
        field,
        over: field,
      });
      expect({ kind, field, lines: fieldOf(kind, body("first\nsecond")) }).toEqual({
        kind,
        field,
        lines: field,
      });
    }
  });

  test("a quote and a close's evidence hold at most BOARD_TEXT_MAX_CHARS characters", () => {
    expect(BOARD_TEXT_MAX_CHARS).toBe(4000);
    const quoted = (n: number) =>
      createBody(CARD, { evidence: [evidenceEntry({ quote: long(n) })] });
    expect(fieldOf("card-create", quoted(4000))).toBeNull();
    expect(fieldOf("card-create", quoted(4001))).toBe("evidence");
    const close = (n: number) => ({ card: CARD, reason: "done", evidence: long(n), seen: SEEN });
    expect(fieldOf("card-close", close(4000))).toBeNull();
    expect(fieldOf("card-close", close(4001))).toBe("evidence");
    // Several lines are allowed in a quote and in a close's evidence.
    expect(fieldOf("card-close", { ...close(10), evidence: "line one\nline two" })).toBeNull();
    const done = { ...VALID["board-done"]!, seen: {} };
    expect(fieldOf("board-done", { ...done, evidence: long(4001) })).toBe("evidence");
  });
});

describe("validateBoardRecord: project_via needs a project (review finding 6)", () => {
  test("an edit with project null and a project_via is refused", () => {
    expect(
      fieldOf("card-edit", { card: CARD, project: null, project_via: "linked", seen: {} }),
    ).toBe("project_via");
    expect(fieldOf("card-edit", { card: CARD, title: "t", project_via: "linked", seen: {} })).toBe(
      "project_via",
    );
    expect(fieldOf("card-edit", { card: CARD, project: null, seen: {} })).toBeNull();
  });
});

describe("validateBoardRecord: each kind carries only its own fields (review finding 7)", () => {
  test("a field the kind does not allow is refused malformed with the field named", () => {
    const cases: Array<[string, string, unknown]> = [
      ["card-reopen", "title", "Renew"],
      ["card-claim", "progress", "started"],
      ["card-release", "source", "session:s-1"],
      ["card-ack", "title", "Renew"],
      ["card-expire", "progress", "old"],
      ["card-move", "title", "Renew"],
      ["card-note", "reason", "done"],
      ["board-undo", "title", "Renew"],
      ["board-placement", "progress", "half"],
      ["board-receipt", "progress", "half"],
      ["board-done", "column", "doing"],
    ];
    for (const [kind, field, value] of cases) {
      const body = { ...VALID[kind]!, seen: VALID[kind]!["seen"] ?? {}, [field]: value };
      const verdict = validateBoardRecord(kind, body, "agent");
      expect({ kind, field, verdict }).toEqual({
        kind,
        field,
        verdict: { field, reason: expect.stringContaining(kind) },
      });
    }
  });

  test("every transition of design D2 item 2 carries seen, an ack and a note among them", () => {
    for (const kind of ["card-ack", "card-release", "card-note", "card-proposal", "board-done"]) {
      const { seen: _seen, ...noSeen } = VALID[kind]!;
      expect({ kind, field: fieldOf(kind, noSeen) }).toEqual({ kind, field: "seen" });
    }
    // A receipt is not a transition: it changes nothing on the board.
    expect(fieldOf("board-receipt", VALID["board-receipt"]!)).toBeNull();
  });

  test("references are a list of record ids, and a corroborated move carries them", () => {
    const move = { card: CARD, to: "todo", rule: "corroborated", seen: SEEN };
    expect(
      fieldOf("card-move", { ...move, references: [OTHER, ulidAt(T0 + 9)] }, "rule"),
    ).toBeNull();
    expect(fieldOf("card-move", move, "rule")).toBe("references");
    expect(fieldOf("card-move", { ...move, references: "x" }, "rule")).toBe("references");
    expect(fieldOf("card-move", { ...move, references: ["not-an-id"] }, "rule")).toBe("references");
  });
});

describe("validateBoardRecord: a projected identity has its kind's form (review finding 8)", () => {
  const placement = VALID["board-placement"]!;
  test("each kind's id form passes", () => {
    for (const identity of [
      "pledge:renew-policy",
      "obligation:rent@2026-12-01",
      `milestone:${ulidAt(T0 + 7)}/m1`,
    ]) {
      expect({ identity, field: fieldOf("board-placement", { ...placement, identity }) }).toEqual({
        identity,
        field: null,
      });
    }
  });

  test("a long identity, or one without its kind's form, is refused", () => {
    for (const identity of [
      `pledge:${"x".repeat(1_000_000)}`,
      `pledge:${"x".repeat(BOARD_PROJECTED_IDENTITY_MAX_CHARS)}`,
      "pledge:a/b",
      "obligation:rent",
      "obligation:rent@2026-13-40",
      "milestone:01JTOPIC/ship",
      `milestone:${ulidAt(T0 + 7)}`,
      `milestone:${ulidAt(T0 + 7)}/bad item`,
    ]) {
      expect({
        identity: identity.slice(0, 40),
        field: fieldOf("board-placement", { ...placement, identity }),
      }).toEqual({ identity: identity.slice(0, 40), field: "identity" });
    }
  });
});

describe("validateBoardRecord: a claim and a note carry the session (lead ruling on WP5 step 5.4)", () => {
  test("card-claim and card-note take an optional session of one line within BOARD_LINE_MAX_CHARS", () => {
    for (const kind of ["card-claim", "card-note"]) {
      const valid = VALID[kind]!;
      expect({ kind, without: fieldOf(kind, valid) }).toEqual({ kind, without: null });
      expect({ kind, at: fieldOf(kind, { ...valid, session: "s-1" }) }).toEqual({ kind, at: null });
      expect({ kind, bound: fieldOf(kind, { ...valid, session: long(500) }) }).toEqual({
        kind,
        bound: null,
      });
      for (const session of [long(501), "first\nsecond", "", "   ", 7]) {
        expect({
          kind,
          session: String(session).slice(0, 20),
          field: fieldOf(kind, { ...valid, session }),
        }).toEqual({
          kind,
          session: String(session).slice(0, 20),
          field: "session",
        });
      }
    }
  });

  test("no other kind carries a session", () => {
    for (const kind of [
      "card-release",
      "card-move",
      "card-close",
      "board-placement",
      "board-undo",
    ]) {
      const body = { ...VALID[kind]!, seen: VALID[kind]!["seen"] ?? {}, session: "s-1" };
      expect({ kind, field: fieldOf(kind, body) }).toEqual({ kind, field: "session" });
    }
  });
});

describe("the records of the rule for observed work", () => {
  const SEEN = { lifecycle: [ulidAt(T0 + 1)] };
  const problem = (kind: string, body: Record<string, unknown>) =>
    validateBoardRecord(kind, { card: CARD, seen: SEEN, ...body }, "rule");

  test("create in Doing, move, close, note and evidence carry the rule", () => {
    expect(problem("card-create", observedCreate(CARD))).toBeNull();
    for (const ask of [RULE_NOTE, RULE_TO_TODO, RULE_TO_DOING, RULE_DONE]) {
      expect(problem(ask.kind, ask.body)).toBeNull();
    }
    expect(problem("card-evidence", { ...RULE, evidence: [evidenceEntry()] })).toBeNull();
  });

  test("no other rule is carried by create, close, note and evidence", () => {
    for (const rule of ["expiry", "corroborated", "routed"]) {
      const bodies: Array<[string, Record<string, unknown>]> = [
        ["card-create", createBody(CARD, { authority: "model", rule })],
        ["card-close", { ...RULE_DONE.body, rule }],
        ["card-note", { ...RULE_NOTE.body, rule }],
        ["card-evidence", { authority: "model", rule, evidence: [evidenceEntry()] }],
      ];
      for (const [kind, body] of bodies) {
        expect({ kind, rule, field: problem(kind, body)?.field }).toEqual({
          kind,
          rule,
          field: "rule",
        });
      }
    }
  });

  test("the kinds that take no rule take this one neither", () => {
    for (const [kind, body] of [
      ["card-reopen", {}],
      ["card-defer", { until: "2026-12-01" }],
      ["card-claim", {}],
      ["card-release", {}],
    ] as const) {
      expect(problem(kind, { ...RULE, ...body })?.field).toBe("rule");
    }
    expect(problem("card-expire", RULE)?.field).toBe("rule");
  });

  test("only this rule creates a card in Doing", () => {
    const human = createBody(CARD, { authority: "human", column: "doing" });
    expect(problem("card-create", human)?.field).toBe("column");
  });
});
