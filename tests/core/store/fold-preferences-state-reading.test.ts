/**
 * A rule's state read as one thing (`fold-preferences.ts`, "state"): its
 * fields can be held by records of different authorities, so registers
 * read one by one can join two lives of a rule. Pinned here on records as
 * the writers leave them:
 *
 *  - a retirement ends with a later live version at its authority or
 *    above, and with nothing weaker;
 *  - a rule retired again takes its retirement from the record that
 *    retired it, not from the fields an earlier revival cleared;
 *  - an unconfirmed rule has the deadline of the record that made it
 *    unconfirmed;
 *  - the fingerprint machines compare stays the plain registers.
 */
import { describe, expect, test } from "bun:test";

import {
  foldPreferences,
  preferencesFingerprint,
  type PreferenceState,
} from "../../../src/core/store/fold-preferences.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { authored, rec } from "./fixtures/fold-records.ts";

const DAY = 86_400_000;
const T = Date.UTC(2026, 10, 1, 9, 0, 0);
const at = (days: number): string => new Date(T + days * DAY).toISOString();

type Who = "human" | "agent" | "model";

function set(
  days: number,
  authority: Who,
  fields: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): StoreRecord {
  return rec({
    device: "dev-a",
    physical: T + days * DAY,
    kind: "preference-set",
    body: authored(authority, { preference: "pref-tea", fields, ...extra }),
  });
}

/** A rule the owner confirms on the command line: the owner's fields, then the derived ones. */
function confirmedByOwner(days: number, cleared: Record<string, null> = {}): StoreRecord[] {
  return [
    set(days, "human", {
      topic: "tea",
      principle: "Prefer tea",
      created_at: at(days),
      unconfirmed_until: at(days),
      pinned: false,
      ...cleared,
    }),
    set(days + 0.0001, "agent", { status: "confirmed", confirmed_at: at(days) }),
  ];
}

const CLEARED = { retired_at: null, retired_reason: null, retired_by: null } as const;
const COPY_REPAIR = { rule: "rule-states-follow-rules", version: "2.6.4", run: "r1", key: "k1" };

/** A state copy of `original` in `shared`, written later at `physical`. */
function stateCopy(
  physical: number,
  original: StoreRecord,
  fields: Record<string, unknown>,
): StoreRecord {
  return rec({
    device: "dev-a",
    physical: T + physical * DAY,
    kind: "preference-set",
    body: {
      authority: "product",
      preference: "pref-tea",
      fields,
      moved: { authority: "agent", agent: "dream", at: original.hlc, device: "dev-a" },
      repair: { ...COPY_REPAIR, target: "pref:tea" },
    },
  });
}

const retired = (days: number, authority: Who, reason: string): StoreRecord =>
  set(days, authority, {
    status: "retired",
    retired_at: at(days),
    retired_reason: reason,
    retired_by: "[[log]]",
  });

function read(records: ReadonlyArray<StoreRecord>): PreferenceState {
  const state = foldPreferences(records).preferences.get("pref-tea")!;
  // The order records arrive in changes nothing.
  expect(foldPreferences(records.toReversed()).preferences.get("pref-tea")).toEqual(state);
  return state;
}

describe("a retirement ends with a later live version", () => {
  test("the owner's rejection ends with the owner's own confirmation", () => {
    const { fields } = read([
      ...confirmedByOwner(0),
      retired(1, "human", "user-rejected"),
      ...confirmedByOwner(2, CLEARED),
    ]);
    expect(fields["status"]).toBe("confirmed");
    expect(fields["confirmed_at"]).toBe(at(2));
    expect(fields["retired_at"]).toBeNull();
  });

  test("a line deleted from a rules page, which writes no retired_at, ends the same way", () => {
    const { fields } = read([
      ...confirmedByOwner(0),
      set(1, "human", { status: "retired" }),
      ...confirmedByOwner(2),
    ]);
    expect(fields["status"]).toBe("confirmed");
  });

  test("the owner's edit of the old version, made without knowing the rejection, ends nothing", () => {
    const { fields } = read([
      ...confirmedByOwner(0),
      retired(1, "human", "user-rejected"),
      set(2, "human", { created_at: at(0), unconfirmed_until: at(0), pinned: true }),
      set(2.0001, "agent", { status: "confirmed" }),
    ]);
    expect(fields["status"]).toBe("retired");
    expect(fields["retired_reason"]).toBe("user-rejected");
  });

  test.each(["agent", "model"] as const)(
    "a write at %s authority never ends the owner's rejection",
    (authority) => {
      const { fields } = read([
        ...confirmedByOwner(0),
        retired(1, "human", "user-rejected"),
        set(2, authority, {
          status: "confirmed",
          created_at: at(2),
          unconfirmed_until: at(16),
          ...CLEARED,
        }),
      ]);
      expect(fields["status"]).toBe("retired");
      expect(fields["retired_at"]).toBe(at(1));
      expect(fields["retired_reason"]).toBe("user-rejected");
    },
  );

  test("a confirmation of which only the first record arrived leaves the rule whole and retired", () => {
    const [own] = confirmedByOwner(2, CLEARED);
    const { fields } = read([...confirmedByOwner(0), retired(1, "human", "user-rejected"), own!]);
    expect(fields["status"]).toBe("retired");
    expect(fields["retired_at"]).toBe(at(1));
    expect(fields["retired_reason"]).toBe("user-rejected");
  });

  test("the state alone, as the pages read it, ends it too", () => {
    const own = { state_only: true };
    const { fields } = read([
      ...confirmedByOwner(0),
      set(1, "human", { status: "retired", retired_at: at(1) }, own),
      set(2, "human", { retired_at: null, unconfirmed_until: at(2) }, own),
      set(2.0001, "agent", { status: "confirmed", confirmed_at: at(2) }, own),
    ]);
    expect(fields["status"]).toBe("confirmed");
  });
});

describe("a rule retired again", () => {
  test("a dream pass that retires a rule the owner brought back leaves a whole retirement", () => {
    for (const first of ["human", "agent"] as const) {
      const { fields, fieldWinners } = read([
        ...confirmedByOwner(0),
        retired(1, first, first === "human" ? "user-rejected" : "expired-unconfirmed"),
        ...confirmedByOwner(2, CLEARED),
        retired(9, "agent", "stale-no-evidence"),
      ]);
      expect(fields["status"]).toBe("retired");
      expect(fields["retired_at"]).toBe(at(9));
      expect(fields["retired_reason"]).toBe("stale-no-evidence");
      expect(fieldWinners["retired_at"]).toBe(fieldWinners["status"]!);
    }
  });

  test("and the owner brings it back once more", () => {
    const { fields } = read([
      ...confirmedByOwner(0),
      retired(1, "human", "user-rejected"),
      ...confirmedByOwner(2, CLEARED),
      retired(9, "agent", "stale-no-evidence"),
      ...confirmedByOwner(12, CLEARED),
    ]);
    expect(fields["status"]).toBe("confirmed");
    expect(fields["confirmed_at"]).toBe(at(12));
  });
});

describe("the deadline of an unconfirmed rule", () => {
  test("is the one of the record that made it unconfirmed", () => {
    const { fields } = read([
      ...confirmedByOwner(0),
      set(3, "agent", { status: "unconfirmed", unconfirmed_until: at(17) }),
    ]);
    expect(fields["unconfirmed_until"]).toBe(at(17));
  });

  test("is a new one for a rule learned again after its retirement", () => {
    const { fields } = read([
      ...confirmedByOwner(0),
      retired(5, "agent", "stale-no-evidence"),
      set(20, "agent", { status: "unconfirmed", unconfirmed_until: at(34), ...CLEARED }),
    ]);
    expect(fields["status"]).toBe("unconfirmed");
    expect(fields["unconfirmed_until"]).toBe(at(34));
  });

  test("stays the owner's when the owner set one later", () => {
    const { fields } = read([
      ...confirmedByOwner(0),
      set(3, "agent", { status: "unconfirmed", unconfirmed_until: at(17) }),
      set(4, "human", { unconfirmed_until: at(40) }),
    ]);
    expect(fields["unconfirmed_until"]).toBe(at(40));
  });

  test("stays the owner's when a machine that has not read it refreshes the rule", () => {
    const refreshed = [
      ...confirmedByOwner(0),
      set(3, "agent", { status: "unconfirmed", unconfirmed_until: at(17) }),
      set(4, "human", { unconfirmed_until: at(40) }),
      set(5, "agent", { status: "unconfirmed", unconfirmed_until: at(17) }),
    ];
    expect(read(refreshed).fields["unconfirmed_until"]).toBe(at(40));
    // A trial of its own, after a retirement or a confirmation, has its own deadline.
    for (const between of [
      retired(6, "agent", "stale-no-evidence"),
      set(6, "agent", { status: "confirmed", confirmed_at: at(6) }),
    ]) {
      const { fields } = read([
        ...refreshed,
        between,
        set(50, "agent", { status: "unconfirmed", unconfirmed_until: at(64), ...CLEARED }),
      ]);
      expect(fields["unconfirmed_until"]).toBe(at(64));
    }
  });

  test("a weaker writer's deadline does not replace the one the status came with", () => {
    const { fields } = read([
      set(0, "agent", { status: "unconfirmed", unconfirmed_until: at(14) }),
      set(1, "model", { status: "unconfirmed", unconfirmed_until: at(90) }),
    ]);
    expect(fields["unconfirmed_until"]).toBe(at(14));
  });

  test("a state copy that only adds a trial's deadline leaves the owner's deadline when it arrived later", () => {
    const shown = set(1, "agent", { status: "unconfirmed" });
    const ownerDeadline = set(2, "human", { unconfirmed_until: at(40) });
    const original = set(3, "agent", { status: "unconfirmed", unconfirmed_until: at(50) });
    const copy = stateCopy(4, original, {
      status: "unconfirmed",
      unconfirmed_until: at(50),
    });
    const { fields } = read([shown, ownerDeadline, copy]);
    expect(fields["unconfirmed_until"]).toBe(at(40));
  });

  test("a state copy that gives a trial already under way a new deadline begins a trial of its own", () => {
    const shown = set(1, "agent", { status: "unconfirmed", unconfirmed_until: at(14) });
    const ownerDeadline = set(2, "human", { unconfirmed_until: at(40) });
    const original = set(3, "agent", { status: "unconfirmed", unconfirmed_until: at(50) });
    const copy = stateCopy(4, original, {
      status: "unconfirmed",
      unconfirmed_until: at(50),
    });
    const { fields } = read([shown, ownerDeadline, copy]);
    expect(fields["unconfirmed_until"]).toBe(at(50));
  });

  test("a state copy that repeats a deadline of several earlier trials leaves the owner's deadline", () => {
    const shown = set(1, "agent", { status: "unconfirmed", unconfirmed_until: at(14) });
    const later = set(2, "agent", { status: "unconfirmed", unconfirmed_until: at(50) });
    const ownerDeadline = set(3, "human", { unconfirmed_until: at(40) });
    const original = set(4, "agent", { status: "unconfirmed", unconfirmed_until: at(50) });
    const copy = stateCopy(5, original, {
      status: "unconfirmed",
      unconfirmed_until: at(50),
    });
    const { fields } = read([shown, later, ownerDeadline, copy]);
    expect(fields["unconfirmed_until"]).toBe(at(40));
  });

  test("a second state copy with another deadline begins the next trial", () => {
    const shown = set(1, "agent", { status: "unconfirmed", unconfirmed_until: at(14) });
    const firstOriginal = set(2, "agent", { status: "unconfirmed", unconfirmed_until: at(50) });
    const firstCopy = stateCopy(3, firstOriginal, {
      status: "unconfirmed",
      unconfirmed_until: at(50),
    });
    const ownerDeadline = set(4, "human", { unconfirmed_until: at(40) });
    const secondOriginal = set(5, "agent", { status: "unconfirmed", unconfirmed_until: at(14) });
    const secondCopy = stateCopy(6, secondOriginal, {
      status: "unconfirmed",
      unconfirmed_until: at(14),
    });
    const { fields } = read([shown, ownerDeadline, firstCopy, secondCopy]);
    expect(fields["unconfirmed_until"]).toBe(at(14));
  });
});

test("the fingerprint machines compare is the plain registers", () => {
  const records = [
    ...confirmedByOwner(0),
    retired(1, "human", "user-rejected"),
    ...confirmedByOwner(2, CLEARED),
  ];
  const print = preferencesFingerprint(foldPreferences(records)) as {
    preferences: Record<string, { fields: Record<string, unknown> }>;
  };
  // Each register by authority, then clock, as a release that reads field by field has it.
  expect(print.preferences["pref-tea"]!.fields).toEqual({
    confirmed_at: at(2),
    created_at: at(2),
    pinned: false,
    principle: "Prefer tea",
    retired_at: null,
    retired_by: null,
    retired_reason: null,
    status: "retired",
    topic: "tea",
    unconfirmed_until: at(2),
  });
});
