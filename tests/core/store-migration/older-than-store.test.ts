/**
 * An import gives a file the time of the import. A file left in the vault
 * must not win by it over what was written or removed in the store after the
 * file: it is imported once, as an earlier version, and the report names it.
 * A file edited after the store's text still wins, as a late line does.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { readPinnedContext, writePinnedContext } from "../../../src/core/delivery/pinned.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { STORE_DUAL_WRITE_ENV } from "../../../src/core/store/constants.ts";
import { foldPreferences } from "../../../src/core/store/fold-preferences.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { migratedMark } from "../../../src/core/store/lane-records.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import type { Machine } from "./fixtures/fleet.ts";
import {
  asPerson,
  BY_PERSON,
  endFleet,
  expectSetAside,
  FAST,
  file,
  HOUR,
  lateImport,
  onFiles,
  PAGE,
  read,
  remove,
  switched,
  switchedAndNext,
  sync,
  text,
  versions,
  write,
} from "./fixtures/left-files.ts";
import { runMigration } from "./fixtures/migrate.ts";
import { rollback } from "./fixtures/outcome.ts";

const { rewriteStorePreference, storePreferencePages, writePreferencePageText } =
  await openRules().preferencePages();

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
afterEach(endFleet);

describe("a file the store never took in", () => {
  test.each([
    ["older than the text", -HOUR, ""],
    ["whose sync gave it a later time", HOUR, ""],
    ["that a person wrote", -HOUR, BY_PERSON],
  ])("%s does not cover the text of the store", (_, ms, more) => {
    const a = switched();
    write(a, text("the cove"));
    write(a, text("the pier"));
    file(a, PAGE, text("the north shore", more), ms);
    expectSetAside(a, text("the pier"));
    expect(versions(a)).toEqual(["the cove", "the pier", "the north shore"]);
  });

  test("is taken in as the page where the store holds none", () => {
    const a = switched();
    file(a, PAGE, text("the north shore"), -HOUR);
    expect(lateImport(a).named).toEqual([]);
    expect(read(a)).toBe(text("the north shore"));
  });

  test("does not bring back a page a person removed, and one an agent removed only when written later", () => {
    const a = switched();
    write(a, text("the pier"));
    asPerson(() => remove(a));
    file(a, PAGE, text("the north shore", BY_PERSON), HOUR);
    expectSetAside(a, null);

    const other = "Brain/notes/gulls.md";
    const gone = "Brain/notes/skuas.md";
    for (const rel of [other, gone]) {
      write(a, text("the pier"), rel);
      remove(a, rel);
    }
    file(a, other, text("the dunes"), HOUR);
    file(a, gone, text("the dunes"), -HOUR);
    expect(lateImport(a).named).toEqual([gone]);
    expect([read(a, other), read(a, gone)]).toEqual([text("the dunes"), null]);
  });

  test("on a later machine that migrates its own vault", () => {
    const [a, b] = switchedAndNext();
    write(a, text("the pier"));
    sync(a, b);
    file(b, PAGE, text("the north shore"), -HOUR);
    const { named, shown } = lateImport(b);
    expect(named).toEqual([PAGE]);
    expect(shown).toContain(`  ${PAGE}\n`);
    expect(read(b)).toBe(text("the pier"));
    expect(versions(b)).toEqual(["the pier", "the north shore"]);
  });
});

describe("a file the store took in before", () => {
  test("wins when it was edited after the text of the store, and only then", () => {
    const a = switched();
    file(a, PAGE, text("the cove"), -3 * HOUR);
    lateImport(a);
    write(a, text("the pier"));
    file(a, PAGE, text("the north shore"), -HOUR);
    expectSetAside(a, text("the pier"));
    file(a, PAGE, text("the dunes"), HOUR);
    expect(lateImport(a).named).toEqual([]);
    expect(read(a)).toBe(text("the dunes"));
  });

  test("wins when a rollback brought the files back and one was edited", () => {
    const a = switched();
    write(a, text("the pier"));
    rollback(a.vault);
    file(a, PAGE, text("the dunes"), HOUR);
    a.use();
    const again = runMigration(a.vault, FAST);
    expect([again.ok, again.older_than_store]).toEqual([true, undefined]);
    expect(read(a)).toBe(text("the dunes"));
  });

  test("is kept aside by a rollback when the store holds a later text", () => {
    const a = switched();
    write(a, text("the pier"));
    file(a, PAGE, text("the north shore"), -HOUR);
    lateImport(a);
    const { legacy_tree_kept: kept } = rollback(a.vault);
    expect(readFileSync(join(a.vault, PAGE), "utf8")).toBe(text("the pier"));
    expect(readFileSync(join(kept!, PAGE), "utf8")).toBe(text("the north shore"));
  });

  test("wins over the copy a machine wrote beside it, when a person edited the file since", () => {
    const a = onFiles().machine("dev-a");
    process.env[STORE_DUAL_WRITE_ENV] = "1";
    write(a, text("the cove"));
    file(a, PAGE, text("the dunes"), HOUR);
    const done = runMigration(a.vault, FAST);
    expect([done.ok, done.older_than_store]).toEqual([true, undefined]);
    expect(read(a)).toBe(text("the dunes"));
  });

  test("comes back after a removal a machine wrote beside the files", () => {
    const a = onFiles().machine("dev-a");
    process.env[STORE_DUAL_WRITE_ENV] = "1";
    write(a, text("the pier"));
    remove(a);
    file(a, PAGE, text("the dunes"), -HOUR);
    const done = runMigration(a.vault, FAST);
    expect([done.ok, done.older_than_store]).toEqual([true, undefined]);
    expect(read(a)).toBe(text("the dunes"));
  });

  test("does not win over a later text of a machine that has not recorded its switch", () => {
    const a = onFiles().machine("dev-a");
    process.env[STORE_DUAL_WRITE_ENV] = "1";
    write(a, text("the pier"));
    file(a, PAGE, text("the north shore"), -HOUR);
    const done = runMigration(a.vault, FAST);
    expect([done.ok, done.older_than_store]).toEqual([true, [PAGE]]);
    expect(read(a)).toBe(text("the pier"));
    expect(versions(a)).toEqual(["the pier", "the north shore"]);
  });
});

describe("a rule and the pinned context", () => {
  const RULE = "Brain/preferences/pref-terns.md";
  const rule = (principle: string): string =>
    `---\nid: pref-terns\nkind: brain-preference\nprinciple: ${principle}\n_status: confirmed\n---\n\nProse.\n`;
  const inStore = (m: Machine, kind: string, body: Record<string, unknown>): void =>
    void appendRecord(m.store(), {
      partition: "shared",
      stream: "events",
      kind,
      agent: "tester",
      body,
    });
  const principle = (m: Machine): unknown =>
    foldPreferences(m.records()).preferences.get("pref-terns")?.fields["principle"];

  test("keep the words the store holds", () => {
    const a = switched();
    inStore(a, "preference-set", {
      authority: "agent",
      preference: "pref-terns",
      fields: { principle: "Count at dusk.", status: "confirmed" },
    });
    file(a, RULE, rule("Count at dawn."), -HOUR);
    writePinnedContext(a.vault, "Of the store.");
    file(a, "Brain/pinned.md", "Of the file.\n", -HOUR);
    expect(lateImport(a).named).toEqual(["Brain/pinned.md", RULE]);
    expect(principle(a)).toBe("Count at dusk.");
    expect(readPinnedContext(a.vault).content).toBe("Of the store.");
  });

  test("a rule of which the store holds the counts alone takes its words from the file", () => {
    const a = switched();
    inStore(a, "preference-set", {
      authority: "agent",
      preference: "pref-terns",
      fields: { applied_count: 3 },
    });
    file(a, RULE, rule("Count at dawn."), -HOUR);
    expect(lateImport(a).named).toEqual([]);
    expect(principle(a)).toBe("Count at dawn.");
  });

  test("a rule edited in its file wins over a later change of its state alone", () => {
    const a = switched();
    file(a, RULE, rule("Count at noon."), -3 * HOUR);
    lateImport(a);
    // A dream pass that writes the rule whole, with the words it had.
    inStore(a, "preference-set", {
      authority: "agent",
      preference: "pref-terns",
      fields: { principle: "Count at noon.", applied_count: 3, confidence: "high" },
    });
    file(a, RULE, rule("Count at dawn."), -HOUR);
    expect(lateImport(a).named).toEqual([]);
    expect(principle(a)).toBe("Count at dawn.");
  });

  const ruleOf = (words: string, more = "", status = "confirmed"): string =>
    `---\nid: pref-terns\nkind: brain-preference\ntopic: terns\ncreated_at: 2026-01-01T00:00:00Z\nprinciple: ${words}\n_status: ${status}\n${more}---\n\nProse.\n`;
  const fieldsOf = (m: Machine): Record<string, unknown> => ({
    ...foldPreferences(m.records()).preferences.get("pref-terns")?.fields,
  });
  const change = (m: Machine, more: Record<string, unknown>): void => {
    const page = storePreferencePages(m.vault).find((p) => p.slug === "terns")!;
    rewriteStorePreference(m.vault, page, { ...page.meta, ...more } as typeof page.meta);
  };

  test.each([
    ["a field an agent added", (m: Machine) => change(m, { scope: "birds" })],
    ["a pin of a person", (m: Machine) => asPerson(() => change(m, { pinned: true }))],
  ])("%s does not make a page of its own of a rule that came from a file", (_, more) => {
    const a = switched();
    file(a, RULE, ruleOf("Count at noon."), -3 * HOUR);
    lateImport(a);
    more(a);
    file(a, RULE, ruleOf("Count at dawn."), HOUR);
    expect(lateImport(a).named).toEqual([]);
    expect(principle(a)).toBe("Count at dawn.");
  });

  test("an old file adds no field to a rule of the store", () => {
    const a = switched();
    writePreferencePageText(a.vault, "terns", ruleOf("Count at dusk."));
    const before = fieldsOf(a);
    file(a, RULE, ruleOf("Count at dawn.", "expiration_date: 2026-02-01\nscope: gulls\n"), -HOUR);
    expect(lateImport(a).named).toEqual([RULE]);
    expect(fieldsOf(a)).toEqual(before);
    const kept = a.records().find((r) => migratedMark(r)?.key === RULE);
    expect([kept?.scope, kept?.body["acted_by"]]).toEqual([null, "agent"]);
  });

  test.each([
    ["an agent", "retired", "", (run: () => void) => run()],
    ["a person", "quarantine", "pinned: true\n", asPerson],
  ])(
    "the later state of a rule %s set stays beside the same words of a file",
    (_, state, more, by) => {
      const [a, b] = switchedAndNext();
      a.use();
      file(a, RULE, ruleOf("Count at noon.", more), -9 * HOUR);
      lateImport(a);
      by(() => change(a, { _status: state }));
      sync(a, b);
      file(b, RULE, ruleOf("Count at noon.", `${more}expiration_date: 2026-02-01\n`), -5 * HOUR);
      expect(lateImport(b).named).toEqual([RULE]);
      const now = fieldsOf(b);
      expect(now).toMatchObject({ status: state, principle: "Count at noon." });
      // The state is one unit: nothing of the older one of the file is mixed into it.
      expect(now["expiration_date"]).toBeUndefined();
    },
  );
});
