import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The rule states 2.6.4 left in `private` reach the pages: repair rule
 * `rule-states-follow-rules` on a store shaped like a long-lived brain
 * (rules with a shared version and private history; retirements and a
 * confirmation written whole to `private`, as 2.6.4 wrote them), one
 * pass, one render. And what the copy may and may not do:
 *
 *  (a) nothing private reaches `shared`: the copy holds the status word,
 *      the times, the writer, the clock and the device, never a reason,
 *      a link or words of the rule;
 *  (b) the Rules page counts what the status count counts;
 *  (c) a change stamped later wins over the copy, also one that reaches
 *      this machine only after the copy;
 *  (d) the owner's undo takes the copies back and the next pass leaves
 *      the rules alone; the owner's own retirement is never copied.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { computeBrainStatus } from "../../../src/core/delivery/status.ts";
import { REPAIR_RULES } from "../../../src/core/repairs/registry.ts";
import { runRepairs } from "../../../src/core/repairs/runner.ts";
import { RULE_STATES_FOLLOW_RULES_RULE } from "../../../src/core/repairs/rules/rule-states-follow-rules.ts";
import { undoRepairs } from "../../../src/core/repairs/undo.ts";
import { appendRecords, type AppendInput } from "../../../src/core/store/appender.ts";
import { foldPreferences } from "../../../src/core/store/fold-preferences.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { cloneStore, records, repairsOn, syncInto } from "./helpers.ts";
import { page, render } from "./long-lived-brain.ts";

let env: StoreEnv;
let store: StoreHandle;
let restore: () => void;
let clock = Date.now();
const now = () => (clock += 1000);

beforeEach(() => {
  env = makeStoreEnv("o2b-states-follow-", { legacyTree: false, dualWrite: false });
  store = openStore({ root: env.storeRoot, device: "dev-a" });
  restore = repairsOn();
  clock = Date.now();
});

afterEach(() => {
  restore();
  env.cleanup();
});

type Partition = "shared" | "private";

function live(principle: string, status = "confirmed"): Record<string, unknown> {
  return {
    topic: "working-style",
    principle,
    status,
    created_at: "2026-11-01T09:00:00.000Z",
    unconfirmed_until: "2026-11-08T09:00:00.000Z",
    ...(status === "confirmed" ? { confirmed_at: "2026-11-02T09:00:00.000Z" } : {}),
  };
}

function set(
  partition: Partition,
  preference: string,
  fields: Record<string, unknown>,
  authority = "agent",
  agent = "dream",
): AppendInput {
  return {
    partition,
    stream: "events",
    kind: "preference-set",
    agent,
    body: { authority, preference, fields },
  };
}

/** A rule as a long-lived brain holds it: a shared version, then the nightly private history. */
function rule(id: string, principle: string, status = "confirmed"): AppendInput[] {
  return [
    set("shared", id, live(principle, status)),
    set("private", id, live(principle, status)),
    set("private", id, live(principle, status)),
  ];
}

/** A retirement as 2.6.4 wrote it for a rule with private history: whole, in `private`. */
function retired(
  id: string,
  principle: string,
  extra: Record<string, unknown>,
  authority = "agent",
) {
  return set(
    "private",
    id,
    {
      ...live(principle),
      confirmed_at: null,
      status: "retired",
      retired_at: "2026-12-01T10:00:00.000Z",
      retired_by: "[[2026-12-01]]",
      ...extra,
    },
    authority,
  );
}

const SHOWN = [
  "Answer briefly and lead with the result.",
  "Use plain words, no jargon.",
  "Keep the tone warm.",
  "Write short commit subjects.",
];

/** The store 2.6.4 leaves: two agent retirements and a confirmation sit in `private`. */
function seed264(): void {
  appendRecords(store, [
    ...rule("pref-brief", SHOWN[0]!),
    ...rule("pref-plain", SHOWN[1]!),
    ...rule("pref-tone", SHOWN[2]!),
    ...rule("pref-merged", SHOWN[3]!),
    ...rule("pref-review", "Have a second model review each change.", "unconfirmed"),
  ]);
  appendRecords(store, [
    retired("pref-tone", SHOWN[2]!, {
      retired_reason: "quarantine-violated",
      evidenced_by: ["[[sig-private-session]]"],
    }),
    retired("pref-merged", SHOWN[3]!, {
      retired_reason: "merged-into",
      superseded_by: "pref-commit-style",
    }),
    set("private", "pref-review", {
      ...live("Have a second model review each change."),
      confirmed_at: "2026-12-02T10:00:00.000Z",
    }),
  ]);
}

/** Every rule line of the Rules page, whatever section holds it. */
function pageRules(): string[] {
  return page(env.parent, "rules.md")
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2).replace(/ _\([^)]*\)_$/u, ""));
}

function pass() {
  return runRepairs({ store, rules: REPAIR_RULES, budgetMs: 60_000 }).results.find(
    (r) => r.rule === RULE_STATES_FOLLOW_RULES_RULE,
  )!;
}

function confirmedCount(): number {
  return (
    computeBrainStatus(env.vault, defaultConfigPath()).counts.preferences_by_status["confirmed"] ??
    0
  );
}

describe("one pass takes retired rules off the pages", () => {
  test("before the pass the page shows the retired rules; after it, what the status counts", () => {
    seed264();
    render(store, env.parent, now);
    expect(pageRules().toSorted()).toEqual([...SHOWN].toSorted());
    // The page and the status count disagree, as on the real store.
    expect(confirmedCount()).toBe(3);

    const result = pass();
    expect(result.error).toBeUndefined();
    expect(result.wrote).toBe(3);

    render(store, env.parent, now);
    const shown = pageRules();
    expect(shown.toSorted()).toEqual(
      [SHOWN[0]!, SHOWN[1]!, "Have a second model review each change."].toSorted(),
    );
    expect(confirmedCount()).toBe(shown.length);

    // A second pass writes nothing: the pages and the store agree.
    expect(pass().wrote).toBe(0);
  });

  test("(a) the copy holds the state alone, with the writer and the clock of what it copies", () => {
    seed264();
    const privateIds = new Set(records(store, "private").map((r) => r.id));
    const original = records(store, "private").find(
      (r) =>
        r.body["preference"] === "pref-tone" &&
        (r.body["fields"] as Record<string, unknown>)["status"] === "retired",
    )!;
    pass();
    const copy = records(store, "shared").find(
      (r) => r.body["preference"] === "pref-tone" && r.body["authority"] === "product",
    )!;
    // Only the fields `shared` holds otherwise; `unconfirmed_until` is the same there.
    expect(copy.body["fields"]).toEqual({
      status: "retired",
      retired_at: "2026-12-01T10:00:00.000Z",
      confirmed_at: null,
    });
    expect(copy.body["moved"]).toEqual({
      authority: "agent",
      agent: "dream",
      at: original.hlc,
      device: original.device,
    });
    const shared = JSON.stringify(records(store, "shared"));
    for (const word of [
      "quarantine-violated",
      "sig-private-session",
      "merged-into",
      "pref-commit-style",
    ]) {
      expect(shared).not.toContain(word);
    }
    for (const id of privateIds) expect(shared).not.toContain(id);
  });

  test("(b) a machine without private computes the same Rules page", () => {
    seed264();
    pass();
    render(store, env.parent, now);
    const withPrivate = page(env.parent, "rules.md");
    // Only `shared` is read for the pages: the private records change nothing there.
    appendRecords(store, [set("private", "pref-brief", live(SHOWN[0]!))]);
    render(store, env.parent, now);
    expect(page(env.parent, "rules.md")).toBe(withPrivate);
  });
});

describe("(c) a later change wins over the copy", () => {
  test("a restore stamped after the retirement, synced in after the copy, keeps the rule on the page", () => {
    seed264();
    // Another machine of the store restores the rule after the retirement,
    // as this release writes it: whole in private, its state in shared.
    const other = cloneStore(store, env.parent, "other", "dev-b");
    appendRecords(other, [
      set("private", "pref-tone", { ...live(SHOWN[2]!), retired_at: null }),
      {
        ...set("shared", "pref-tone", {
          status: "confirmed",
          confirmed_at: "2026-11-02T09:00:00.000Z",
          retired_at: null,
        }),
      },
    ]);
    // This machine copies the retirement before the restore reaches it:
    // the copy is written after the restore, but stands at the retirement's clock.
    expect(pass().wrote).toBe(3);
    syncInto(other, store);
    render(store, env.parent, now);
    expect(pageRules()).toContain(SHOWN[2]!);
    expect(pass().wrote).toBe(0);
  });

  test("a retirement copied, then a later confirmation in shared, shows the rule again", () => {
    seed264();
    pass();
    appendRecords(store, [set("shared", "pref-tone", { ...live(SHOWN[2]!), retired_at: null })]);
    render(store, env.parent, now);
    expect(pageRules()).toContain(SHOWN[2]!);
    expect(pass().wrote).toBe(0);
  });
});

describe("(d) undo and the owner's own retirement", () => {
  test("the owner's undo takes the copies back, and the next pass leaves the rules alone", () => {
    seed264();
    pass();
    undoRepairs(store, { rule: RULE_STATES_FOLLOW_RULES_RULE }, { agent: "owner" });
    render(store, env.parent, now);
    expect(pageRules().toSorted()).toEqual([...SHOWN].toSorted());
    expect(pass().wrote).toBe(0);
    render(store, env.parent, now);
    expect(pageRules().toSorted()).toEqual([...SHOWN].toSorted());
  });

  test("the owner's own retirement in private is left to the owner, with how to make it again", () => {
    seed264();
    appendRecords(store, [...rule("pref-owner", "Keep the tone neutral.")]);
    appendRecords(store, [
      retired(
        "pref-owner",
        "Keep the tone neutral.",
        { user_rejected_reason: "Not wanted." },
        "human",
      ),
    ]);
    const result = pass();
    expect(result.work).toContainEqual(
      expect.objectContaining({ target: "pref:pref-owner", who: "owner" }),
    );
    expect(
      records(store, "shared").some(
        (r) => r.body["preference"] === "pref-owner" && r.body["authority"] === "product",
      ),
    ).toBe(false);
  });
});

describe("a state read as one thing across the partitions", () => {
  const WORDS_BACK = "Prefer tea in the morning.";
  const created = "2026-12-05T09:00:00.000Z";
  /** The owner's confirmation as the command line writes it: own fields, then derived ones. */
  const confirmedAgain = (partition: Partition): AppendInput[] => [
    set(
      partition,
      "pref-back",
      {
        topic: "tea",
        principle: WORDS_BACK,
        created_at: created,
        unconfirmed_until: created,
        retired_at: null,
      },
      "human",
      "owner",
    ),
    set(partition, "pref-back", { status: "confirmed", confirmed_at: created }),
  ];

  test("a rule the owner retired in shared and confirmed again in private is the owner's to repeat, on every pass", () => {
    appendRecords(store, [set("shared", "pref-back", live(WORDS_BACK))]);
    appendRecords(store, [
      set("shared", "pref-back", { status: "retired" }, "human", "owner"),
      ...confirmedAgain("private"),
    ]);
    for (let i = 0; i < 2; i++) {
      const result = pass();
      expect(result.wrote).toBe(0);
      expect(result.work).toEqual([
        expect.objectContaining({ target: "pref:pref-back", who: "owner" }),
      ]);
    }
    render(store, env.parent, now);
    expect(pageRules()).not.toContain(WORDS_BACK);
  });

  test("a rule the owner confirmed again where the pages read is on the page", () => {
    appendRecords(store, [set("shared", "pref-back", live(WORDS_BACK))]);
    appendRecords(store, [
      set("shared", "pref-back", { status: "retired" }, "human", "owner"),
      ...confirmedAgain("shared"),
    ]);
    render(store, env.parent, now);
    expect(pageRules()).toContain(WORDS_BACK);
    expect(confirmedCount()).toBe(1);
    expect(pass().wrote).toBe(0);
  });

  test("a trial begun in private after an older deadline of the owner's reaches the page's reading in one pass", () => {
    const until = "2026-12-30T09:00:00.000Z";
    appendRecords(store, [
      set("shared", "pref-back", live(WORDS_BACK, "unconfirmed")),
      set("private", "pref-back", live(WORDS_BACK)),
      set("shared", "pref-back", { unconfirmed_until: created }, "human", "owner"),
      set("private", "pref-back", {
        ...live(WORDS_BACK, "unconfirmed"),
        unconfirmed_until: until,
        confirmed_at: null,
      }),
    ]);
    const deadline = (from: ReturnType<typeof records>): unknown =>
      foldPreferences(from).preferences.get("pref-back")!.fields["unconfirmed_until"];
    expect(deadline(records(store, "shared"))).toBe(created);
    expect(pass().wrote).toBe(1);
    expect(deadline(records(store, "shared"))).toBe(until);
    expect(deadline([...records(store, "shared"), ...records(store, "private")])).toBe(until);
    expect(pass().wrote).toBe(0);
  });

  test("a rule the owner retired and brought back in private, retired again by a pass there, is the owner's to repeat, on every pass", () => {
    const again = "2026-12-20T09:00:00.000Z";
    appendRecords(store, [set("shared", "pref-back", live(WORDS_BACK))]);
    appendRecords(store, [
      set("shared", "pref-back", { status: "retired", retired_at: created }, "human", "owner"),
      ...confirmedAgain("private"),
      set("private", "pref-back", { status: "retired", retired_at: again, retired_by: "[[log]]" }),
    ]);
    // The confirmation time alone can be copied; the retirement cannot.
    expect(pass().wrote).toBe(1);
    for (let i = 0; i < 2; i++) {
      const result = pass();
      expect(result.wrote).toBe(0);
      expect(result.work).toEqual([
        expect.objectContaining({ target: "pref:pref-back", who: "owner" }),
      ]);
    }
  });

  test("a copy a stronger record in shared outranks is written once and then left to the owner", () => {
    appendRecords(store, [set("shared", "pref-back", live(WORDS_BACK))]);
    appendRecords(store, [
      set("shared", "pref-back", { status: "retired", retired_at: created }),
      set("private", "pref-back", { retired_at: null }, "human", "owner"),
      set("private", "pref-back", { status: "confirmed", confirmed_at: created }, "model"),
    ]);
    expect(pass().wrote).toBe(1);
    for (let i = 0; i < 2; i++) {
      const result = pass();
      expect(result.wrote).toBe(0);
      expect(result.work).toEqual([
        expect.objectContaining({
          target: "pref:pref-back",
          who: "owner",
          why: expect.stringContaining("a stronger record"),
        }),
      ]);
    }
  });

  test("a deadline in private reaches the page's reading in one pass, with the status it belongs to", () => {
    const until = "2026-12-20T09:00:00.000Z";
    const { status, ...own } = live(WORDS_BACK, "unconfirmed");
    appendRecords(store, [
      set("shared", "pref-back", own, "human", "owner"),
      set("shared", "pref-back", { status }),
      set("private", "pref-back", { ...own, status, unconfirmed_until: until }),
    ]);
    expect(pass().wrote).toBe(1);
    const shown = foldPreferences(records(store, "shared")).preferences.get("pref-back")!;
    expect(shown.fields["unconfirmed_until"]).toBe(until);
    expect(pass().wrote).toBe(0);
  });
});

test("a rule marked private is left as it is: nothing of it is copied to shared", () => {
  seed264();
  appendRecords(store, [set("private", "pref-tone", { visibility: "private" }, "human", "owner")]);
  pass();
  expect(
    records(store, "shared").some(
      (r) => r.body["preference"] === "pref-tone" && r.body["authority"] === "product",
    ),
  ).toBe(false);
});

describe("what the copy carries, field by field", () => {
  test("a private-only rule that reuses the id of a rule forgotten in private is not copied, and the forget is listed", () => {
    appendRecords(store, [set("shared", "pref-one", live("Use the old words."))]);
    appendRecords(store, [
      {
        partition: "private",
        stream: "events",
        kind: "preference-remove",
        agent: "dream",
        body: { authority: "agent", preference: "pref-one" },
      },
    ]);
    appendRecords(store, [
      set("private", "pref-one", {
        ...live("Keep the secret plan to yourself.", "unconfirmed"),
        status: "retired",
        retired_at: "2026-12-05T10:00:00.000Z",
      }),
    ]);
    const result = pass();
    expect(
      records(store, "shared").filter((r) => r.body["preference"] === "pref-one"),
    ).toHaveLength(1);
    expect(result.work).toContainEqual(
      expect.objectContaining({ target: "pref:pref-one", who: "owner" }),
    );
  });

  test("a time a later private record cleared is not carried back with the status", () => {
    appendRecords(store, rule("pref-brief", SHOWN[0]!));
    appendRecords(store, [
      set("private", "pref-brief", {
        status: "retired",
        retired_at: "2026-12-01T10:00:00.000Z",
        expiration_date: "2026-07-01T00:00:00.000Z",
      }),
    ]);
    appendRecords(store, [set("private", "pref-brief", { expiration_date: null })]);
    pass();
    const shared = foldPreferences(
      records(store, "shared").filter((r) => r.body["preference"] === "pref-brief"),
    ).preferences.get("pref-brief")!;
    expect(shared.fields["status"]).toBe("retired");
    expect(shared.fields["expiration_date"] ?? null).toBeNull();
    expect(pass().wrote).toBe(0);
  });

  test("a time changed alone in private reaches shared", () => {
    appendRecords(
      store,
      rule("pref-brief", SHOWN[0]!).map((r) => ({
        ...r,
        body: {
          ...r.body,
          fields: {
            ...(r.body["fields"] as Record<string, unknown>),
            expiration_date: "2026-07-01T00:00:00.000Z",
          },
        },
      })),
    );
    appendRecords(store, [set("private", "pref-brief", { expiration_date: null })]);
    expect(pass().wrote).toBe(1);
    const shared = foldPreferences(
      records(store, "shared").filter((r) => r.body["preference"] === "pref-brief"),
    ).preferences.get("pref-brief")!;
    expect(shared.fields["expiration_date"]).toBeNull();
    expect(pass().wrote).toBe(0);
  });
});

describe("a private region in the words of the record that decides", () => {
  for (const [where, extra] of [
    ["its reason", { retired_reason: "<private>Hidden Lab</private> asked for it." }],
    ["the rule's words", { principle: "Keep <private>Hidden Lab</private> notes short." }],
  ] as const) {
    test(`a retirement with a private region in ${where} still reaches shared, its state alone`, () => {
      appendRecords(store, rule("pref-brief", SHOWN[0]!));
      appendRecords(store, [retired("pref-brief", SHOWN[0]!, extra)]);
      expect(pass().wrote).toBe(1);
      const copies = records(store, "shared").filter(
        (r) => r.body["preference"] === "pref-brief" && r.body["authority"] === "product",
      );
      expect(copies).toHaveLength(1);
      expect(JSON.stringify(copies[0]!.body)).not.toContain("Hidden Lab");
      expect(JSON.stringify(copies[0]!.body)).not.toContain("<private>");
      expect(Object.keys(copies[0]!.body["fields"] as object).toSorted()).toEqual([
        "confirmed_at",
        "retired_at",
        "status",
      ]);
      const shared = foldPreferences(
        records(store, "shared").filter((r) => r.body["preference"] === "pref-brief"),
      ).preferences.get("pref-brief")!;
      expect(shared.fields["status"]).toBe("retired");
      expect(pass().wrote).toBe(0);
    });
  }
});

test("a state value that is no status word or time is listed for the owner, and the rest is copied", () => {
  appendRecords(store, rule("pref-brief", SHOWN[0]!));
  appendRecords(store, [retired("pref-brief", SHOWN[0]!, { retired_at: "after the review" })]);
  const result = pass();
  expect(result.wrote).toBe(1);
  expect(result.work).toContainEqual(
    expect.objectContaining({ target: "pref:pref-brief", who: "owner" }),
  );
  const copy = records(store, "shared").find(
    (r) => r.body["preference"] === "pref-brief" && r.body["authority"] === "product",
  )!;
  expect(copy.body["fields"]).toEqual({ status: "retired", confirmed_at: null });
});
