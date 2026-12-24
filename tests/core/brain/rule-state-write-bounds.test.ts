/**
 * The bounds of the state record a private write of a rule adds to
 * `shared` (`brain/rule-state-place.ts`), on a store shaped like a
 * long-lived brain:
 *
 *  - a rule the owner marked private adds nothing to `shared`, whatever
 *    the write's shape: a removal, a partial set without the mark, or a
 *    shared version that carries the mark itself;
 *  - a rule only `private` holds now, which reuses the id of a rule
 *    forgotten in `private`, adds nothing to `shared`;
 *  - the owner's own change reaches `shared` at the owner's authority,
 *    also when the values there are already equal;
 *  - a change of a time alone, without the status, reaches `shared`, and
 *    so does a time the owner's write puts in its own record;
 *  - a state record written on one machine never brings back a rule
 *    another machine forgot in `shared` meanwhile.
 */

import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";

import { preferencePath } from "../../../src/core/brain/paths.ts";
import { moveToRetired, preferenceStoreRecords } from "../../../src/core/rules/preference.ts";
import { withRuleState } from "../../../src/core/rules/rule-state-place.ts";
import { removeFile } from "../../../src/core/sources/source-cleanup.ts";
import { appendRecords, type AppendInput } from "../../../src/core/store/appender.ts";
import type { DualWriteRecord } from "../../../src/core/store/dual-write.ts";
import { foldPreferences } from "../../../src/core/store/fold-preferences.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { cloneStore, records, syncInto } from "../repairs/helpers.ts";

let env: StoreEnv;
let store: StoreHandle;

beforeEach(() => {
  env = makeStoreEnv("o2b-rule-state-bounds-", { legacyTree: false, dualWrite: false });
  store = openStore({ root: env.storeRoot, device: "dev-a" });
});

afterEach(() => {
  env.cleanup();
});

type Partition = "shared" | "private";

const CREATED = "2026-11-01T09:00:00.000Z";

function fields(principle: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    topic: "working-style",
    principle,
    created_at: CREATED,
    unconfirmed_until: "2026-11-08T09:00:00.000Z",
    status: "confirmed",
    confirmed_at: "2026-11-02T09:00:00.000Z",
    evidenced_by: [],
    ...extra,
  };
}

function set(
  partition: Partition,
  preference: string,
  body: Record<string, unknown>,
  authority = "agent",
): AppendInput {
  return {
    partition,
    stream: "events",
    kind: "preference-set",
    agent: "dream",
    body: { authority, preference, fields: body },
  };
}

function remove(partition: Partition, preference: string, authority = "agent"): AppendInput {
  return {
    partition,
    stream: "events",
    kind: "preference-remove",
    agent: "dream",
    body: { authority, preference },
  };
}

/** A rule as a long-lived brain holds it: its shared version, then private history. */
function rule(id: string, principle: string, extra: Record<string, unknown> = {}): AppendInput[] {
  return [
    set("shared", id, fields(principle, extra)),
    set("private", id, fields(principle, extra)),
    set("private", id, fields(principle, extra)),
  ];
}

/** A write of rule `id` whose partition verdict is private. */
function privateWrite(
  kind: "preference-set" | "preference-remove",
  id: string,
  body: Record<string, unknown>,
): DualWriteRecord {
  return { stream: "events", kind, private: true, body: { preference: id, ...body } };
}

/** The records `withRuleState` adds for `shared`. */
function added(id: string, write: ReadonlyArray<DualWriteRecord>): DualWriteRecord[] {
  return withRuleState(id, write).filter((r) => r.located !== undefined);
}

const sharedOf = (id: string) =>
  records(store, "shared").filter((r) => r.body["preference"] === id);

test("a rule marked private adds no tombstone to shared when it is forgotten", () => {
  appendRecords(store, rule("pref-ask", "Ask before widening the scope of a task."));
  // Marked at the agent's authority, so the agent's forget below wins.
  appendRecords(store, [set("private", "pref-ask", { visibility: "private" })]);
  const before = sharedOf("pref-ask").length;
  expect(removeFile(env.vault, "Brain/preferences/pref-ask.md", SNAPSHOT_GATE)).toBe(true);
  expect(sharedOf("pref-ask")).toHaveLength(before);
  expect(
    added("pref-ask", [privateWrite("preference-remove", "pref-ask", { authority: "agent" })]),
  ).toEqual([]);
});

test("a rule marked private adds nothing to shared on a partial write that leaves the mark out", () => {
  appendRecords(store, rule("pref-ask", "Ask before widening the scope of a task."));
  appendRecords(store, [set("private", "pref-ask", { visibility: "private" }, "human")]);
  expect(
    added("pref-ask", [
      privateWrite("preference-set", "pref-ask", {
        authority: "agent",
        fields: { status: "retired", retired_at: "2026-12-10T09:00:00.000Z" },
      }),
    ]),
  ).toEqual([]);
});

test("a rule whose shared version carries the private mark adds nothing to shared", () => {
  appendRecords(
    store,
    rule("pref-ask", "Ask before widening the scope of a task.", { visibility: "private" }),
  );
  expect(
    added("pref-ask", [
      privateWrite("preference-set", "pref-ask", {
        authority: "agent",
        fields: { status: "retired", retired_at: "2026-12-10T09:00:00.000Z" },
      }),
    ]),
  ).toEqual([]);
});

test("a private-only rule that reuses the id of a rule forgotten in private adds nothing to shared", () => {
  appendRecords(store, [set("shared", "pref-one", fields("Use the old words."))]);
  appendRecords(store, [remove("private", "pref-one")]);
  const created = privateWrite("preference-set", "pref-one", {
    authority: "agent",
    fields: fields("Keep the secret plan to yourself.", {
      status: "unconfirmed",
      confirmed_at: null,
    }),
  });
  // While the id is forgotten, the new rule's first write.
  expect(added("pref-one", [created])).toEqual([]);
  // Once it exists in private, every later change of it.
  appendRecords(store, [
    set(
      "private",
      "pref-one",
      fields("Keep the secret plan to yourself.", { status: "unconfirmed", confirmed_at: null }),
    ),
  ]);
  expect(
    added("pref-one", [
      privateWrite("preference-set", "pref-one", {
        authority: "agent",
        fields: { status: "confirmed", confirmed_at: "2026-12-10T09:00:00.000Z" },
      }),
    ]),
  ).toEqual([]);
});

test("the owner's retirement reaches shared at the owner's authority, also when shared holds the same values", () => {
  appendRecords(store, rule("pref-numbers", "Number every list in an answer."));
  // An agent retired it where the pages read, on the same day.
  appendRecords(store, [
    set("shared", "pref-numbers", {
      status: "retired",
      retired_at: "2026-12-10T09:00:00.000Z",
    }),
  ]);
  const out = added("pref-numbers", [
    privateWrite("preference-set", "pref-numbers", {
      authority: "human",
      fields: { status: "retired", retired_at: "2026-12-10T09:00:00.000Z" },
    }),
  ]);
  expect(out).toHaveLength(1);
  expect(out[0]!.body["authority"]).toBe("human");
});

test("a time cleared alone, without the status, reaches shared", () => {
  appendRecords(
    store,
    rule("pref-brief", "Answer briefly.", { expiration_date: "2026-07-01T00:00:00.000Z" }),
  );
  const out = added("pref-brief", [
    privateWrite("preference-set", "pref-brief", {
      authority: "agent",
      fields: { expiration_date: null },
    }),
  ]);
  expect(out).toHaveLength(1);
  expect(out[0]!.body["fields"]).toEqual({ expiration_date: null });
});

test("the owner's retirement keeps its time in shared when the status goes to the agent's record", () => {
  appendRecords(store, rule("pref-brief", "Answer briefly."));
  // The owner's write: `status` is a derived field, so it rides the agent
  // record; `retired_at` stays in the owner's own.
  const write = preferenceStoreRecords(
    "pref-brief",
    { ...fields("Answer briefly."), status: "retired", retired_at: "2026-12-10T09:00:00.000Z" },
    "human",
    true,
  )!;
  const shared = write.filter((r) => r.located !== undefined);
  const carried = Object.assign(
    {},
    ...shared.map((r) => (r.body["fields"] as Record<string, unknown> | undefined) ?? {}),
  ) as Record<string, unknown>;
  expect(carried["status"]).toBe("retired");
  expect(carried["retired_at"]).toBe("2026-12-10T09:00:00.000Z");
});

test("a retirement written before another machine's forget reaches it never brings the rule back", () => {
  appendRecords(store, rule("pref-numbers", "Number every list in an answer."));
  const other = cloneStore(store, env.parent, "other", "dev-b");
  // The other machine forgets the rule in shared.
  appendRecords(other, [remove("shared", "pref-numbers")]);
  // This machine retires it before that forget reaches it.
  moveToRetired(env.vault, preferencePath(env.vault, "numbers"), "user-rejected", {
    now: new Date(Date.now() + 5_000),
    retired_by: "[[2026-12-12]]",
    user_rejected_reason: "Not wanted any more.",
  });
  syncInto(store, other);
  const shared = foldPreferences(records(other, "shared")).preferences.get("pref-numbers")!;
  // The state record reached shared, and forgot nothing back into it:
  // no rule there without its words.
  expect(
    records(other, "shared").some(
      (r) => r.body["preference"] === "pref-numbers" && r.body["state_only"] === true,
    ),
  ).toBe(true);
  expect(shared.exists).toBe(false);
  expect(shared.fields["principle"]).toBeUndefined();
});

test("the state record never replaces the record it comes from in the whole store", () => {
  appendRecords(store, rule("pref-numbers", "Number every list in an answer."));
  moveToRetired(env.vault, preferencePath(env.vault, "numbers"), "user-rejected", {
    now: new Date(),
    retired_by: "[[2026-12-12]]",
    user_rejected_reason: "Not wanted any more.",
  });
  const state = records(store, "shared").find(
    (r) => r.body["preference"] === "pref-numbers" && r.body["state_only"] === true,
  )!;
  const whole = foldPreferences([
    ...records(store, "shared"),
    ...records(store, "private"),
  ]).preferences.get("pref-numbers")!;
  const winner = [...records(store, "private")].find((r) => r.id === whole.fieldWinners["status"]);
  expect(winner?.body["preference"]).toBe("pref-numbers");
  expect(whole.fieldWinners["status"]).not.toBe(state.id);
  expect(whole.existenceWinner).not.toBe(state.id);
});

test("a rule whose shared version is marked private adds nothing, also after a private write cleared the mark", () => {
  appendRecords(store, [
    set("shared", "pref-ask", fields("Ask before widening the scope.", { visibility: "private" })),
    set("private", "pref-ask", fields("Ask before widening the scope.", { visibility: null })),
  ]);
  expect(
    added("pref-ask", [
      privateWrite("preference-set", "pref-ask", {
        authority: "agent",
        fields: { status: "retired", retired_at: "2026-12-10T09:00:00.000Z" },
      }),
    ]),
  ).toEqual([]);
});
