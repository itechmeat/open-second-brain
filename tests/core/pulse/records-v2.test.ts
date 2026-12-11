/**
 * The record kinds of the board beside 2.2.0 (design D1, D2, D3, D4, D11,
 * D12; spec `pulse-board` "Updated machines write no 2.2.0 record
 * kind"): each new kind accepts its body and refuses a missing or
 * mistyped field, a field the check does not name is ignored, and the
 * kinds stay apart from the ten kinds 2.2.0 reads: the 2.2.0 fold runs
 * that list's guard before anything else, so it skips every new kind
 * without listing it as rejected.
 */
import { describe, expect, test } from "bun:test";

import { PULSE_RECORD_KINDS, PULSE_V2_RECORD_KINDS } from "../../../src/core/pulse/constants.ts";
import { foldPulse } from "../../../src/core/pulse/fold.ts";
import {
  isPulseRecordKind,
  isPulseV2RecordKind,
  pulseV2BodyRejection,
} from "../../../src/core/pulse/records.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { rec, seededRandom } from "../store/fixtures/fold-records.ts";
import { at, claimAndItem } from "./fixtures/records.ts";

const A = newUlid();
const B = newUlid();
const C = newUlid();

/** A valid body of every new kind. */
const VALID: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "pulse-project": {
    key: "open-second-brain",
    id: A,
    name: "Open Second Brain",
    letters: "o2b",
    origin: "repository",
    authority: "agent",
  },
  "pulse-adopt": { old_key: "my-notes", project_id: A, authority: "agent" },
  "pulse-rename": { project_id: A, letters: "fx", was: "gf", quote: null, authority: "human" },
  "pulse-raise": {
    item: A,
    project_id: B,
    claim: { n: 4 },
    kind: "question",
    summary: "Which schema?",
    details: null,
    waiting: "blocked",
    meanwhile: null,
    deadline: null,
    key: null,
    session: null,
    // The sentence the owner reads for the raise (design D15).
    text: "Need your choice between the two schemas",
    authority: "agent",
  },
  "pulse-transition": {
    item: A,
    op: "closed",
    text: "Done with the second schema.",
    ref: B,
    round: 1,
    answer: null,
    keep_until: null,
    checkpoint: null,
    authority: "agent",
  },
  // A renumber carries no sentence: the fixed one is rendered in the board language (design D15).
  "pulse-renumber": { item: A, claim: { n: 5 }, authority: "agent" },
  "pulse-move": { item: A, project_id: B, claim: { n: 2 }, authority: "human" },
  "pulse-checkpoint-declared": { project_id: A, label: "release 3", authority: "human" },
  "pulse-archive-2": {
    item: A,
    text: "Archived after its retention ended.",
    round: 1,
    reason: "retention",
    closes: B,
    authority: "agent",
  },
  "pulse-lines-session": {
    project_id: A,
    session: "s-1",
    now: "x",
    recent: [],
    next: ["d"],
    authority: "agent",
  },
  "pulse-session-end": { project_id: A, session: "s-1", agent: "agent-1", authority: "agent" },
};

/** For each new kind, fields whose removal or wrong type the check refuses. */
const MISTYPED: Readonly<Record<string, ReadonlyArray<readonly [string, unknown]>>> = {
  "pulse-project": [
    ["key", "Open Second Brain"],
    ["id", "x"],
    ["name", ""],
    ["letters", "q"],
    ["letters", "o"],
    ["letters", "o2bxy"],
    ["letters", "O2B"],
    ["letters", "os4"],
    ["origin", "folder"],
    ["authority", "model"],
  ],
  "pulse-adopt": [
    ["old_key", "My Notes"],
    ["project_id", "x"],
    ["authority", "owner"],
  ],
  "pulse-rename": [
    ["project_id", "outside"],
    ["letters", "q"],
    ["was", "o2b5"],
    ["quote", 5],
    ["authority", "model"],
  ],
  "pulse-raise": [
    ["item", 5],
    ["project_id", "alpha"],
    ["claim", 4],
    ["claim", { n: 0 }],
    ["claim", { n: 1.5 }],
    ["kind", "todo"],
    ["summary", 5],
    ["details", 5],
    ["waiting", "paused"],
    ["meanwhile", 5],
    ["deadline", "2026-02-30"],
    ["key", "A_B"],
    ["session", 5],
    ["text", 5],
    ["text", ""],
    ["text", null],
    ["authority", "model"],
  ],
  "pulse-transition": [
    ["item", "x"],
    ["text", 5],
    ["text", ""],
    ["op", "opened"],
    ["ref", "x"],
    ["round", 0],
    ["answer", 5],
    ["keep_until", "2026-2-1"],
    ["checkpoint", 5],
    ["authority", "model"],
  ],
  "pulse-renumber": [
    ["item", "x"],
    ["claim", { n: "5" }],
    ["claim", null],
    ["authority", "model"],
  ],
  "pulse-move": [
    ["item", "x"],
    ["project_id", "alpha"],
    ["claim", { n: 0 }],
    ["claim", { n: "2" }],
    ["claim", null],
    ["authority", "model"],
  ],
  "pulse-checkpoint-declared": [
    ["project_id", "alpha"],
    ["label", null],
    ["authority", "model"],
  ],
  "pulse-archive-2": [
    ["item", "x"],
    ["text", 5],
    ["text", ""],
    ["round", -1],
    ["reason", "expired"],
    ["closes", "x"],
    ["authority", "model"],
  ],
  "pulse-lines-session": [
    ["project_id", 5],
    ["session", null],
    ["session", ""],
    ["now", 5],
    ["recent", "a"],
    ["recent", ["a", "b", "c", "d"]],
    ["next", [5]],
    ["authority", "model"],
  ],
  "pulse-session-end": [
    ["project_id", "x"],
    ["session", null],
    ["agent", ""],
    ["authority", "model"],
  ],
};

describe("the record kinds beside 2.2.0", () => {
  test("the ten new kinds, apart from the ten 2.2.0 reads", () => {
    expect([...PULSE_V2_RECORD_KINDS].toSorted() as string[]).toEqual(
      Object.keys(VALID).toSorted(),
    );
    // The kinds a 2.2.0 machine folds, exactly as that release listed them.
    expect([...PULSE_RECORD_KINDS]).toEqual([
      "pulse-slot",
      "pulse-item",
      "pulse-number",
      "pulse-edit",
      "pulse-state",
      "pulse-answer",
      "pulse-reopen",
      "pulse-lines",
      "pulse-checkpoint",
      "pulse-archive",
    ]);
    for (const kind of PULSE_V2_RECORD_KINDS) {
      // The guard a 2.2.0 fold runs before anything else: false skips the record silently.
      expect(isPulseRecordKind(kind)).toBe(false);
      expect(isPulseV2RecordKind(kind)).toBe(true);
    }
    for (const kind of PULSE_RECORD_KINDS) expect(isPulseV2RecordKind(kind)).toBe(false);
  });

  test.each([...PULSE_V2_RECORD_KINDS])("%s accepts its body", (kind) => {
    expect(pulseV2BodyRejection(kind, VALID[kind]!)).toBeNull();
  });

  test.each([...PULSE_V2_RECORD_KINDS])("%s ignores fields it does not name", (kind) => {
    expect(pulseV2BodyRejection(kind, { ...VALID[kind]!, vault_id: "v", extra: [1] })).toBeNull();
  });

  test.each([...PULSE_V2_RECORD_KINDS])("%s refuses a body without its authority", (kind) => {
    const { authority: _drop, ...rest } = VALID[kind]!;
    expect(pulseV2BodyRejection(kind, rest)).not.toBeNull();
  });

  for (const kind of PULSE_V2_RECORD_KINDS) {
    test.each(MISTYPED[kind]!.map(([field, value]) => [field, JSON.stringify(value), value]))(
      `${kind} refuses %s = %s`,
      (field, _shown, value) => {
        expect(pulseV2BodyRejection(kind, { ...VALID[kind]!, [field]: value })).not.toBeNull();
      },
    );

    test.each(MISTYPED[kind]!.map(([field]) => field).filter((f, i, all) => all.indexOf(f) === i))(
      `${kind} refuses a body without %s`,
      (field) => {
        const body: Record<string, unknown> = { ...VALID[kind]! };
        delete body[field];
        expect(pulseV2BodyRejection(kind, body)).not.toBeNull();
      },
    );
  }

  test("a 2.2.0 kind is no new kind", () => {
    expect(pulseV2BodyRejection("pulse-item", {})).not.toBeNull();
  });

  test("outside projects is the fixed id outside wherever a project id names the group", () => {
    for (const kind of [
      "pulse-raise",
      "pulse-move",
      "pulse-checkpoint-declared",
      "pulse-lines-session",
    ]) {
      expect(pulseV2BodyRejection(kind, { ...VALID[kind]!, project_id: "outside" })).toBeNull();
    }
    // A rename gives a project letters; outside projects keeps `q`.
    expect(
      pulseV2BodyRejection("pulse-rename", { ...VALID["pulse-rename"]!, project_id: "outside" }),
    ).not.toBeNull();
  });

  test("an adoption names a project or outside projects, exactly one of the two", () => {
    const { project_id: _id, ...bare } = VALID["pulse-adopt"]!;
    expect(pulseV2BodyRejection("pulse-adopt", { ...bare, outside: true })).toBeNull();
    expect(pulseV2BodyRejection("pulse-adopt", { ...bare, outside: false })).not.toBeNull();
    expect(pulseV2BodyRejection("pulse-adopt", bare)).not.toBeNull();
    expect(
      pulseV2BodyRejection("pulse-adopt", { ...VALID["pulse-adopt"]!, outside: true }),
    ).not.toBeNull();
  });

  test("a raise keeps the item rules of 2.2.0", () => {
    const raise = VALID["pulse-raise"]!;
    expect(pulseV2BodyRejection("pulse-raise", { ...raise, waiting: null })).not.toBeNull();
    const notice = { ...raise, kind: "notice", waiting: null };
    expect(pulseV2BodyRejection("pulse-raise", notice)).toBeNull();
    expect(pulseV2BodyRejection("pulse-raise", { ...notice, meanwhile: "x" })).not.toBeNull();
    expect(pulseV2BodyRejection("pulse-raise", { ...raise, waiting: "continuing" })).not.toBeNull();
  });

  test("a raise may name the owner's language as a tag", () => {
    const raise = VALID["pulse-raise"]!;
    expect(pulseV2BodyRejection("pulse-raise", { ...raise, owner_language: "pt-BR" })).toBeNull();
    expect(
      pulseV2BodyRejection("pulse-raise", { ...raise, owner_language: "not a tag" }),
    ).not.toBeNull();
  });

  test("each transition carries the fields of its op", () => {
    const base = { item: A, text: "Changed for the test.", authority: "agent" };
    const valid: Array<Record<string, unknown>> = [
      { ...base, op: "edited", fields: { summary: "new" } },
      { ...base, op: "edited", fields: { details: null } },
      {
        ...base,
        op: "withdrawn",
        ref: B,
        round: 2,
        answer: "no",
        keep_until: null,
        checkpoint: null,
      },
      {
        ...base,
        op: "closed",
        ref: B,
        round: 1,
        answer: null,
        keep_until: null,
        checkpoint: null,
        sees: C,
      },
      {
        ...base,
        op: "reopened",
        closes: B,
        reason: "a second case",
        waiting: null,
        meanwhile: null,
      },
      { ...base, op: "answered", answer: "use B" },
      { ...base, authority: "human", op: "answered", answer: "use B" },
    ];
    for (const body of valid) expect(pulseV2BodyRejection("pulse-transition", body)).toBeNull();
    const refused: Array<Record<string, unknown>> = [
      { ...base, op: "edited", fields: {} },
      { ...base, op: "edited", fields: { summary: null } },
      { ...base, op: "edited" },
      {
        ...base,
        op: "closed",
        ref: B,
        round: 1,
        answer: null,
        keep_until: null,
        checkpoint: null,
        sees: "x",
      },
      { ...base, op: "reopened", closes: B, reason: null, waiting: null, meanwhile: null },
      { ...base, op: "reopened", reason: "x", waiting: null, meanwhile: null },
      { ...base, op: "answered", answer: "" },
      { ...base, op: "answered" },
    ];
    for (const body of refused) {
      expect(pulseV2BodyRejection("pulse-transition", body)).not.toBeNull();
    }
  });
});

describe("the fold beside the new kinds", () => {
  test("rejects none of them; a change of a 2.2.0 item applies to it, and the adoption moves it", () => {
    const old = claimAndItem({ at: at(0), project: "alpha", summary: "kept" });
    const rng = seededRandom(7);
    // One record of each new kind, each naming the 2.2.0 item, its group or the project.
    const named: Record<string, Record<string, unknown>> = {
      ...VALID,
      "pulse-raise": { ...VALID["pulse-raise"]!, item: C, project_id: A },
      "pulse-adopt": { ...VALID["pulse-adopt"]!, old_key: "alpha" },
      // A rename from the letters its project holds: the fold applies it (design D3).
      "pulse-rename": { ...VALID["pulse-rename"]!, was: "o2b" },
      "pulse-transition": { ...VALID["pulse-transition"]!, item: old.item },
      "pulse-renumber": { ...VALID["pulse-renumber"]!, item: old.item, project_id: A },
      "pulse-move": { ...VALID["pulse-move"]!, item: C, project_id: "outside", claim: { n: 1 } },
      "pulse-archive-2": { ...VALID["pulse-archive-2"]!, item: old.item },
    };
    const added = PULSE_V2_RECORD_KINDS.map((kind, i) =>
      rec({
        kind,
        physical: at(10 + i),
        device: "dev-b",
        agent: "agent-2",
        rng,
        body: named[kind]!,
      }),
    );
    const alone = foldPulse(old.records, { now: at(60) });
    const beside = foldPulse([...old.records, ...added], { now: at(60) });
    expect(beside.rejected).toEqual([]);
    const before = alone.items.get(old.item)!;
    const after = beside.items.get(old.item)!;
    // The number and the fields stay; the close and its archive apply as
    // their 2.2.0 kinds would (design D12.1), the adoption binds its group
    // to the project, and the renumber of a 2.2.0 number changes nothing.
    expect([after.number, after.fields.summary, after.displaced]).toEqual([
      before.number,
      before.fields.summary,
      false,
    ]);
    expect([before.state, before.project, before.archived]).toEqual(["open", "alpha", false]);
    expect([after.state, after.project, after.archived]).toEqual([
      "done",
      "open-second-brain",
      true,
    ]);
  });
});
