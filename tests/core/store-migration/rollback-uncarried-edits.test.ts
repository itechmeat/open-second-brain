/**
 * What a rollback does with files its import cannot carry: an edit of an
 * accepted skill, of `_brain.yaml` or of a link is in neither the store nor
 * the snapshot, so it is copied aside and named before the restore replaces
 * it. And a replay writes nowhere a link leads out of `Brain/`.
 */
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";

import { exportRecords } from "../../../src/core/store-migration/exporters.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { makeFleet, type Fleet, type Machine } from "./fixtures/fleet.ts";
import { runMigration } from "./fixtures/migrate.ts";
import { rollback } from "./fixtures/outcome.ts";
import { filesBelow } from "./fixtures/stopped-fs.ts";
import { MIGRATION_HOST } from "../../helpers/store-migration-operations.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let fleet: Fleet | null = null;
afterEach(() => {
  fleet?.cleanup();
  fleet = null;
});

const SKILL = "Brain/skills/mine/SKILL.md";
const NEW_SKILL = "Brain/skills/new/SKILL.md";
const CONFIG = "Brain/_brain.yaml";

/** A switched machine whose legacy tree every import reads in full. */
function switched(): Machine {
  fleet = makeFleet(["dev-a"]);
  const a = fleet.machine("dev-a");
  a.use();
  const log = join(a.vault, "Brain", "log");
  for (const path of filesBelow(log)) {
    if (readFileSync(path, "utf8").includes("{not json")) rmSync(path);
  }
  a.write(SKILL, "# Mine\n");
  expect(runMigration(a.vault, { settleMs: 0 }).ok).toBe(true);
  a.use();
  return a;
}

/** One preference set in the store after the switch. */
function preference(a: Machine): ReturnType<typeof appendRecord>["record"] {
  return appendRecord(a.store(), {
    partition: "shared",
    stream: "events",
    kind: "preference-set",
    agent: "t",
    body: { authority: "human", preference: "pref-since", fields: { principle: "Since" } },
  }).record;
}

describe("a legacy file no import carries, changed after the switch", () => {
  test("nothing changed: nothing is copied aside", () => {
    expect(rollback(switched().vault).legacy_tree_kept).toBeNull();
  });

  test("an edited and a new skill, and a config, are kept and named", () => {
    const a = switched();
    const config = "# edited on the older machine\n";
    const edits = { [SKILL]: "# Mine, edited\n", [NEW_SKILL]: "# New\n", [CONFIG]: config };
    for (const [rel, text] of Object.entries(edits)) a.write(rel, text);
    // The import carries this one: it comes back by the replay, not as a copy.
    a.write("Brain/preferences/pref-late.md", "---\nid: pref-late\nprinciple: Late\n---\n");
    const kept = rollback(a.vault).legacy_tree_kept;
    expect(kept).not.toBeNull();
    for (const [rel, text] of Object.entries(edits)) {
      expect(readFileSync(join(kept!, ...rel.split("/")), "utf8")).toBe(text);
    }
    expect(filesBelow(kept!)).toHaveLength(3);
    expect(readFileSync(join(a.vault, SKILL), "utf8")).toBe("# Mine\n");
    expect(existsSync(join(a.vault, "Brain/preferences/pref-late.md"))).toBe(true);
  });

  // Opened by the look for cut files, by the comparison with the snapshot, then copied.
  for (const [step, call, nth] of [
    ["looked at", "openSync", 1],
    ["compared", "openSync", 2],
    ["copied", "cpSync", 1],
  ] as const) {
    test(`a file gone while it is ${step} does not stop the rollback`, () => {
      const a = switched();
      const path = join(a.vault, ...SKILL.split("/"));
      // Of the same length, so that only its bytes tell it apart.
      a.write(SKILL, "# Mini\n");
      const real = fs[call] as (...args: unknown[]) => unknown;
      let calls = 0;
      const spy = spyOn(fs, call).mockImplementation(((...args: unknown[]) => {
        if (String(args[0]) === path && (calls += 1) === nth) rmSync(path);
        return real(...args);
      }) as never);
      try {
        expect(rollback(a.vault).legacy_tree_kept).toBeNull();
      } finally {
        spy.mockRestore();
      }
      expect(calls).toBeGreaterThanOrEqual(nth);
      expect(readFileSync(path, "utf8")).toBe("# Mine\n");
    });
  }

  test("a file gone before its turn to be copied aside does not stop the rollback", () => {
    const a = switched();
    a.write(SKILL, "# Mine, edited\n");
    a.write(NEW_SKILL, "# New\n");
    const gone = join(a.vault, ...NEW_SKILL.split("/"));
    const real = fs.cpSync;
    const spy = spyOn(fs, "cpSync").mockImplementation(((...args: Parameters<typeof fs.cpSync>) => {
      real(...args);
      if (String(args[1]).includes("rollback-kept")) rmSync(gone, { force: true });
    }) as never);
    let kept: string | null;
    try {
      kept = rollback(a.vault).legacy_tree_kept;
    } finally {
      spy.mockRestore();
    }
    expect(filesBelow(kept!)).toEqual([join(kept!, ...SKILL.split("/"))]);
  });

  test.skipIf(IS_WINDOWS)("a page that became a link is kept as that link", () => {
    const a = switched();
    const page = join(a.vault, ...SKILL.split("/"));
    unlinkSync(page);
    symlinkSync(join(fleet!.parent, "elsewhere.md"), page);
    const kept = rollback(a.vault).legacy_tree_kept;
    expect(lstatSync(join(kept!, ...SKILL.split("/"))).isSymbolicLink()).toBe(true);
    expect(lstatSync(page).isFile()).toBe(true);
  });
});

describe("a link that leads out of Brain/ when records are written back", () => {
  test("a resumed rollback refuses while Brain/ is a link, then finishes", () => {
    const a = switched();
    preference(a);
    const afterReplayed = (): never => {
      throw new Error("stopped");
    };
    expect(() => rollback(a.vault, { hooks: { afterReplayed } })).toThrow("stopped");
    a.use();
    const brain = join(a.vault, "Brain");
    // Inside the vault: a link out of it is refused as soon as the vault id is read.
    const outside = join(a.vault, "outside");
    renameSync(brain, `${outside}-real`);
    mkdirSync(outside);
    symlinkSync(outside, brain, "junction");
    expect(() => rollback(a.vault)).toThrow(/leads out of the vault by a link/);
    expect(readdirSync(outside)).toEqual([]);
    unlinkSync(brain);
    renameSync(`${outside}-real`, brain);
    a.use();
    rollback(a.vault);
    expect(existsSync(join(brain, "preferences", "pref-since.md"))).toBe(true);
  });

  test("a preference is refused, and named, when its folder is one", () => {
    const a = switched();
    const record = preference(a);
    const outside = join(fleet!.parent, "outside");
    mkdirSync(outside);
    rmSync(join(a.vault, "Brain", "preferences"), { recursive: true });
    symlinkSync(outside, join(a.vault, "Brain", "preferences"), "junction");
    const written: string[] = [];
    const refused = exportRecords(
      a.vault,
      "dev-a",
      { records: [record], all: [record] },
      {
        done: new Set(),
        started: new Map(),
        onStart: () => {},
        onRecord: (r) => written.push(r.id),
      },
      MIGRATION_HOST.preferenceText,
    );
    expect(refused.map((r) => r.id)).toEqual([record.id]);
    expect(written).toEqual([]);
    expect(readdirSync(outside)).toEqual([]);
  });

  test("a link put there while the records are written stops the write", () => {
    const a = switched();
    // Written straight below Brain/, by no path a record names.
    const record = appendRecord(a.store(), {
      partition: "shared",
      stream: "events",
      kind: "pinned-set",
      agent: "t",
      body: { authority: "human", content: "Pinned since" },
    }).record;
    const outside = join(fleet!.parent, "outside");
    mkdirSync(outside);
    const swap = (): void => {
      rmSync(join(a.vault, "Brain"), { recursive: true });
      symlinkSync(outside, join(a.vault, "Brain"), "junction");
    };
    expect(() =>
      exportRecords(
        a.vault,
        "dev-a",
        { records: [record], all: [record] },
        { done: new Set(), started: new Map(), onStart: () => {}, onRecord: swap },
        MIGRATION_HOST.preferenceText,
      ),
    ).toThrow(/leads out of/);
    expect(readdirSync(outside)).toEqual([]);
  });
});
