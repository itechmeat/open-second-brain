/**
 * An import gives a file the time of the import. A file left in the vault
 * must not win by it over what was written or removed in the store after the
 * file: it is imported once, as an earlier version, and the report names it.
 * A file edited after the store's text still wins, as a late line does.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { renderOutcome } from "../../../src/cli/brain/verbs/migrate-store.ts";
import { readPinnedContext, writePinnedContext } from "../../../src/core/delivery/pinned.ts";
import {
  clearOriginChannel,
  ORIGIN_CHANNEL,
  setOriginChannel,
} from "../../../src/core/origin-channel.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { STORE_DUAL_WRITE_ENV } from "../../../src/core/store/constants.ts";
import { foldPreferences } from "../../../src/core/store/fold-preferences.ts";
import { readLaneText, removeLanePage, writeLaneText } from "../../../src/core/store/lane-pages.ts";
import { foldLaneEntries, migratedMark } from "../../../src/core/store/lane-records.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { makeFleet, type Fleet, type Machine } from "./fixtures/fleet.ts";
import { runMigration } from "./fixtures/migrate.ts";
import { migrateStore, rollback, type MigrateStoreOutcome } from "./fixtures/outcome.ts";
import { filesBelow } from "./fixtures/stopped-fs.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const FAST = { settleMs: 0 } as const;
const PAGE = "Brain/notes/terns.md";
const HOUR = 3600_000;

const savedDual = process.env[STORE_DUAL_WRITE_ENV];
let fleet: Fleet | null = null;
afterEach(() => {
  if (savedDual === undefined) delete process.env[STORE_DUAL_WRITE_ENV];
  else process.env[STORE_DUAL_WRITE_ENV] = savedDual;
  fleet?.cleanup();
  fleet = null;
});

const text = (word: string, more = ""): string =>
  `---\nkind: note\n${more}---\n\nThey nest at ${word}.\n`;

/** The first machine of a vault, migrated and switched; every file of its tree can be read. */
function switched(names: ReadonlyArray<string> = ["dev-a"]): Machine {
  fleet = makeFleet(names);
  const a = fleet.machine(names[0]!);
  a.use();
  for (const path of filesBelow(join(a.vault, "Brain", "log"))) {
    if (readFileSync(path, "utf8").includes("{not json")) rmSync(path);
  }
  expect(runMigration(a.vault, FAST).ok).toBe(true);
  a.use();
  return a;
}

/** A file at `rel`, last written `ms` from now. */
function file(m: Machine, rel: string, content: string, ms: number): void {
  const path = join(m.vault, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  const at = new Date(Date.now() + ms);
  utimesSync(path, at, at);
}

function asPerson(run: () => void): void {
  setOriginChannel(ORIGIN_CHANNEL.cli);
  try {
    run();
  } finally {
    clearOriginChannel();
  }
}

const read = (m: Machine, rel = PAGE): string | null => readLaneText(m.vault, join(m.vault, rel));
const write = (m: Machine, content: string, rel = PAGE): void =>
  void writeLaneText(m.vault, join(m.vault, rel), content);
const remove = (m: Machine): void =>
  void removeLanePage(m.vault, join(m.vault, PAGE), SNAPSHOT_GATE);

/** The versions the store holds of the page, as words. */
const versions = (m: Machine): string[] =>
  (foldLaneEntries(m.records()).entries.get("notes/terns.md") ??
    foldLaneEntries(m.records()).entries.get("notes/terns"))!.history.flatMap(({ value }) =>
    typeof value === "symbol" ? ["(removed)"] : [/nest at (.+)\./.exec(value.text)![1]!],
  );

/** The import of late writes, which must settle, and the files it names as older. */
function lateImport(m: Machine): { named: ReadonlyArray<string>; shown: string; imported: number } {
  const outcome: MigrateStoreOutcome = migrateStore(m.vault, FAST);
  if (outcome.mode !== "transition") throw new Error(`unexpected ${outcome.mode}`);
  expect([outcome.ok, outcome.converged]).toEqual([true, true]);
  return {
    named: outcome.older_than_store ?? [],
    shown: renderOutcome(outcome),
    imported: outcome.imported,
  };
}

/** The file is in the store once, below what stands there, and no later import takes it in again. */
function expectSetAside(m: Machine, stands: string | null, rel = PAGE): void {
  const first = lateImport(m);
  expect(first.named).toEqual([rel]);
  expect(first.shown).toContain(`  ${rel}\n`);
  expect(read(m, rel)).toBe(stands);
  const marked = (): number =>
    m.records().filter((r) => migratedMark(r)?.key === rel && migratedMark(r)?.part === 0).length;
  const once = marked();
  const second = lateImport(m);
  expect([second.imported, second.named, marked()]).toEqual([0, [], once]);
  expect(second.shown).not.toContain(rel);
  expect(read(m, rel)).toBe(stands);
}

describe("a file the store never took in", () => {
  test.each([
    ["older than the text", -HOUR, ""],
    ["whose sync gave it a later time", HOUR, ""],
    ["that records a person's decision", -HOUR, "pinned: true\n"],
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
    file(a, PAGE, text("the north shore", "pinned: true\n"), HOUR);
    expectSetAside(a, null);

    const other = "Brain/notes/gulls.md";
    const gone = "Brain/notes/skuas.md";
    for (const rel of [other, gone]) {
      write(a, text("the pier"), rel);
      removeLanePage(a.vault, join(a.vault, rel), SNAPSHOT_GATE);
    }
    file(a, other, text("the dunes"), HOUR);
    file(a, gone, text("the dunes"), -HOUR);
    expect(lateImport(a).named).toEqual([gone]);
    expect([read(a, other), read(a, gone)]).toEqual([text("the dunes"), null]);
  });

  test("on a later machine that migrates its own vault", () => {
    const a = switched(["dev-a", "dev-b"]);
    write(a, text("the pier"));
    const b = fleet!.machine("dev-b");
    fleet!.syncVaultFile("dev-a", "dev-b", "Brain/vault-id.json");
    fleet!.syncStore("dev-a", "dev-b");
    file(b, PAGE, text("the north shore"), -HOUR);
    b.use();
    const outcome = migrateStore(b.vault, FAST);
    if (outcome.mode !== "migration") throw new Error(`unexpected ${outcome.mode}`);
    expect([outcome.ok, outcome.role, outcome.older_than_store]).toEqual([true, "later", [PAGE]]);
    expect(renderOutcome(outcome)).toContain(`  ${PAGE}\n`);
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
    fleet = makeFleet(["dev-a"]);
    const a = fleet.machine("dev-a");
    a.use();
    process.env[STORE_DUAL_WRITE_ENV] = "1";
    write(a, text("the cove"));
    file(a, PAGE, text("the dunes"), HOUR);
    const done = runMigration(a.vault, FAST);
    expect([done.ok, done.older_than_store]).toEqual([true, undefined]);
    expect(read(a)).toBe(text("the dunes"));
  });

  test("comes back after a removal a machine wrote beside the files", () => {
    fleet = makeFleet(["dev-a"]);
    const a = fleet.machine("dev-a");
    a.use();
    process.env[STORE_DUAL_WRITE_ENV] = "1";
    write(a, text("the pier"));
    remove(a);
    file(a, PAGE, text("the dunes"), -HOUR);
    const done = runMigration(a.vault, FAST);
    expect([done.ok, done.older_than_store]).toEqual([true, undefined]);
    expect(read(a)).toBe(text("the dunes"));
  });

  test("does not win over a later text of a machine that has not recorded its switch", () => {
    fleet = makeFleet(["dev-a"]);
    const a = fleet.machine("dev-a");
    a.use();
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
});
