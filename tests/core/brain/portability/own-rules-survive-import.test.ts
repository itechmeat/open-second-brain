/**
 * An import nobody vouches for never takes a confirmed rule of this brain
 * away (`noUntrustedReplace` in `rules/preference-txn.ts`): the owner's
 * status, pin, words and rejection stay, in the files of a vault and in a
 * store. The way back is `--trusted-restore`, which holds over what the
 * owner recorded before and makes nothing else the owner's: a rule an
 * agent wrote stays an agent's rule. A rule the owner forgot stays
 * forgotten either way. Beside it, on the store: the deadline a reset rule
 * is given is the one a dream pass reads, a pass with nothing to do writes
 * nothing, and the rules earlier releases left unreadable read again.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { defaultConfigPath } from "../../../../src/core/config.ts";
import { openPortability } from "../../../../src/core/brain/portability/index.ts";
import { preferencePath, retiredPath } from "../../../../src/core/brain/paths.ts";
import type { BrainRetiredReason } from "../../../../src/core/brain/types.ts";
import { computeContentHash } from "../../../../src/core/integrity/index.ts";
import { openRules } from "../../../../src/core/rules/index.ts";
import { processDirsEnv, restrictToOwner } from "../../../../src/core/runtime/index.ts";
import { appendRecords, type AppendInput } from "../../../../src/core/store/appender.ts";
import { SETTING_SET_KIND, type Authority } from "../../../../src/core/store/constants.ts";
import { foldPreferences } from "../../../../src/core/store/fold-preferences.ts";
import { DEVICE_SWITCHED_KIND } from "../../../../src/core/store/store-only.ts";
import { readPartition } from "../../../../src/core/store/state-digest.ts";
import { partitionDir } from "../../../../src/core/store-engine/index.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { FEEDBACK_TOOLS } from "../../../../src/mcp/brain/feedback-tools.ts";
import { dream } from "../../../helpers/dream.ts";
import { testPortabilityPolicy } from "../../../helpers/portability-policy.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";

const {
  appendApplyEvidence,
  heldBackFromAboutMe,
  loadPreference,
  moveToRetired,
  parseRetired,
  parseRetiredMeta,
  readEditHistory,
  readPrefAudit,
  storePreferenceMeta,
  writePreference,
} = await openRules().groups("editHistory", "evidence", "preferences", "subjects");
const { exportBankBundleDetailed, importBankBundle } = await openPortability().groups(
  "bank",
  "bankImport",
);

const DAY = 86_400_000;
const WORDS = "Prefer tea in the morning";

let env: StoreEnv;
afterEach(() => env.cleanup());

const place = () => ({ configPath: defaultConfigPath(), platformDirsEnv: processDirsEnv() });
const iso = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`;

/** A brain of its own: the files of a vault, or a machine switched to the store. */
function brain(kind: "files" | "store"): void {
  env = makeStoreEnv("o2b-own-rules-", {
    dualWrite: false,
    ...(kind === "files" ? { partitions: [] } : {}),
  });
  if (kind === "files") return;
  append({
    partition: "shared",
    stream: "settings",
    kind: DEVICE_SWITCHED_KIND,
    agent: "o2b",
    body: { authority: "human", vault_id: null, device: "dev-a" },
  });
}

function append(...records: AppendInput[]): void {
  appendRecords(openStore({ root: env.storeRoot, device: "dev-a" }), records);
}

type RuleInput = Parameters<typeof writePreference>[1];

/** Record a confirmed rule the way a command (`human`) or a tool server (`agent`) does. */
function confirm(
  authority: Authority,
  over: Partial<RuleInput> = {},
  now = Date.now(),
  overwrite = false,
): void {
  writePreference(
    env.vault,
    {
      slug: "tea",
      topic: "tea",
      principle: WORDS,
      created_at: iso(now),
      unconfirmed_until: iso(now),
      confirmed_at: iso(now),
      status: "confirmed",
      evidenced_by: ["[[sig-2026-05-01-tea]]"],
      confidence_value: 0,
      revision: 1,
      ...over,
    },
    { policy: testRulePolicy, ...place(), authority, overwrite },
  );
}

function retire(authority: Authority, reason: BrainRetiredReason, now = new Date()): void {
  moveToRetired(env.vault, preferencePath(env.vault, "tea"), reason, {
    now,
    retired_by: "[[log]]",
    authority,
  });
}

const bundleOf = () =>
  exportBankBundleDetailed(env.vault, { policy: testPortabilityPolicy, includeReserved: true })
    .bundle;
const rowsOf = () => bundleOf().preferences;

/** Import a bundle that carries `rows` and no pages. */
function restore(rows: ReadonlyArray<unknown>, trustedRestore = false) {
  const { configPath, platformDirsEnv } = place();
  return importBankBundle(
    env.vault,
    { schema: bundleOf().schema, preferences: rows },
    { policy: testPortabilityPolicy, platformDirsEnv, trustedRestore },
    configPath,
  ).preferences;
}

const rule = () => loadPreference(env.vault, "tea", { configPath: defaultConfigPath() });

/** Every stored record that is about the rule. */
const recordsOfRule = () =>
  (["shared", "private"] as const).flatMap((partition) =>
    readPartition(partitionDir(env.storeRoot, partition)).flatMap((shard) =>
      shard.records.filter((r) => r.body["preference"] === "pref-tea"),
    ),
  );

const retiredRule = () => {
  const page = storePreferenceMeta("tea");
  return page === null || !page.retired
    ? null
    : parseRetiredMeta(page.meta, retiredPath(env.vault, "tea"));
};

describe.each(["files", "store"] as const)("an import into a brain of %s", (kind) => {
  test.each(["human", "agent"] as const)(
    "keeps a rule recorded at %s authority as it is when the words are the same",
    (authority) => {
      brain(kind);
      confirm(authority, { pinned: true, applied_count: 3, last_evidence_at: iso(Date.now()) });
      const rows = rowsOf();
      const before = rule();
      const records = kind === "store" ? recordsOfRule().length : 0;

      const result = restore(rows);

      expect(result.kept).toEqual(["pref-tea"]);
      expect(result.restored).toEqual([]);
      expect(result.failed).toEqual([]);
      expect(result.demotedToUnconfirmed).toEqual([]);
      expect(rule()).toEqual(before);
      expect(rule()).toMatchObject({ status: "confirmed", pinned: true });
      if (kind === "store") expect(recordsOfRule().length).toBe(records);
    },
  );

  test("keeps a rule the tool server recorded, with the evidence it has here", async () => {
    brain(kind);
    const feedback = FEEDBACK_TOOLS.find((t) => t.name === "brain_feedback")!.handler;
    await feedback(
      {
        protectToOwner: restrictToOwner,
        vault: env.vault,
        configPath: env.configPath,
        repoRoot: null,
      },
      { topic: "tea", signal: "positive", principle: WORDS, force_confirmed: true },
    );
    const rows = rowsOf();
    appendApplyEvidence(
      env.vault,
      { pref_id: "tea", artifact: "Daily/one.md", result: "applied", agent: "claude" },
      { platformDirsEnv: processDirsEnv(), now: new Date(Date.now() + 2000) },
    );
    const before = rule();

    expect(restore(rows).kept).toEqual(["pref-tea"]);
    expect(rule()).toEqual(before);
    dream(env.vault, { now: new Date(Date.now() + DAY) });
    expect(rule()).toMatchObject({ status: "confirmed", applied_count: 1 });
  });

  test("keeps it also from a bundle whose revision is older", () => {
    brain(kind);
    confirm("human", { revision: 4 });
    const rows = rowsOf();
    const older = rows.map((row) => ({ ...row, revision: 2 }));
    expect(restore(older)).toMatchObject({ kept: ["pref-tea"], keptAhead: ["pref-tea"] });
    expect(rule()).toMatchObject({ status: "confirmed", revision: 4 });

    // Ahead of the bundle a trusted restore is no way out; at its revision it is.
    expect(restore(older, true).failed.map((f) => f.reason)).toEqual(["revision_conflict"]);
    expect(restore(rows)).toMatchObject({ kept: ["pref-tea"], keptAhead: [] });
    expect(restore(rows, true).restored).toEqual(["pref-tea"]);
  });

  test.each(["confirmed", "quarantine"] as const)(
    "refuses other words for a rule held as %s, and names the way out, which works",
    (status) => {
      brain(kind);
      confirm("human", { status });
      const before = rule();
      const rows = rowsOf().map((row) => ({
        ...row,
        principle: "Prefer coffee",
        pinned: true,
        revision: 5,
      }));

      const refused = restore(rows);
      expect(refused.failed.map((f) => [f.id, f.reason])).toEqual([["pref-tea", "rule_held"]]);
      expect(refused.failed[0]!.detail).toContain("--trusted-restore");
      expect(refused.kept).toEqual([]);
      expect(rule()).toEqual(before);

      const vouched = restore(rows, true);
      expect(vouched.restored).toEqual(["pref-tea"]);
      expect(rule()).toMatchObject({ status, principle: "Prefer coffee", pinned: true });
    },
  );

  test("promises no way out where a trusted restore is refused too", () => {
    brain(kind);
    confirm("human");
    const rows = rowsOf().map((row) => ({ ...row, principle: "Prefer coffee" }));
    for (const trusted of [false, true]) {
      const { failed } = restore(rows, trusted);
      expect(failed.map((f) => f.reason)).toEqual(["revision_conflict"]);
      expect(failed[0]!.detail).not.toContain("--trusted-restore");
    }
    expect(rule()).toMatchObject({ status: "confirmed", principle: WORDS });
  });

  test.each(["unconfirmed", "confirmed"] as const)(
    "keeps a pinned rule held as %s, its words and its pin",
    (status) => {
      brain(kind);
      confirm("human", { status, pinned: true });
      const before = rule();
      const [row] = rowsOf();

      expect(restore([{ ...row!, pinned: false }]).kept).toEqual(["pref-tea"]);
      const other = { ...row!, principle: "Prefer coffee", pinned: false, revision: 5 };
      const refused = restore([other]);
      expect(refused.failed.map((f) => [f.id, f.reason])).toEqual([["pref-tea", "rule_held"]]);
      expect(refused.failed[0]!.detail).toContain("pinned");
      expect(rule()).toEqual(before);

      expect(restore([other], true).restored).toEqual(["pref-tea"]);
      expect(rule()).toMatchObject({ status, principle: "Prefer coffee", pinned: false });
    },
  );

  test("leaves a rule the owner rejected retired, and a trusted restore brings it back", () => {
    brain(kind);
    confirm("human", { pinned: true });
    const rows = rowsOf();
    retire("human", "user-rejected");

    const refused = restore(rows);
    expect(refused.failed.map((f) => [f.id, f.reason])).toEqual([
      ["pref-tea", "rule_retired_by_owner"],
    ]);
    expect(refused.failed[0]!.detail).toContain("--trusted-restore");
    expect(refused.restored).toEqual([]);
    expect(rule()).toBeNull();

    expect(restore(rows, true).restored).toEqual(["pref-tea"]);
    expect(rule()).toMatchObject({ status: "confirmed", pinned: true, principle: WORDS });
  });

  test("treats a rule it holds on trial, or that a pass retired, as before", () => {
    brain(kind);
    confirm("agent", { status: "unconfirmed", confirmed_at: null });
    const rows = rowsOf();
    expect(restore(rows).restored).toEqual(["pref-tea"]);
    expect(rule()).toMatchObject({ status: "unconfirmed" });

    retire("agent", "expired-unconfirmed");
    expect(restore(rows).restored).toEqual(["pref-tea"]);
    expect(rule()).toMatchObject({ status: "unconfirmed" });
  });

  test("a lost confirmation comes back from trial and from retirement, and not past a higher revision", () => {
    brain(kind);
    confirm("human", { pinned: true });
    const rows = rowsOf();
    const lost = { status: "unconfirmed", confirmed_at: null, pinned: false } as const;

    confirm("agent", lost, Date.now(), true);
    expect(restore(rows, true).restored).toEqual(["pref-tea"]);
    expect(rule()).toMatchObject({ status: "confirmed", pinned: true });

    confirm("agent", lost, Date.now(), true);
    // By hand: rejected first, then recorded again.
    retire("human", "user-rejected");
    confirm("human");
    expect(rule()).toMatchObject({ status: "confirmed", principle: WORDS });

    moveToRetired(env.vault, preferencePath(env.vault, "tea"), "expired-unconfirmed", {
      now: new Date(),
      retired_by: "[[log]]",
      keepRetired: true,
    });
    expect(restore(rows, true).restored).toEqual(["pref-tea"]);
    expect(rule()).toMatchObject({ status: "confirmed", pinned: true });

    confirm("agent", { ...lost, revision: 4 }, Date.now(), true);
    expect(restore(rows, true).failed.map((f) => f.reason)).toEqual(["revision_conflict"]);
    expect(rule()).toMatchObject({ status: "unconfirmed" });
  });

  test("names every carried row once", () => {
    brain(kind);
    confirm("human");
    const [row] = rowsOf();
    const result = restore([
      row,
      { ...row!, id: "pref-new" },
      { ...row!, id: "pref-broken", principle: "" },
    ]);
    expect(result.kept).toEqual(["pref-tea"]);
    expect(result.restored).toEqual(["pref-new"]);
    expect(result.failed.map((f) => f.id)).toEqual(["pref-broken"]);
    expect(result.carried).toBe(3);
  });
});

test("in files, the last of several retirements decides whether the owner rejected the rule", () => {
  brain("files");
  confirm("human");
  const rows = rowsOf();
  retire("human", "user-rejected", new Date(Date.now() - 3 * DAY));
  confirm("human");
  moveToRetired(env.vault, preferencePath(env.vault, "tea"), "stale-no-evidence", {
    now: new Date(),
    retired_by: "[[log]]",
    keepRetired: true,
  });
  expect(parseRetired(retiredPath(env.vault, "tea")).retired_reason).toBe("user-rejected");
  expect(restore(rows).restored).toEqual(["pref-tea"]);
});

test("in files, the numbered page of a rule's second retirement is not one of the rule with that number", () => {
  brain("files");
  confirm("human");
  const rows = rowsOf().map((row) => ({ ...row, id: "pref-tea-2" }));
  retire("agent", "stale-no-evidence", new Date(Date.now() - 3 * DAY));
  confirm("human");
  moveToRetired(env.vault, preferencePath(env.vault, "tea"), "user-rejected", {
    now: new Date(),
    retired_by: "[[log]]",
    keepRetired: true,
  });
  expect(readFileSync(retiredPath(env.vault, "tea-2"), "utf8")).toContain("pref-tea");

  expect(restore(rows).restored).toEqual(["pref-tea-2"]);
  expect(restore(rows.map((row) => ({ ...row, id: "pref-tea" }))).failed).toMatchObject([
    { id: "pref-tea", reason: "rule_retired_by_owner" },
  ]);
});

test.each(["tea-1", "tea-02"])(
  "in files, a rejected rule %s stays so on a page that names only the shorter id",
  (slug) => {
    brain("files");
    confirm("human", { slug });
    const rows = rowsOf();
    moveToRetired(env.vault, preferencePath(env.vault, slug), "user-rejected", {
      now: new Date(),
      retired_by: "[[log]]",
    });
    // A page older than the alias of its own rule, with one the owner gave.
    const page = retiredPath(env.vault, slug);
    const text = readFileSync(page, "utf8");
    expect(text).toContain(`pref-${slug}`);
    writeFileSync(page, text.replaceAll(`pref-${slug}`, "pref-tea"));
    expect(restore(rows).failed.map((f) => f.reason)).toEqual(["rule_retired_by_owner"]);
  },
);

describe("in the store, a trusted restore of a rule an agent recorded", () => {
  /** The rule `authority` recorded, exported, and then as `after` leaves it. */
  function restored(authority: Authority, after: () => void = () => {}) {
    brain("store");
    confirm(authority, { scope: "drinks" });
    const rows = rowsOf().map((row) => ({ ...row, revision: 2 }));
    after();
    expect(restore(rows, true).restored).toEqual(["pref-tea"]);
    expect(rule()).toMatchObject({ status: "confirmed", principle: WORDS });
    return rows;
  }
  const authoritiesOf = (records: ReturnType<typeof recordsOfRule>) =>
    new Set(records.map((r) => r.body["authority"]));

  test("leaves every field an agent's, and the rule held back from About me", () => {
    restored("agent");
    expect(authoritiesOf(recordsOfRule())).toEqual(new Set(["agent"]));
    const subject = { quarantine: { reason: "names a project" } } as unknown as Parameters<
      typeof heldBackFromAboutMe
    >[0];
    const history = recordsOfRule();
    expect(heldBackFromAboutMe(subject, { history })).toBe(true);
  });

  test("leaves it to learn new words after a pass retired it twice", () => {
    restored("agent", () => retire("agent", "expired-unconfirmed"));
    retire("agent", "stale-no-evidence");
    confirm("agent", { principle: "Prefer coffee", status: "unconfirmed", confirmed_at: null });
    expect(rule()).toMatchObject({ status: "unconfirmed", principle: "Prefer coffee" });
    expect(authoritiesOf(recordsOfRule())).toEqual(new Set(["agent"]));
  });

  test("replaces the owner's rewording and pin at the owner's authority, and those alone", () => {
    restored("agent", () => append(ruleSet("human", { principle: "Prefer water", pinned: true })));
    expect(rule()).toMatchObject({ principle: WORDS, pinned: false, scope: "drinks" });
    const own = recordsOfRule().filter((r) => r.body["authority"] === "human");
    expect(own.map((r) => r.body["fields"])).toEqual([
      { principle: "Prefer water", pinned: true },
      { principle: WORDS, pinned: false },
    ]);
  });

  test("writes nothing at the owner's authority where the owner's words are the same", () => {
    brain("store");
    confirm("human");
    const before = recordsOfRule();
    expect(restore(rowsOf(), true).restored).toEqual(["pref-tea"]);
    const added = recordsOfRule().slice(before.length);
    expect(authoritiesOf(added)).toEqual(new Set(["agent"]));
  });

  test("ends the owner's rejection and nothing more: a later pass still decides", () => {
    restored("agent", () => retire("human", "user-rejected"));
    const own = recordsOfRule().filter((r) => r.body["authority"] === "human");
    const written = Object.keys(own.at(-1)!.body["fields"] as object);
    expect(written).toContain("retired_at");
    expect(written).not.toContain("status");
    expect(written).not.toContain("principle");
    retire("agent", "stale-no-evidence");
    expect(rule()).toBeNull();
    expect(retiredRule()).toMatchObject({ retired_reason: "stale-no-evidence" });
  });
});

describe("what the owner set since the backup and the bundle does not name", () => {
  /** What the owner may set on a rule that an export does not carry, or carries as absent. */
  const SINCE = {
    visibility: ["private"],
    expiration_date: "2099-06-01",
    text: "Ask for the second floor.",
    owner: "sam",
    aliases: ["morning-tea"],
    scope: "drinks",
    commitment: "decided",
  };
  const names = Object.keys(SINCE).toSorted();
  const fields = () =>
    foldPreferences(
      (["shared", "private"] as const).flatMap((partition) =>
        readPartition(partitionDir(env.storeRoot, partition)).flatMap((shard) => shard.records),
      ),
    ).preferences.get("pref-tea")!;

  const sharedRecords = () =>
    readPartition(partitionDir(env.storeRoot, "shared")).flatMap((shard) => shard.records).length;

  test.each(["rejected", "live"] as const)(
    "stays in a store after a trusted restore of a %s rule, held by a record of the owner, and is named",
    (state) => {
      brain("store");
      confirm("agent");
      const rows = rowsOf().map((row) => ({ ...row, revision: 2 }));
      append(ruleSet("human", SINCE));
      if (state === "rejected") retire("human", "user-rejected");

      const result = restore(rows, true);

      expect(result.restored).toEqual(["pref-tea"]);
      expect(result.fieldsStanding).toEqual([{ id: "pref-tea", fields: names }]);
      const now = fields();
      expect(now.fields).toMatchObject({ ...SINCE, status: "confirmed", principle: WORDS });
      const holder = new Map(recordsOfRule().map((r) => [r.id, r.body["authority"]]));
      for (const name of names)
        expect([name, holder.get(now.fieldWinners[name]!)]).toEqual([name, "human"]);
    },
  );

  test("keeps a rule marked private out of an export and out of what other machines read", () => {
    brain("store");
    confirm("human");
    const rows = rowsOf();
    append(ruleSet("human", { visibility: ["private"] }));
    retire("human", "user-rejected");
    const before = sharedRecords();
    restore(rows, true);
    expect(sharedRecords()).toBe(before);
    expect(rule()).toMatchObject({ status: "confirmed" });
    const shown = exportBankBundleDetailed(env.vault, { policy: testPortabilityPolicy }).bundle;
    expect(shown.preferences).toEqual([]);
  });

  test("is not named for a rule that holds nothing beside the bundle, or by an untrusted restore", () => {
    brain("store");
    confirm("human");
    const rows = rowsOf();
    retire("agent", "stale-no-evidence");
    expect(restore(rows, true).fieldsStanding).toEqual([]);
    retire("agent", "stale-no-evidence");
    append(ruleSet("human", { expiration_date: "2099-06-01" }));
    expect(restore(rows)).toMatchObject({ restored: ["pref-tea"], fieldsStanding: [] });
  });

  test("keeps a standing scope at an equal revision where the bundle names none", () => {
    brain("store");
    confirm("agent", { scope: "drinks" });
    const rows = rowsOf().map((row) => ({ ...row, scope: null }));
    expect(restore(rows, true)).toMatchObject({
      restored: ["pref-tea"],
      fieldsStanding: [{ id: "pref-tea", fields: ["scope"] }],
    });
    expect(rule()).toMatchObject({
      scope: "drinks",
      content_hash: computeContentHash(WORDS, "drinks"),
    });
  });

  test("refuses a different scope the bundle names at an equal revision", () => {
    brain("store");
    confirm("agent", { scope: "drinks" });
    const rows = rowsOf().map((row) => ({ ...row, scope: "food" }));
    const result = restore(rows, true);
    expect(result.restored).toEqual([]);
    expect(result.failed.map((f) => f.reason)).toEqual(["revision_conflict"]);
    expect(rule()).toMatchObject({ scope: "drinks" });
  });

  test.each(["rejected", "live"] as const)(
    "leaves a %s rule whose scope stays with the hash and the tags of that scope",
    (state) => {
      brain("store");
      confirm("agent");
      const rows = rowsOf().map((row) => ({ ...row, revision: 2 }));
      append(ruleSet("human", { scope: "drinks" }));
      if (state === "rejected") retire("human", "user-rejected");
      expect(restore(rows, true).fieldsStanding).toEqual([{ id: "pref-tea", fields: ["scope"] }]);
      const now = rule()!;
      expect(now.scope).toBe("drinks");
      expect(now.content_hash).toBe(computeContentHash(WORDS, "drinks"));
      expect(fields().fields["tags"]).toContain("brain/scope/drinks");
    },
  );

  test("keeps and names the successor the owner gave a live rule, and clears it for a retired one", () => {
    brain("store");
    confirm("agent");
    const rows = rowsOf().map((row) => ({ ...row, revision: 2 }));
    const since = { superseded_by: "[[pref-coffee]]", valid_until: "2099-01-01" };
    append(ruleSet("human", since));
    expect(restore(rows, true).fieldsStanding).toEqual([
      { id: "pref-tea", fields: ["superseded_by", "valid_until"] },
    ]);
    expect(fields().fields).toMatchObject(since);

    retire("human", "user-rejected");
    expect(restore(rows, true).fieldsStanding).toEqual([
      { id: "pref-tea", fields: ["valid_until"] },
    ]);
    expect(fields().fields["superseded_by"]).toBeNull();
  });

  test("writes nothing again when the restore over a live rule with a successor is repeated", () => {
    brain("store");
    confirm("agent");
    const rows = rowsOf();
    append(ruleSet("human", { superseded_by: "[[pref-coffee]]" }));
    restore(rows, true);
    const before = recordsOfRule().length;
    expect(restore(rows, true).fieldsStanding).toEqual([
      { id: "pref-tea", fields: ["superseded_by"] },
    ]);
    expect(recordsOfRule().length).toBe(before);
  });

  test("clears the successor of a rule the owner superseded, which the restore brings back", () => {
    brain("store");
    confirm("agent");
    const rows = rowsOf();
    const end = {
      superseded_by: "[[pref-coffee]]",
      tombstone_reason: "superseded",
      tombstoned_at: iso(Date.now()),
    };
    append(ruleSet("human", { status: "tombstoned", ...end }));
    expect(restore(rows, true).fieldsStanding).toEqual([]);
    const none = Object.fromEntries(Object.keys(end).map((name) => [name, null]));
    expect(fields().fields).toMatchObject({ status: "confirmed", ...none });
  });

  test("clears the link an earlier merge left on a live rule", () => {
    brain("store");
    confirm("agent");
    const rows = rowsOf().map((row) => ({ ...row, revision: 2 }));
    moveToRetired(env.vault, preferencePath(env.vault, "tea"), "merged-into", {
      now: new Date(Date.now() - DAY),
      retired_by: "[[log]]",
      superseded_by: "[[pref-coffee]]",
      authority: "human",
    });
    // Live again, with the fields of the merge still on it.
    const back = iso(Date.now() + 2000);
    append(ruleSet("human", { status: "confirmed", created_at: back, unconfirmed_until: back }));
    expect(fields().fields).toMatchObject({
      status: "confirmed",
      superseded_by: "[[pref-coffee]]",
    });

    expect(restore(rows, true).fieldsStanding).toEqual([]);
    expect(fields().fields["superseded_by"]).toBeNull();
  });

  test("clears the successor an agent gave a live rule, without naming it", () => {
    brain("store");
    confirm("agent");
    const rows = rowsOf().map((row) => ({ ...row, revision: 2 }));
    append(ruleSet("agent", { superseded_by: "[[pref-coffee]]" }));
    expect(fields().fields["superseded_by"]).toBe("[[pref-coffee]]");

    expect(restore(rows, true).fieldsStanding).toEqual([]);
    expect(fields().fields["superseded_by"]).toBeNull();
  });

  test("does not keep the scope an agent gave a rule that a pass retired", () => {
    brain("store");
    confirm("agent", { scope: "drinks" });
    const rows = rowsOf().map((row) => ({ ...row, scope: null, tags: [] }));
    retire("agent", "stale-no-evidence");

    expect(restore(rows, true).fieldsStanding).toEqual([]);
    expect(rule()?.scope).toBeUndefined();
    expect(rule()?.content_hash).toBe(computeContentHash(WORDS));
  });

  test("clears what an earlier rejection left on a live rule, so a later pass gives its own reason", () => {
    brain("store");
    confirm("agent");
    const rows = rowsOf().map((row) => ({ ...row, revision: 2 }));
    retire("human", "user-rejected", new Date(Date.now() - DAY));
    // A whole live version that ends the retirement without clearing its fields.
    append(
      ruleSet("human", {
        status: "confirmed",
        principle: WORDS,
        created_at: iso(Date.now() + 2000),
        unconfirmed_until: iso(Date.now() + 2000),
      }),
    );
    expect(rule()).toMatchObject({ status: "confirmed" });
    restore(rows, true);
    expect(fields().fields).toMatchObject({ retired_at: null, retired_reason: null });
  });

  test("keeps the successor the owner gave a rule after an earlier rejection", () => {
    brain("store");
    confirm("agent");
    const rows = rowsOf().map((row) => ({ ...row, revision: 2 }));
    retire("human", "user-rejected", new Date(Date.now() - DAY));
    const back = iso(Date.now() + 2000);
    append(ruleSet("human", { status: "confirmed", created_at: back, unconfirmed_until: back }));
    append(ruleSet("human", { superseded_by: "[[pref-coffee]]" }));
    expect(restore(rows, true).fieldsStanding).toEqual([
      { id: "pref-tea", fields: ["superseded_by"] },
    ]);
    expect(fields().fields).toMatchObject({
      superseded_by: "[[pref-coffee]]",
      retired_reason: null,
    });
  });

  test.each(["live", "rejected"] as const)(
    "writes no scope of its own on a %s rule where the bundle names none",
    (state) => {
      brain("store");
      // An agent's own scope stands on a live rule, only the owner's on a rejected one.
      confirm("agent", state === "live" ? { scope: "drinks" } : {});
      if (state === "rejected") append(ruleSet("human", { scope: "drinks" }));
      const rows = rowsOf().map((row) => ({ ...row, revision: 2, scope: null }));
      if (state === "rejected") retire("human", "user-rejected");
      const before = new Set(recordsOfRule().map((r) => r.id));
      restore(rows, true);
      const added = recordsOfRule().filter((r) => !before.has(r.id));
      expect(added.length).toBeGreaterThan(0);
      for (const { body } of added) expect(body["fields"]).not.toHaveProperty("scope");
      expect(rule()).toMatchObject({
        scope: "drinks",
        content_hash: computeContentHash(WORDS, "drinks"),
      });
    },
  );

  test("the edit history and the audit do not say that a scope which stays was removed", () => {
    brain("store");
    confirm("agent");
    const rows = rowsOf().map((row) => ({ ...row, revision: 2, principle: "Prefer water" }));
    append(ruleSet("human", { scope: "drinks" }));
    restore(rows, true);
    expect(rule()).toMatchObject({ scope: "drinks", principle: "Prefer water" });
    const changed = readEditHistory(env.vault, "tea").map((e) => e.field);
    expect(changed).toEqual(["principle"]);
    expect(readPrefAudit(env.vault, "pref-tea").records.at(-1)!.hash_after).toBe(
      computeContentHash("Prefer water", "drinks"),
    );
  });

  test.each(["files", "store"] as const)(
    "does not name an owner the restore itself stamped on a new rule in a brain of %s",
    (kind) => {
      brain(kind);
      confirm("human");
      const rows = rowsOf().map((row) => ({ ...row, id: "pref-new", topic: "new" }));
      mkdirSync(join(env.vault, "Brain"), { recursive: true });
      writeFileSync(
        join(env.vault, "Brain", "_brain.yaml"),
        "schema_version: 1\nintegrity:\n  owner_scope_delivery: warn\n",
      );
      if (kind === "store") {
        append({
          partition: "shared",
          stream: "settings",
          kind: SETTING_SET_KIND,
          agent: "o2b",
          body: { authority: "human", key: "brain.integrity.owner_scope_delivery", value: "warn" },
        });
      }
      appendFileSync(env.configPath, "\nagent_name: restorer\n");
      expect(restore(rows, true)).toMatchObject({ restored: ["pref-new"], fieldsStanding: [] });
      const made = loadPreference(env.vault, "new", { configPath: defaultConfigPath() });
      expect(made).toMatchObject({ owner: "restorer" });
    },
  );

  test("stays on a live page in files, and a retired rule is written anew there", () => {
    brain("files");
    confirm("human");
    const rows = rowsOf().map((row) => ({ ...row, revision: 5 }));
    const page = preferencePath(env.vault, "tea");
    const marks = "visibility: [private]\nexpiration_date: 2099-06-01";
    writeFileSync(page, readFileSync(page, "utf8").replace("\n---\n", `\n${marks}\n---\n`));
    expect(restore(rows, true)).toMatchObject({
      restored: ["pref-tea"],
      fieldsStanding: [{ id: "pref-tea", fields: ["expiration_date", "visibility"] }],
    });
    expect(readFileSync(page, "utf8")).toContain(marks);

    retire("human", "user-rejected");
    expect(restore(rows, true)).toMatchObject({ restored: ["pref-tea"], fieldsStanding: [] });
    expect(readFileSync(page, "utf8")).not.toMatch(/visibility|expiration_date/);
    expect(readFileSync(retiredPath(env.vault, "tea"), "utf8")).toContain(marks);
  });
});

describe("in the store, a rule the owner forgot", () => {
  const forget = (authority: Authority): void =>
    append({
      partition: "shared",
      stream: "events",
      kind: "preference-remove",
      agent: "claude",
      body: { authority, preference: "pref-tea" },
    });

  test("stays forgotten, trusted or not, is named with the reason, and the owner can record it again", () => {
    brain("store");
    confirm("human");
    const rows = rowsOf();
    forget("human");
    const records = recordsOfRule().length;

    for (const trusted of [false, true]) {
      const result = restore(rows, trusted);
      expect(result).toMatchObject({ carried: 1, restored: [], kept: [] });
      expect(result.failed.map((f) => [f.id, f.reason])).toEqual([["pref-tea", "rule_forgotten"]]);
      expect(result.failed[0]!.detail).toContain("stays forgotten, with --trusted-restore too");
      expect(result.failed[0]!.detail).toContain("--force-confirmed");
      expect(rule()).toBeNull();
    }
    expect(recordsOfRule().length).toBe(records);

    confirm("human");
    expect(rule()).toMatchObject({ status: "confirmed", principle: WORDS });
  });

  test.each(["pref-tea ", "pref- tea"])("stays forgotten under the id '%s'", (id) => {
    brain("store");
    confirm("human");
    const rows = rowsOf().map((row) => ({ ...row, id }));
    forget("human");
    const result = restore(rows, false);
    expect(result.restored).toEqual([]);
    expect(result.failed.map((f) => f.reason)).toEqual(["rule_forgotten"]);
    expect(rule()).toBeNull();
  });

  test("is told from one an agent's clean-up removed, which an import brings back as before", () => {
    brain("store");
    confirm("agent");
    const rows = rowsOf();
    forget("agent");
    expect(rule()).toBeNull();
    expect(restore(rows, true).restored).toEqual(["pref-tea"]);
    expect(rule()).toMatchObject({ status: "confirmed" });
  });
});

/** Tombstone the live rule: a record of `authority` in a store, the status on the page in files. */
function tombstone(kind: "files" | "store", authority: Authority): void {
  if (kind === "store") {
    append(ruleSet(authority, { status: "tombstoned" }));
    return;
  }
  const page = preferencePath(env.vault, "tea");
  const text = readFileSync(page, "utf8");
  writeFileSync(page, text.replace("_status: confirmed", "_status: tombstoned"));
}

describe.each([
  ["files", "human", false],
  ["store", "human", false],
  ["store", "agent", false],
  ["store", "agent", true],
] as const)("a rule tombstoned in a brain of %s, by %s, pinned: %s", (kind, authority, pinned) => {
  test("stays tombstoned after an import nobody vouched for, and the row says so", () => {
    brain(kind);
    confirm(authority, { pinned });
    const rows = rowsOf().map((row) => ({ ...row, revision: 2 }));
    tombstone(kind, authority);
    const result = restore(rows);
    expect(result.restored).toEqual([]);
    expect(result.failed.map((f) => f.reason)).toEqual(["rule_retired_by_owner"]);
    expect(result.failed[0]!.detail).toContain("retired by you or tombstoned here");
    expect(rule()).toMatchObject({ status: "tombstoned" });
    expect(restore(rows, true).restored).toEqual(["pref-tea"]);
    expect(rule()).toMatchObject({ status: "confirmed" });
  });

  test("promises no way out where the rule moved on since the backup", () => {
    brain(kind);
    confirm(authority, { pinned });
    const rows = rowsOf();
    confirm(authority, { pinned, revision: 3 }, Date.now(), true);
    tombstone(kind, authority);
    for (const trusted of [false, true]) {
      const { failed } = restore(rows, trusted);
      expect(failed.map((f) => f.reason)).toEqual(["revision_conflict"]);
      expect(failed[0]!.detail).not.toContain("--trusted-restore");
    }
    expect(rule()).toMatchObject({ status: "tombstoned" });
  });
});

test.each([
  ["tombstoned", "rule_retired_by_owner"],
  ["confirmed", "rule_held"],
] as const)(
  "a %s rule with a scope the row names none of is the owner's to restore: %s",
  (state, reason) => {
    brain("store");
    confirm("agent", { scope: "drinks" });
    const rows = rowsOf().map((row) => ({ ...row, scope: null }));
    if (state === "tombstoned") tombstone("store", "agent");
    const { failed } = restore(rows);
    expect(failed.map((f) => f.reason)).toEqual([reason]);
    expect(failed[0]!.detail).toContain("--trusted-restore");
    expect(rule()).toMatchObject({ status: state, scope: "drinks" });
    expect(restore(rows, true).restored).toEqual(["pref-tea"]);
  },
);

test.each(["files", "store"] as const)(
  "in a brain of %s, a rule a pass retired and that was tombstoned then stays so",
  (kind) => {
    brain(kind);
    confirm("agent");
    const rows = rowsOf();
    retire("agent", "stale-no-evidence");
    if (kind === "store") append(ruleSet("agent", { status: "tombstoned" }));
    else {
      const page = retiredPath(env.vault, "tea");
      const text = readFileSync(page, "utf8");
      expect(text).toContain("_status: retired");
      writeFileSync(page, text.replace("_status: retired", "_status: tombstoned"));
    }

    const result = restore(rows);

    expect(result.restored).toEqual([]);
    expect(result.failed.map((f) => f.reason)).toEqual(["rule_retired_by_owner"]);
    expect(rule()?.status).not.toBe("unconfirmed");
    expect(restore(rows, true).restored).toEqual(["pref-tea"]);
  },
);

describe("in the store, a rule the owner merged into another", () => {
  test("is refused in words that are true of it, and a trusted restore brings it back", () => {
    brain("store");
    confirm("human");
    const rows = rowsOf();
    retire("human", "merged-into");
    const { failed } = restore(rows);
    expect(failed.map((f) => f.reason)).toEqual(["rule_retired_by_owner"]);
    expect(failed[0]!.detail).toContain("retired by you or tombstoned here");
    expect(failed[0]!.detail).not.toContain("reject");
    expect(restore(rows, true).restored).toEqual(["pref-tea"]);
  });
});

describe("in the store, a line the owner deleted from a rules page", () => {
  test("is a rejection too, and the owner's new confirmation ends it", () => {
    brain("store");
    confirm("human");
    const rows = rowsOf();
    append(ruleSet("human", { status: "retired" }));
    expect(restore(rows).failed.map((f) => f.reason)).toEqual(["rule_retired_by_owner"]);
    confirm("human");
    expect(rule()).toMatchObject({ status: "confirmed", principle: WORDS });
  });

  test.each(["shared", "private"] as const)(
    "ends with a trusted restore of the old rule, on the pages too, with its history in %s",
    (partition) => {
      brain("store");
      // Older than the deletion, and with a deadline the pages know already:
      // only the cleared retirement says that it is over.
      const then = Date.now() - 90 * DAY;
      confirm("human", {}, then);
      const rows = rowsOf();
      append({ ...ruleSet("human", { unconfirmed_until: iso(then) }), partition });
      append(ruleSet("human", { status: "retired" }));

      expect(restore(rows, true).restored).toEqual(["pref-tea"]);
      expect(rule()).toMatchObject({ status: "confirmed", principle: WORDS });
      const shared = readPartition(partitionDir(env.storeRoot, "shared")).flatMap((s) => s.records);
      expect(foldPreferences(shared).preferences.get("pref-tea")!.fields["status"]).toBe(
        "confirmed",
      );
    },
  );
});

// ----- the store's own reading ----------------------------------------------

function ruleSet(authority: Authority, fields: Record<string, unknown>): AppendInput {
  return {
    partition: "shared",
    stream: "events",
    kind: "preference-set",
    agent: "claude",
    body: { authority, preference: "pref-tea", fields },
  };
}

/** What 2.6.4 wrote for `o2b brain feedback --force-confirmed`: two records. */
function confirmedBy264(at: string, cleared: ReadonlyArray<string> = []): AppendInput[] {
  const derived = new Set(["revision", "content_hash"]);
  const nulls = (own: boolean) =>
    Object.fromEntries(cleared.filter((n) => derived.has(n) !== own).map((n) => [n, null]));
  return [
    ruleSet("human", {
      created_at: at,
      unconfirmed_until: at,
      tags: ["brain", "brain/preference", "brain/topic/tea"],
      topic: "tea",
      principle: WORDS,
      pinned: false,
      ...nulls(true),
    }),
    ruleSet("agent", {
      confirmed_at: at,
      status: "confirmed",
      evidenced_by: ["[[sig-2026-05-01-tea]]"],
      last_evidence_at: null,
      confidence: "low",
      confidence_value: 0,
      ...nulls(false),
    }),
  ];
}

/** What 2.6.4 wrote for an import without `--trusted-restore`: the whole row, reset. */
const resetBy264 = (created: string, until: string): AppendInput =>
  ruleSet("agent", {
    created_at: created,
    unconfirmed_until: until,
    confirmed_at: null,
    tags: ["brain", "brain/preference", "brain/topic/tea"],
    topic: "tea",
    principle: WORDS,
    status: "unconfirmed",
    evidenced_by: ["[[sig-2026-05-01-tea]]"],
    last_evidence_at: null,
    confidence: "low",
    confidence_value: 0,
    pinned: false,
    revision: 0,
  });

const retiredBy264 = (authority: Authority, at: string, reason: string): AppendInput =>
  ruleSet(authority, {
    topic: "tea",
    principle: WORDS,
    tags: ["brain", "brain/retired", "brain/topic/tea"],
    pinned: false,
    status: "retired",
    retired_at: at,
    retired_reason: reason,
    retired_by: "[[log]]",
  });

const RETIRE_FIELDS = ["retired_at", "retired_reason", "retired_by"];

describe("a store 2.6.4 wrote", () => {
  test("a confirmed rule its import reset gets the trial it was given, and a pass with nothing to do writes nothing", () => {
    brain("store");
    const now = Date.now();
    const until = iso(now + 13 * DAY);
    append(...confirmedBy264(iso(now - 90 * DAY)), resetBy264(iso(now - 90 * DAY), until));
    expect(rule()).toMatchObject({ status: "unconfirmed", unconfirmed_until: until });

    dream(env.vault, { now: new Date(now) });
    expect(rule()).toMatchObject({ status: "unconfirmed", unconfirmed_until: until });
    const written = recordsOfRule().length;
    dream(env.vault, { now: new Date(now + 60_000) });
    expect(recordsOfRule().length).toBe(written);

    dream(env.vault, { now: new Date(now + 14 * DAY) });
    expect(retiredRule()).toMatchObject({ retired_reason: "expired-unconfirmed" });
  }, 30_000);

  test("a confirmed rule its import reset is promoted by evidence inside that trial", () => {
    brain("store");
    const now = Date.now();
    append(
      ...confirmedBy264(iso(now - 90 * DAY)),
      resetBy264(iso(now - 90 * DAY), iso(now + 13 * DAY)),
    );
    appendApplyEvidence(
      env.vault,
      { pref_id: "tea", artifact: "Daily/one.md", result: "applied", agent: "claude" },
      { platformDirsEnv: processDirsEnv(), now: new Date(now) },
    );
    dream(env.vault, { now: new Date(now + 60_000) });
    expect(retiredRule()).toBeNull();
    expect(rule()).toMatchObject({ status: "confirmed", applied_count: 1 });
  }, 30_000);

  test("a rule a pass retired and the owner recorded again reads, and a pass over it writes nothing twice", () => {
    brain("store");
    const now = Date.now();
    const again = iso(now - DAY);
    append(
      ...confirmedBy264(iso(now - 90 * DAY)),
      resetBy264(iso(now - 90 * DAY), iso(now - 2 * DAY)),
      retiredBy264("agent", iso(now - 2 * DAY), "expired-unconfirmed"),
      ...confirmedBy264(again, [...RETIRE_FIELDS, "revision"]),
    );
    expect(rule()).toMatchObject({ status: "confirmed", confirmed_at: again, revision: 0 });

    dream(env.vault, { now: new Date(now) });
    expect(rule()).toMatchObject({ status: "confirmed" });
    const written = recordsOfRule().length;
    dream(env.vault, { now: new Date(now + 60_000) });
    expect(recordsOfRule().length).toBe(written);
  }, 30_000);

  test("a rule the owner rejected and confirmed again reads, exports and can be retired again", () => {
    brain("store");
    const now = Date.now();
    append(
      ...confirmedBy264(iso(now - 90 * DAY)),
      retiredBy264("human", iso(now - 5 * DAY), "user-rejected"),
      ...confirmedBy264(iso(now), [...RETIRE_FIELDS, "revision"]),
    );
    expect(rule()).toMatchObject({ status: "confirmed", principle: WORDS });
    expect(rowsOf().map((row) => row.status)).toEqual(["confirmed"]);

    retire("agent", "stale-no-evidence");
    expect(rule()).toBeNull();
    expect(retiredRule()).toMatchObject({ retired_reason: "stale-no-evidence" });
  });
});

test("a rule that went stale and is learned again is not held to its first deadline", () => {
  brain("store");
  const now = Date.now();
  confirm("human", {}, now - 90 * DAY);
  retire("agent", "stale-no-evidence");
  const until = iso(now + 14 * DAY);
  // What a pass writes for a topic its signals carry again.
  confirm("agent", { status: "unconfirmed", confirmed_at: null, unconfirmed_until: until });
  expect(rule()).toMatchObject({ status: "unconfirmed", unconfirmed_until: until });
  dream(env.vault, { now: new Date(now + DAY) });
  expect(rule()).toMatchObject({ status: "unconfirmed", unconfirmed_until: until });
});
