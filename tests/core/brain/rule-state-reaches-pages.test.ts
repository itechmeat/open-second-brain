import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * A rule's state change reaches the pages, end to end, on a store shaped
 * like a long-lived brain: every rule has a shared version (what the
 * pages show) and private history beside it. The real writers retire,
 * confirm and forget rules; the render must follow, and the Rules page
 * must count what the status count counts.
 *
 * Before the fix every one of these writes landed in `private` (a rule
 * with any private record was written there whole), so the shared pages
 * kept the rule as it was: a retired rule stayed under "Not yet
 * classified" for good. These tests fail on that release.
 */

import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";

import { preferencePath } from "../../../src/core/brain/paths.ts";
import { moveToRetired, writePreference } from "../../../src/core/rules/preference.ts";
import { removeFile } from "../../../src/core/sources/source-cleanup.ts";
import { computeBrainStatus } from "../../../src/core/delivery/status.ts";
import { appendRecords, type AppendInput } from "../../../src/core/store/appender.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { page, render, section } from "../repairs/long-lived-brain.ts";
import { records } from "../repairs/helpers.ts";

let env: StoreEnv;
let store: StoreHandle;
let clock = Date.now();
const now = () => (clock += 1000);

beforeEach(() => {
  env = makeStoreEnv("o2b-rule-state-", { legacyTree: false, dualWrite: false });
  store = openStore({ root: env.storeRoot, device: "dev-a" });
  clock = Date.now();
});

afterEach(() => {
  env.cleanup();
});

const CREATED = "2026-11-01T09:00:00.000Z";

function fields(principle: string, status: string): Record<string, unknown> {
  return {
    topic: "working-style",
    principle,
    created_at: CREATED,
    unconfirmed_until: "2026-11-08T09:00:00.000Z",
    status,
    ...(status === "confirmed" ? { confirmed_at: "2026-11-02T09:00:00.000Z" } : {}),
    evidenced_by: [],
  };
}

/** A rule as a long-lived brain holds it: a shared version, then private history. */
function rule(id: string, principle: string, status = "confirmed"): AppendInput[] {
  const version = (partition: "shared" | "private"): AppendInput => ({
    partition,
    stream: "events",
    kind: "preference-set",
    agent: "dream",
    body: { authority: "agent", preference: id, fields: fields(principle, status) },
  });
  return [version("shared"), version("private"), version("private")];
}

const RULES: ReadonlyArray<readonly [string, string]> = [
  ["pref-brief", "Answer briefly and lead with the result."],
  ["pref-plain", "Use plain words, no jargon."],
  ["pref-numbers", "Number every list in an answer."],
  ["pref-ask", "Ask before widening the scope of a task."],
];

function seed(): void {
  appendRecords(store, [
    ...RULES.flatMap(([id, principle]) => rule(id, principle)),
    ...rule("pref-review", "Have a second model review each change.", "unconfirmed"),
  ]);
}

/** Every rule line of the Rules page, whatever section holds it. */
function pageRules(): string[] {
  const text = page(env.parent, "rules.md");
  return text
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2).replace(/ _\([^)]*\)_$/u, ""));
}

test("a retired rule with private history leaves the Rules page, and the page counts what the status counts", () => {
  seed();
  render(store, env.parent, now);
  expect(section(page(env.parent, "rules.md"), "Not yet classified")).toContain(
    "Number every list in an answer.",
  );

  moveToRetired(env.vault, preferencePath(env.vault, "numbers"), "user-rejected", {
    now: new Date(),
    retired_by: "[[2026-12-12]]",
    user_rejected_reason: "Not wanted any more.",
  });

  render(store, env.parent, now);
  const shown = pageRules();
  expect(shown).not.toContain("Number every list in an answer.");
  expect(shown.toSorted()).toEqual(
    [
      "Answer briefly and lead with the result.",
      "Use plain words, no jargon.",
      "Ask before widening the scope of a task.",
    ].toSorted(),
  );
  const status = computeBrainStatus(env.vault, defaultConfigPath()).counts;
  expect(status.preferences_by_status["confirmed"]).toBe(shown.length);
});

test("what the retirement writes to shared is its state alone: no reason, no words, no private record id", () => {
  seed();
  const privateIds = new Set(records(store, "private").map((r) => r.id));
  moveToRetired(env.vault, preferencePath(env.vault, "numbers"), "user-rejected", {
    now: new Date(),
    retired_by: "[[2026-12-12]]",
    user_rejected_reason: "Not wanted any more.",
  });
  const added = records(store, "shared").filter(
    (r) => r.kind === "preference-set" && r.body["preference"] === "pref-numbers",
  );
  // The seeded shared version, and one state record of the retirement.
  expect(added).toHaveLength(2);
  const state = added.find(
    (r) => (r.body["fields"] as Record<string, unknown>)["status"] === "retired",
  )!;
  expect(Object.keys(state.body["fields"] as object).toSorted()).toEqual(["retired_at", "status"]);
  const text = JSON.stringify(state.body);
  expect(text.includes("Not wanted")).toBe(false);
  expect(text.includes("Number every list")).toBe(false);
  for (const id of privateIds) expect(text.includes(id)).toBe(false);
  // The whole retirement stays in private, as before.
  expect(
    records(store, "private").some(
      (r) =>
        r.body["preference"] === "pref-numbers" &&
        (r.body["fields"] as Record<string, unknown> | undefined)?.["user_rejected_reason"] ===
          "Not wanted any more.",
    ),
  ).toBe(true);
});

test("a rule confirmed with private history reaches the Rules page", () => {
  seed();
  render(store, env.parent, now);
  expect(pageRules()).not.toContain("Have a second model review each change.");
  writePreference(
    env.vault,
    {
      slug: "review",
      topic: "working-style",
      principle: "Have a second model review each change.",
      created_at: CREATED,
      unconfirmed_until: "2026-11-08T09:00:00.000Z",
      status: "confirmed",
      confirmed_at: "2026-12-12T09:00:00.000Z",
      evidenced_by: [],
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      overwrite: true,
      authority: "agent",
      configPath: defaultConfigPath(),
    },
  );
  render(store, env.parent, now);
  expect(pageRules()).toContain("Have a second model review each change.");
  const status = computeBrainStatus(env.vault, defaultConfigPath()).counts;
  expect(status.preferences_by_status["confirmed"]).toBe(pageRules().length);
});

test("a forgotten rule with private history leaves the Rules page", () => {
  seed();
  render(store, env.parent, now);
  expect(pageRules()).toContain("Use plain words, no jargon.");
  expect(removeFile(env.vault, "Brain/preferences/pref-plain.md", SNAPSHOT_GATE)).toBe(true);
  render(store, env.parent, now);
  expect(pageRules()).not.toContain("Use plain words, no jargon.");
  // The shared tombstone carries nothing but the rule's id and its authority.
  const tombstone = records(store, "shared").find(
    (r) => r.kind === "preference-remove" && r.body["preference"] === "pref-plain",
  )!;
  expect(Object.keys(tombstone.body).toSorted()).toEqual(
    ["authority", "preference", "vault_id"].toSorted(),
  );
});

test("a rule that exists only in private writes nothing to shared when it is retired", () => {
  appendRecords(store, [
    {
      partition: "private",
      stream: "events",
      kind: "preference-set",
      agent: "dream",
      body: {
        authority: "agent",
        preference: "pref-hidden",
        fields: fields("Back up the archive every night.", "confirmed"),
      },
    },
  ]);
  const before = records(store, "shared").length;
  moveToRetired(env.vault, preferencePath(env.vault, "hidden"), "user-rejected", {
    now: new Date(),
    retired_by: "[[2026-12-12]]",
    user_rejected_reason: "Done with it.",
  });
  expect(records(store, "shared").length).toBe(before);
});

test("a private edit that changes no state adds nothing to shared, and the page keeps the shared words", () => {
  seed();
  const before = records(store, "shared").length;
  writePreference(
    env.vault,
    {
      slug: "brief",
      topic: "working-style",
      principle: "Answer briefly, lead with the result, then the detail.",
      created_at: CREATED,
      unconfirmed_until: "2026-11-08T09:00:00.000Z",
      status: "confirmed",
      confirmed_at: "2026-11-02T09:00:00.000Z",
      evidenced_by: [],
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      overwrite: true,
      authority: "agent",
      configPath: defaultConfigPath(),
    },
  );
  expect(records(store, "shared").length).toBe(before);
  render(store, env.parent, now);
  expect(pageRules()).toContain("Answer briefly and lead with the result.");
});

test("a rule marked private keeps every change of it out of shared, its retirement too", () => {
  seed();
  // The owner marked the rule private after its shared version was written.
  appendRecords(store, [
    {
      partition: "private",
      stream: "events",
      kind: "preference-set",
      agent: "dream",
      body: {
        authority: "human",
        preference: "pref-ask",
        fields: { visibility: "private" },
      },
    },
  ]);
  const before = records(store, "shared").length;
  moveToRetired(env.vault, preferencePath(env.vault, "ask"), "user-rejected", {
    now: new Date(),
    retired_by: "[[2026-12-12]]",
    user_rejected_reason: "Not wanted any more.",
  });
  expect(records(store, "shared").length).toBe(before);
});
