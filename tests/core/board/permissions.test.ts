/**
 * The permission table of design D2 (task-board WP1, task 1.3; spec
 * board-cards "Who may make a transition", "What an agent may do",
 * "Rules and undo are checked in the store").
 *
 * One case per row of the table, for each actor the row names. Each case
 * gives `permitTransition` the source state the record's `seen` heads
 * give, the state it asks for, the actor, the record and the rule facts
 * the fold supplies. How the fold derives the source state from the heads,
 * and lists a refused record in the history, is proved through the fold in
 * `fold-history.test.ts` and `heads.test.ts`.
 */
import { describe, expect, test } from "bun:test";

import {
  BOARD_COLUMNS,
  BOARD_HISTORY_STATES,
  BOARD_RECORD_KINDS,
  CLOSE_REASONS,
  ORIGIN_KINDS,
  type BoardActor,
} from "../../../src/core/board/constants.ts";
import {
  permitTransition,
  type BoardSourceState,
  type PermitRules,
} from "../../../src/core/board/permissions.ts";
import {
  observedCreate,
  RULE,
  RULE_DONE,
  RULE_NOTE,
  RULE_TO_DOING,
  RULE_TO_TODO,
  type Ask,
} from "./fixtures/observed-rule.ts";
import { DAY, evidenceEntry, T0, ulidAt } from "./fixtures/records.ts";

const CARD = ulidAt(T0);
const SEEN = { lifecycle: [ulidAt(T0 + 1)] };
const RULES: PermitRules = { atMs: T0 };
const CHILD = { origin: "manual", parent: ulidAt(T0 + 20) };

type Verdict = { ok: true } | { ok: false; reason: string };

function permit(
  from: string,
  to: string,
  actor: BoardActor,
  kind: string,
  body: Record<string, unknown> = {},
  rules: PermitRules = RULES,
): Verdict {
  const authority = actor === "rule" ? "model" : actor;
  return permitTransition({
    from: from as never,
    to: to as never,
    actor,
    record: { kind, body: { authority, card: CARD, seen: SEEN, ...body } },
    rules,
  }) as Verdict;
}

const ok: Verdict = { ok: true };
const refused = (reason: string): Verdict => ({ ok: false, reason });
const RELAY = { relay: "please move it, I asked for this" };
const EVIDENCE = { evidence: "the tests pass on main" };

describe("create", () => {
  test("in Inbox", () => {
    expect(permit("nothing", "inbox", "human", "card-create", { origin: "manual" })).toEqual(ok);
    for (const origin of ["discovered", "finding", "candidate"]) {
      expect(permit("nothing", "inbox", "agent", "card-create", { origin })).toEqual(ok);
      expect(permit("nothing", "inbox", "model", "card-create", { origin })).toEqual(ok);
    }
    expect(permit("nothing", "inbox", "agent", "card-create", { origin: "manual" }).ok).toBe(false);
    expect(
      permit("nothing", "inbox", "rule", "card-create", { origin: "candidate", rule: "expiry" }).ok,
    ).toBe(false);
  });

  test("in To do or Waiting, per origin", () => {
    for (const to of ["todo", "waiting"]) {
      expect(permit("nothing", to, "human", "card-create", { origin: "manual" })).toEqual(ok);
      for (const origin of ["next-step", "promise", "waiting"]) {
        expect(permit("nothing", to, "agent", "card-create", { origin })).toEqual(ok);
      }
      expect(permit("nothing", to, "agent", "card-create", { origin: "request" })).toEqual(
        refused("needs-relay"),
      );
      expect(
        permit("nothing", to, "agent", "card-create", { origin: "request", ...RELAY }),
      ).toEqual(ok);
      for (const origin of ["discovered", "finding", "candidate", "manual"]) {
        expect(permit("nothing", to, "agent", "card-create", { origin }).ok).toBe(false);
      }
      expect(permit("nothing", to, "model", "card-create", { origin: "next-step" }).ok).toBe(false);
    }
  });

  test("a child named on a parent its writer read as closed is refused parent-closed", () => {
    const rules = { ...RULES, parent: { state: "done", hasParent: false } } as PermitRules;
    expect(permit("nothing", "todo", "human", "card-create", CHILD, rules)).toEqual(
      refused("parent-closed"),
    );
    const open = { ...RULES, parent: { state: "todo", hasParent: false } } as PermitRules;
    expect(permit("nothing", "todo", "human", "card-create", CHILD, open)).toEqual(ok);
  });

  test("a grandchild is refused", () => {
    const rules = { ...RULES, parent: { state: "todo", hasParent: true } } as PermitRules;
    expect(permit("nothing", "todo", "human", "card-create", CHILD, rules)).toEqual(
      refused("grandchild"),
    );
  });
});

describe("out of Inbox", () => {
  test("accept, move and claim: human yes, agent only with relay, model no", () => {
    for (const to of ["todo", "doing", "waiting"]) {
      const body = to === "waiting" ? { to, waiting_for: "the bank" } : { to };
      expect(permit("inbox", to, "human", "card-move", body)).toEqual(ok);
      expect(permit("inbox", to, "agent", "card-move", body)).toEqual(refused("needs-relay"));
      expect(permit("inbox", to, "agent", "card-move", { ...body, ...RELAY })).toEqual(ok);
      expect(permit("inbox", to, "model", "card-move", body).ok).toBe(false);
    }
    expect(permit("inbox", "doing", "human", "card-claim")).toEqual(ok);
    expect(permit("inbox", "doing", "agent", "card-claim")).toEqual(refused("needs-relay"));
    expect(permit("inbox", "doing", "agent", "card-claim", RELAY)).toEqual(ok);
    expect(permit("inbox", "doing", "model", "card-claim").ok).toBe(false);
  });

  test("close done of an Inbox card: agent with relay only; evidence alone is needs-relay", () => {
    expect(permit("inbox", "done", "human", "card-close", { reason: "done" })).toEqual(ok);
    expect(permit("inbox", "done", "agent", "card-close", { reason: "done", ...RELAY })).toEqual(
      ok,
    );
    expect(permit("inbox", "done", "agent", "card-close", { reason: "done", ...EVIDENCE })).toEqual(
      refused("needs-relay"),
    );
    expect(permit("inbox", "done", "agent", "card-close", { reason: "done" })).toEqual(
      refused("needs-relay"),
    );
    expect(permit("inbox", "done", "model", "card-close", { reason: "done", ...EVIDENCE }).ok).toBe(
      false,
    );
  });

  test("cancel and dismiss of an Inbox card, with and without relay", () => {
    for (const reason of ["cancelled", "dismissed"]) {
      expect(permit("inbox", reason, "human", "card-close", { reason })).toEqual(ok);
      expect(permit("inbox", reason, "agent", "card-close", { reason })).toEqual(
        refused("needs-relay"),
      );
      expect(permit("inbox", reason, "agent", "card-close", { reason, ...RELAY })).toEqual(ok);
      expect(permit("inbox", reason, "model", "card-close", { reason, ...RELAY }).ok).toBe(false);
    }
  });

  test("a merge or a supersede names an open target", () => {
    const into = ulidAt(T0 + 9);
    const open = { ...RULES, into: { state: "todo" } } as PermitRules;
    const closed = { ...RULES, into: { state: "cancelled" } } as PermitRules;
    const missing = { ...RULES, into: null } as PermitRules;
    expect(
      permit("todo", "merged", "human", "card-close", { reason: "merged", into }, open),
    ).toEqual(ok);
    expect(
      permit("todo", "superseded", "human", "card-close", { reason: "superseded", into }, closed)
        .ok,
    ).toBe(false);
    expect(
      permit("todo", "merged", "human", "card-close", { reason: "merged", into }, missing),
    ).toEqual(refused("unknown-target"));
  });
});

describe("an accepted card", () => {
  test("moves, claims and releases among To do, Doing and Waiting", () => {
    for (const actor of ["human", "agent"] as const) {
      expect(permit("todo", "doing", actor, "card-move", { to: "doing" })).toEqual(ok);
      expect(
        permit("doing", "waiting", actor, "card-move", { to: "waiting", waiting_for: "x" }),
      ).toEqual(ok);
      expect(permit("waiting", "todo", actor, "card-move", { to: "todo" })).toEqual(ok);
      expect(permit("todo", "doing", actor, "card-claim")).toEqual(ok);
      expect(permit("doing", "doing", actor, "card-release")).toEqual(ok);
    }
    expect(permit("todo", "doing", "model", "card-move", { to: "doing" }).ok).toBe(false);
    expect(permit("todo", "doing", "model", "card-claim").ok).toBe(false);
    expect(permit("todo", "doing", "rule", "card-move", { to: "doing", rule: "routed" }).ok).toBe(
      false,
    );
  });

  test("an agent's close done: evidence or relay closes, neither is a looks-done proposal", () => {
    for (const from of ["todo", "doing", "waiting"]) {
      expect(permit(from, "done", "human", "card-close", { reason: "done" })).toEqual(ok);
      expect(permit(from, "done", "agent", "card-close", { reason: "done", ...EVIDENCE })).toEqual(
        ok,
      );
      expect(permit(from, "done", "agent", "card-close", { reason: "done", ...RELAY })).toEqual(ok);
      expect(permit(from, "done", "agent", "card-close", { reason: "done" })).toEqual(
        refused("looks-done"),
      );
      expect(permit(from, "done", "model", "card-close", { reason: "done", ...EVIDENCE })).toEqual(
        refused("looks-done"),
      );
      expect(
        permit(from, "done", "rule", "card-close", { reason: "done", rule: "expiry" }).ok,
      ).toBe(false);
    }
  });

  test("cancel, dismiss, supersede, merge and defer need relay from an agent", () => {
    const into = ulidAt(T0 + 9);
    const rules = { ...RULES, into: { state: "todo" } } as PermitRules;
    for (const reason of ["cancelled", "dismissed", "superseded", "merged"]) {
      const body = reason === "superseded" || reason === "merged" ? { reason, into } : { reason };
      expect(permit("doing", reason, "human", "card-close", body, rules)).toEqual(ok);
      expect(permit("doing", reason, "agent", "card-close", body, rules)).toEqual(
        refused("needs-relay"),
      );
      expect(permit("doing", reason, "agent", "card-close", { ...body, ...RELAY }, rules)).toEqual(
        ok,
      );
      expect(permit("doing", reason, "model", "card-close", body, rules).ok).toBe(false);
    }
    const defer = { until: "2026-12-01" };
    expect(permit("todo", "deferred", "human", "card-defer", defer)).toEqual(ok);
    expect(permit("todo", "deferred", "agent", "card-defer", defer)).toEqual(
      refused("needs-relay"),
    );
    expect(permit("todo", "deferred", "agent", "card-defer", { ...defer, ...RELAY })).toEqual(ok);
  });

  test("a parent with an open child cannot be closed", () => {
    const rules = { ...RULES, openChildren: ["c-0000child"] } as PermitRules;
    expect(permit("todo", "done", "human", "card-close", { reason: "done" }, rules)).toEqual(
      refused("open-children"),
    );
  });
});

describe("reopen", () => {
  test("from Done or a history state: human yes, agent with relay, model no", () => {
    for (const from of [
      "done",
      "cancelled",
      "dismissed",
      "superseded",
      "merged",
      "deferred",
      "expired",
    ]) {
      expect(permit(from, "todo", "human", "card-reopen")).toEqual(ok);
      expect(permit(from, "todo", "agent", "card-reopen")).toEqual(refused("needs-relay"));
      expect(permit(from, "todo", "agent", "card-reopen", RELAY)).toEqual(ok);
      expect(permit(from, "todo", "model", "card-reopen", RELAY).ok).toBe(false);
    }
    expect(permit("todo", "todo", "human", "card-reopen").ok).toBe(false);
  });
});

describe("edits", () => {
  test("title, due, parent and project: human yes, agent with relay", () => {
    for (const field of [
      { title: "Renew both policies" },
      { due: "2026-12-01" },
      { parent: ulidAt(T0 + 7) },
      { project: "app", project_via: "explicit" },
    ]) {
      expect(permit("todo", "todo", "human", "card-edit", field)).toEqual(ok);
      expect(permit("todo", "todo", "agent", "card-edit", field)).toEqual(refused("needs-relay"));
      expect(permit("todo", "todo", "agent", "card-edit", { ...field, ...RELAY })).toEqual(ok);
      expect(permit("todo", "todo", "model", "card-edit", field).ok).toBe(false);
    }
    expect(permit("done", "done", "human", "card-edit", { title: "x" }).ok).toBe(false);
  });

  test("waiting and topic: human and agent yes", () => {
    const topic = { topic: ulidAt(T0 + 8) };
    for (const actor of ["human", "agent"] as const) {
      expect(permit("waiting", "waiting", actor, "card-edit", { waiting_for: "the bank" })).toEqual(
        ok,
      );
      expect(permit("waiting", "waiting", actor, "card-edit", { waiting_on: "user" })).toEqual(ok);
      expect(permit("todo", "todo", actor, "card-edit", topic)).toEqual(ok);
    }
  });

  test("a model's topic edit needs rule routed; the rule never replaces a topic", () => {
    const topic = { topic: ulidAt(T0 + 8) };
    const active = { ...RULES, topicStatus: "active", currentTopic: null } as PermitRules;
    expect(permit("todo", "todo", "model", "card-edit", topic, active).ok).toBe(false);
    expect(
      permit("todo", "todo", "rule", "card-edit", { ...topic, rule: "routed" }, active),
    ).toEqual(ok);
    const replacing = { ...active, currentTopic: ulidAt(T0 + 6) } as PermitRules;
    expect(
      permit("todo", "todo", "rule", "card-edit", { ...topic, rule: "routed" }, replacing).ok,
    ).toBe(false);
    const closed = { ...RULES, topicStatus: "closed", currentTopic: null } as PermitRules;
    expect(
      permit("todo", "todo", "rule", "card-edit", { ...topic, rule: "routed" }, closed).ok,
    ).toBe(false);
    const missing = { ...RULES, topicStatus: null, currentTopic: null } as PermitRules;
    expect(
      permit("todo", "todo", "rule", "card-edit", { ...topic, rule: "routed" }, missing).ok,
    ).toBe(false);
  });

  test("a rule the first version does not have is refused", () => {
    expect(permit("inbox", "todo", "rule", "card-move", { to: "todo", rule: "clustered" })).toEqual(
      refused("unknown-rule"),
    );
  });

  test("a parent edit onto a closed card or forming a grandchild is refused", () => {
    const parent = { parent: ulidAt(T0 + 7) };
    const closed = { ...RULES, parent: { state: "cancelled", hasParent: false } } as PermitRules;
    expect(permit("todo", "todo", "human", "card-edit", parent, closed)).toEqual(
      refused("parent-closed"),
    );
    const grand = { ...RULES, parent: { state: "todo", hasParent: true } } as PermitRules;
    expect(permit("todo", "todo", "human", "card-edit", parent, grand)).toEqual(
      refused("grandchild"),
    );
    const hasChildren = {
      ...RULES,
      parent: { state: "todo", hasParent: false },
      hasChildren: true,
    } as PermitRules;
    expect(permit("todo", "todo", "human", "card-edit", parent, hasChildren)).toEqual(
      refused("grandchild"),
    );
  });
});

describe("additive records", () => {
  test("evidence, notes, claims, proposals and acks", () => {
    const evidence = { evidence: [evidenceEntry()] };
    for (const from of ["inbox", "todo", "done"]) {
      expect(permit(from, from, "human", "card-evidence", evidence)).toEqual(ok);
      expect(permit(from, from, "agent", "card-evidence", evidence)).toEqual(ok);
      expect(permit(from, from, "model", "card-evidence", evidence)).toEqual(ok);
      expect(permit(from, from, "model", "card-proposal", { proposal: "quiet" })).toEqual(ok);
      expect(permit(from, from, "agent", "card-note", { progress: "half" })).toEqual(ok);
      expect(permit(from, from, "model", "card-note", { progress: "half" }).ok).toBe(false);
    }
    const ack = { proposal: ulidAt(T0 + 5) };
    expect(permit("todo", "todo", "agent", "card-ack", ack)).toEqual(ok);
    expect(permit("inbox", "inbox", "agent", "card-ack", ack)).toEqual(refused("needs-relay"));
    expect(permit("inbox", "inbox", "agent", "card-ack", { ...ack, ...RELAY })).toEqual(ok);
    expect(permit("inbox", "inbox", "human", "card-ack", ack)).toEqual(ok);
    expect(permit("todo", "todo", "model", "card-ack", ack).ok).toBe(false);
  });
});

const entries = (overrides: Record<string, unknown>) => [evidenceEntry(overrides)];
const withEvidence = (map: ReadonlyMap<string, unknown>) =>
  ({ ...RULES, evidence: map }) as unknown as PermitRules;

describe("rule records", () => {
  test("expiry before and after the threshold, from Inbox only", () => {
    const body = { rule: "expiry" };
    const last = T0 - 30 * DAY;
    const at = (ms: number) => ({ ...RULES, atMs: ms, lastRecordMs: last }) as PermitRules;
    expect(permit("inbox", "expired", "rule", "card-expire", body, at(T0)).ok).toBe(false);
    expect(permit("inbox", "expired", "rule", "card-expire", body, at(T0 + 1))).toEqual(ok);
    expect(permit("inbox", "expired", "rule", "card-expire", body, at(T0 + DAY))).toEqual(ok);
    const short = { ...at(T0 + 1), inboxExpiryDays: 40 } as PermitRules;
    expect(permit("inbox", "expired", "rule", "card-expire", body, short).ok).toBe(false);
    expect(permit("todo", "expired", "rule", "card-expire", body, at(T0 + DAY)).ok).toBe(false);
    expect(permit("inbox", "expired", "human", "card-expire", {}, at(T0 + DAY)).ok).toBe(false);
  });

  test("corroboration: two checked user quotes of different known lineage roots", () => {
    const a = ulidAt(T0 + 11);
    const b = ulidAt(T0 + 12);
    const evidence = (x: Record<string, unknown>, y: Record<string, unknown>) =>
      new Map([
        [a, entries({ lineage_root: "root-a", ...x })],
        [b, entries({ lineage_root: "root-b", ...y })],
      ]);
    const move = { to: "todo", rule: "corroborated", references: [a, b] };

    expect(
      permit("inbox", "todo", "rule", "card-move", move, withEvidence(evidence({}, {}))),
    ).toEqual(ok);
    const cases: Array<[string, ReadonlyMap<string, unknown>]> = [
      ["missing", new Map([[a, entries({ lineage_root: "root-a" })]])],
      ["unchecked", evidence({ checked: false }, {})],
      ["assistant", evidence({}, { role: "assistant" })],
      ["tool", evidence({ role: "tool" }, {})],
      ["generated", evidence({}, { generated: true })],
      ["one root", evidence({ lineage_root: "root-b" }, {})],
      ["unknown root", evidence({ lineage_root: "unknown" }, {})],
    ];
    for (const [name, map] of cases) {
      expect({
        name,
        verdict: permit("inbox", "todo", "rule", "card-move", move, withEvidence(map)),
      }).toEqual({
        name,
        verdict: refused("corroboration-not-held"),
      });
    }
    expect(
      permit(
        "inbox",
        "doing",
        "rule",
        "card-move",
        { ...move, to: "doing" },
        withEvidence(evidence({}, {})),
      ).ok,
    ).toBe(false);
    expect(
      permit(
        "inbox",
        "todo",
        "rule",
        "card-move",
        { ...move, references: [a] },
        withEvidence(evidence({}, {})),
      ),
    ).toEqual(refused("corroboration-not-held"));
  });
});

/** A record of a checked user quote of `root` beside an assistant, a relayed and an unknown-root entry. */
const mixed = (root: string) => [
  evidenceEntry({ lineage_root: root, role: "assistant" }),
  evidenceEntry({ lineage_root: root }),
  evidenceEntry({ lineage_root: root, checked: false, span: null }),
  evidenceEntry({ lineage_root: "unknown" }),
];

describe("corroboration counts a record by its entries (review of WP8, finding 10)", () => {
  test("a checked user quote of a known root counts beside other entries; other entries alone do not", () => {
    const a = ulidAt(T0 + 21);
    const b = ulidAt(T0 + 22);
    const move = { to: "todo", rule: "corroborated", references: [a, b] };
    const verdict = (second: unknown) =>
      permit(
        "inbox",
        "todo",
        "rule",
        "card-move",
        move,
        withEvidence(
          new Map([
            [a, mixed("root-a")],
            [b, second],
          ]),
        ),
      );
    expect(verdict(mixed("root-b"))).toEqual(ok);
    expect(verdict(mixed("root-a"))).toEqual(refused("corroboration-not-held"));
    expect(
      verdict([
        evidenceEntry({ lineage_root: "root-b", role: "assistant" }),
        evidenceEntry({ lineage_root: "root-b", checked: false, span: null }),
        evidenceEntry({ lineage_root: "root-b", generated: true }),
      ]),
    ).toEqual(refused("corroboration-not-held"));
  });
});

describe("undo", () => {
  test("an agent's undo of its own relayed cancellation without new relay is a reopen and is refused", () => {
    const undone = { kind: "card-close", authority: "agent" } as const;
    const rules = { ...RULES, undone } as PermitRules;
    expect(
      permit("cancelled", "todo", "agent", "board-undo", { target: ulidAt(T0 + 3) }, rules),
    ).toEqual(refused("needs-relay"));
    expect(
      permit(
        "cancelled",
        "todo",
        "agent",
        "board-undo",
        { target: ulidAt(T0 + 3), ...RELAY },
        rules,
      ),
    ).toEqual(ok);
  });

  test("an undo by a weaker authority is refused", () => {
    const rules = { ...RULES, undone: { kind: "card-move", authority: "human" } } as PermitRules;
    expect(
      permit("doing", "todo", "agent", "board-undo", { target: ulidAt(T0 + 3) }, rules),
    ).toEqual(refused("weaker-authority"));
    expect(
      permit("doing", "todo", "human", "board-undo", { target: ulidAt(T0 + 3) }, rules),
    ).toEqual(ok);
  });

  test("an undo that takes a card out of Inbox is an acceptance", () => {
    const rules = { ...RULES, undone: { kind: "card-expire", authority: "model" } } as PermitRules;
    expect(
      permit("expired", "inbox", "agent", "board-undo", { target: ulidAt(T0 + 3) }, rules),
    ).toEqual(refused("needs-relay"));
    const accept = { ...RULES, undone: { kind: "board-undo", authority: "agent" } } as PermitRules;
    expect(
      permit("inbox", "todo", "agent", "board-undo", { target: ulidAt(T0 + 3) }, accept),
    ).toEqual(refused("needs-relay"));
  });
});

describe("the source state decides", () => {
  test("a cancel judged from To do is permitted; the same cancel judged from Done is not", () => {
    const body = { reason: "cancelled", ...RELAY };
    expect(permit("todo", "cancelled", "agent", "card-close", body)).toEqual(ok);
    expect(permit("done", "cancelled", "agent", "card-close", body).ok).toBe(false);
    expect(permit("done", "cancelled", "human", "card-close", { reason: "cancelled" }).ok).toBe(
      false,
    );
  });
});

describe("projected items", () => {
  test("placement, receipt and completion grounds: human and agent", () => {
    const identity = "pledge:renew-policy";
    for (const actor of ["human", "agent"] as const) {
      expect(
        permit("projected", "doing", actor, "board-placement", { identity, column: "doing" }),
      ).toEqual(ok);
      expect(
        permit("projected", "projected", actor, "board-receipt", { identity, retry: "k/on-board" }),
      ).toEqual(ok);
      expect(
        permit("projected", "projected", actor, "board-done", {
          identity,
          actor: "human",
          ...EVIDENCE,
        }),
      ).toEqual(ok);
    }
    expect(
      permit("projected", "doing", "model", "board-placement", { identity, column: "doing" }).ok,
    ).toBe(false);
  });
});

/**
 * The rule for observed work (spec board-observed-work "The rule has a
 * narrow permission", "A card another hand moved is left alone"): whose
 * card it is and whose move was the last come from the fold.
 */
describe("the rule for observed work", () => {
  const STATES: ReadonlyArray<BoardSourceState> = [
    "nothing",
    "projected",
    ...BOARD_COLUMNS,
    ...BOARD_HISTORY_STATES,
  ];
  const OWN = { own: true, otherHand: false, noted: true };
  const permit = (
    from: BoardSourceState,
    to: BoardSourceState,
    ask: Ask,
    observedCard: NonNullable<PermitRules["observedCard"]> | null = OWN,
  ) =>
    permitTransition({
      from,
      to,
      actor: "rule",
      record: { kind: ask.kind, body: { card: CARD, ...ask.body } },
      rules: { atMs: T0, ...(observedCard === null ? {} : { observedCard }) },
    });

  test("creates a request in Doing with a checked quote, and nothing else", () => {
    const allowed: string[] = [];
    for (const to of STATES) {
      for (const origin of ORIGIN_KINDS) {
        const body = observedCreate(CARD, { column: to, origin });
        if (permit("nothing", to, { kind: "card-create", body }, null).ok) {
          allowed.push(`${origin} in ${to}`);
        }
      }
    }
    expect(allowed).toEqual(["request in doing"]);
  });

  test("a quote that is not checked, generated or not the user's makes no card", () => {
    for (const evidence of [
      [evidenceEntry({ checked: false })],
      [evidenceEntry({ generated: true })],
      [evidenceEntry({ role: "assistant" })],
      [evidenceEntry(), evidenceEntry({ checked: false })],
      [],
    ]) {
      const body = observedCreate(CARD, { evidence });
      expect(permit("nothing", "doing", { kind: "card-create", body }, null).ok).toBe(false);
    }
  });

  test("its card is nobody's child: a child would hold another card open", () => {
    const body = observedCreate(CARD, { parent: ulidAt(T0 + 5) });
    const parent = { state: "todo", hasParent: false } as const;
    expect(
      permitTransition({
        from: "nothing",
        to: "doing",
        actor: "rule",
        record: { kind: "card-create", body },
        rules: { parent },
      }).ok,
    ).toBe(false);
  });

  test("moves its own card between Doing and To do, and closes it as done, from no other state", () => {
    const allowed: string[] = [];
    for (const from of STATES) {
      for (const to of STATES) {
        if (permit(from, to, { kind: "card-move", body: { ...RULE, to } }).ok) {
          allowed.push(`move ${from} ${to}`);
        }
      }
      for (const reason of CLOSE_REASONS) {
        const body = { ...RULE_DONE.body, reason };
        if (permit(from, reason, { kind: "card-close", body }).ok) {
          allowed.push(`close ${from} ${reason}`);
        }
      }
    }
    expect(allowed.toSorted()).toEqual([
      "close doing done",
      "close todo done",
      "move doing todo",
      "move todo doing",
    ]);
  });

  test("a move to To do needs the note of what is open, a close needs evidence", () => {
    expect(permit("doing", "todo", RULE_TO_TODO, { ...OWN, noted: false })).toEqual({
      ok: false,
      reason: "needs-note",
    });
    expect(permit("todo", "doing", RULE_TO_DOING, { ...OWN, noted: false }).ok).toBe(true);
    for (const evidence of [undefined, "", "  "]) {
      const body = { ...RULE_DONE.body, evidence, relay: "close it" };
      expect(permit("doing", "done", { kind: "card-close", body })).toEqual({
        ok: false,
        reason: "not-permitted",
      });
    }
  });

  test("every kind is refused on a foreign card and on one another hand moved", () => {
    let tried = 0;
    for (const kind of BOARD_RECORD_KINDS) {
      for (const from of STATES) {
        for (const to of STATES) {
          for (const [card, reason] of [
            [undefined, null],
            [{ ...OWN, own: false }, null],
            [{ ...OWN, otherHand: true }, "other-hand"],
          ] as const) {
            if (kind === "card-create" && card === undefined) continue;
            const quotes = kind === "card-create" || kind === "card-evidence";
            const body = {
              ...observedCreate(CARD),
              ...RULE_NOTE.body,
              ...RULE_DONE.body,
              ...(quotes ? { evidence: [evidenceEntry()] } : {}),
              to,
            };
            const verdict = permitTransition({
              from,
              to,
              actor: "rule",
              record: { kind, body },
              rules: { proposalHeld: true, ...(card === undefined ? {} : { observedCard: card }) },
            });
            tried += 1;
            expect({ kind, from, to, card, ok: verdict.ok }).toEqual({
              kind,
              from,
              to,
              card,
              ok: false,
            });
            if (reason !== null && kind === "card-note" && from === "doing" && !verdict.ok) {
              expect(verdict.reason).toBe(reason);
            }
          }
        }
      }
    }
    expect(tried).toBeGreaterThan(5000);
  });

  test("on its own card it writes no other kind than move, close and note", () => {
    const allowed = BOARD_RECORD_KINDS.filter((kind) =>
      STATES.some((from) =>
        STATES.some(
          (to) =>
            permit(from, to, {
              kind,
              body: { ...RULE_NOTE.body, ...RULE_DONE.body, topic: CARD, proposal: CARD },
            }).ok,
        ),
      ),
    );
    expect([...allowed].toSorted()).toEqual(["card-close", "card-move", "card-note"]);
  });
});
