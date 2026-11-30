/**
 * The record bodies of the pulse board (design D2): each kind accepts
 * its body and refuses a missing or mistyped field (a close's `sees` may be absent); a field the validator
 * does not name (`vault_id`, which the appender adds) is ignored.
 */
import { describe, expect, test } from "bun:test";

import { PULSE_RECORD_KINDS } from "../../../src/core/pulse/constants.ts";
import { pulseBodyRejection } from "../../../src/core/pulse/records.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";

const A = newUlid();
const B = newUlid();

/** A valid body of every kind. */
const VALID: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "pulse-slot": { ref: A, slot: 1, replaces: null, authority: "agent" },
  "pulse-item": {
    ref: A,
    claim: B,
    n: 1,
    project: "alpha",
    kind: "question",
    summary: "Which schema?",
    details: null,
    waiting: "blocked",
    meanwhile: null,
    deadline: null,
    key: null,
    session: null,
    authority: "agent",
  },
  "pulse-number": { item: A, claim: B, n: 2, authority: "agent" },
  "pulse-edit": { item: A, fields: { summary: "new" }, authority: "agent" },
  "pulse-state": {
    ref: A,
    item: B,
    round: 1,
    state: "done",
    answer: null,
    keep_until: null,
    checkpoint: null,
    authority: "human",
  },
  "pulse-answer": { item: A, text: "use B", authority: "human" },
  "pulse-reopen": {
    item: A,
    closes: B,
    reason: "a second case",
    waiting: null,
    meanwhile: null,
    authority: "agent",
  },
  "pulse-lines": { project: "alpha", now: "x", recent: [], next: ["d"], authority: "agent" },
  "pulse-checkpoint": { project: "alpha", label: "release 3", authority: "agent" },
  "pulse-archive": { item: A, round: 1, reason: "retention", authority: "agent" },
};

/** For each kind, fields whose removal or wrong type the validator refuses. */
const MISTYPED: Readonly<Record<string, ReadonlyArray<readonly [string, unknown]>>> = {
  "pulse-slot": [
    ["ref", "x"],
    ["slot", 0],
    ["slot", 1.5],
    ["replaces", "x"],
    ["authority", "owner"],
  ],
  "pulse-item": [
    ["ref", 5],
    ["claim", "x"],
    ["n", 0],
    ["project", "Alpha"],
    ["kind", "todo"],
    ["summary", 5],
    ["details", 5],
    ["waiting", "paused"],
    ["meanwhile", 5],
    ["deadline", "2026-02-30"],
    ["key", "A_B"],
    ["session", 5],
    ["authority", "model"],
  ],
  "pulse-number": [
    ["item", "x"],
    ["claim", null],
    ["n", "1"],
  ],
  "pulse-edit": [
    ["item", "x"],
    ["fields", "summary"],
    ["fields", {}],
    ["fields", { summary: 5 }],
    ["fields", { kind: "todo" }],
    ["fields", { summary: null }],
  ],
  "pulse-state": [
    ["ref", "x"],
    ["item", null],
    ["round", 0],
    ["state", "open"],
    ["answer", 5],
    ["keep_until", "2026-2-1"],
    ["checkpoint", 5],
  ],
  "pulse-answer": [
    ["item", "x"],
    ["text", 5],
    ["authority", "agent"],
  ],
  "pulse-reopen": [
    ["item", "x"],
    ["closes", "x"],
    ["reason", null],
    ["waiting", "paused"],
    ["meanwhile", 5],
  ],
  "pulse-lines": [
    ["project", "Alpha Tools"],
    ["now", 5],
    ["recent", "a"],
    ["recent", ["a", "b", "c", "d"]],
    ["next", [5]],
  ],
  "pulse-checkpoint": [
    ["project", ""],
    ["label", null],
  ],
  "pulse-archive": [
    ["item", "x"],
    ["round", -1],
    ["reason", "expired"],
  ],
};

describe("pulse record bodies", () => {
  test("every kind has a valid body here", () => {
    expect(Object.keys(VALID).toSorted()).toEqual([...PULSE_RECORD_KINDS].toSorted());
  });

  test.each([...PULSE_RECORD_KINDS])("%s accepts its body", (kind) => {
    expect(pulseBodyRejection(kind, VALID[kind]!)).toBeNull();
  });

  test.each([...PULSE_RECORD_KINDS])("%s ignores fields it does not name", (kind) => {
    expect(pulseBodyRejection(kind, { ...VALID[kind]!, vault_id: "v", extra: [1] })).toBeNull();
  });

  test.each([...PULSE_RECORD_KINDS])("%s refuses a body without its authority", (kind) => {
    const { authority: _drop, ...rest } = VALID[kind]!;
    expect(pulseBodyRejection(kind, rest)).not.toBeNull();
  });

  for (const kind of PULSE_RECORD_KINDS) {
    test.each(MISTYPED[kind]!.map(([field, value]) => [field, JSON.stringify(value), value]))(
      `${kind} refuses %s = %s`,
      (field, _shown, value) => {
        expect(pulseBodyRejection(kind, { ...VALID[kind]!, [field]: value })).not.toBeNull();
      },
    );

    test.each(MISTYPED[kind]!.map(([field]) => field).filter((f, i, all) => all.indexOf(f) === i))(
      `${kind} refuses a body without %s`,
      (field) => {
        const body: Record<string, unknown> = { ...VALID[kind]! };
        delete body[field];
        expect(pulseBodyRejection(kind, body)).not.toBeNull();
      },
    );
  }

  test("an archive's closes is a ULID or null, and a body without it reads as null", () => {
    for (const closes of [newUlid(), null]) {
      expect(
        pulseBodyRejection("pulse-archive", { ...VALID["pulse-archive"]!, closes }),
      ).toBeNull();
    }
    for (const closes of ["not-a-ulid", 5, ""]) {
      expect(pulseBodyRejection("pulse-archive", { ...VALID["pulse-archive"]!, closes })).toBe(
        "closes is invalid",
      );
    }
  });

  test("a close's sees is a ULID or null, and a body without it reads as null", () => {
    const body = VALID["pulse-state"]!;
    for (const sees of [newUlid(), null]) {
      expect(pulseBodyRejection("pulse-state", { ...body, sees })).toBeNull();
    }
    for (const sees of ["not-a-ulid", 5, ""]) {
      expect(pulseBodyRejection("pulse-state", { ...body, sees })).toBe("sees is invalid");
    }
  });

  test("an unknown kind is refused", () => {
    expect(pulseBodyRejection("pulse-bogus", {})).not.toBeNull();
  });

  test.each(["pulse-slot", "pulse-item", "pulse-state"])("%s requires a ULID ref", (kind) => {
    expect(pulseBodyRejection(kind, { ...VALID[kind]!, ref: "not-a-ulid" })).not.toBeNull();
    const body: Record<string, unknown> = { ...VALID[kind]! };
    delete body["ref"];
    expect(pulseBodyRejection(kind, body)).not.toBeNull();
  });

  test.each(["pulse-item", "pulse-lines", "pulse-checkpoint"])(
    "the project of %s is a group key",
    (kind) => {
      expect(pulseBodyRejection(kind, { ...VALID[kind]!, project: "beta-tools" })).toBeNull();
      expect(pulseBodyRejection(kind, { ...VALID[kind]!, project: "été" })).toBeNull();
      expect(pulseBodyRejection(kind, { ...VALID[kind]!, project: "Beta Tools" })).not.toBeNull();
      expect(pulseBodyRejection(kind, { ...VALID[kind]!, project: "-beta" })).not.toBeNull();
      expect(pulseBodyRejection(kind, { ...VALID[kind]!, project: 5 })).not.toBeNull();
    },
  );

  test.each(["question", "approval", "action"])("a %s item requires waiting", (itemKind) => {
    const item = { ...VALID["pulse-item"]!, kind: itemKind };
    expect(pulseBodyRejection("pulse-item", item)).toBeNull();
    expect(pulseBodyRejection("pulse-item", { ...item, waiting: null })).not.toBeNull();
  });

  test("a notice refuses waiting and meanwhile", () => {
    const notice = { ...VALID["pulse-item"]!, kind: "notice", waiting: null };
    expect(pulseBodyRejection("pulse-item", notice)).toBeNull();
    expect(pulseBodyRejection("pulse-item", { ...notice, waiting: "blocked" })).not.toBeNull();
    expect(pulseBodyRejection("pulse-item", { ...notice, meanwhile: "x" })).not.toBeNull();
  });

  test("continuing requires meanwhile", () => {
    const item = { ...VALID["pulse-item"]!, waiting: "continuing" };
    expect(pulseBodyRejection("pulse-item", item)).not.toBeNull();
    expect(pulseBodyRejection("pulse-item", { ...item, meanwhile: "tests" })).toBeNull();
  });

  test("an edit may clear details, deadline, meanwhile and waiting", () => {
    for (const field of ["details", "deadline", "meanwhile", "waiting"]) {
      const body = { ...VALID["pulse-edit"]!, fields: { [field]: null } };
      expect(pulseBodyRejection("pulse-edit", body)).toBeNull();
    }
  });

  test("a lost claim names the claim it replaces", () => {
    const body = { ...VALID["pulse-slot"]!, slot: 3, replaces: B };
    expect(pulseBodyRejection("pulse-slot", body)).toBeNull();
  });

  test("work lines take at most three recent and next lines", () => {
    const body = { ...VALID["pulse-lines"]!, now: null, recent: ["a", "b", "c"], next: [] };
    expect(pulseBodyRejection("pulse-lines", body)).toBeNull();
  });
});
