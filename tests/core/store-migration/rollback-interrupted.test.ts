/**
 * A rollback stopped while it restores the legacy tree: whatever the stop
 * left, the rollback run again ends with every page as it was before the
 * migration, takes no half copied page for an edit, and loses no edit made
 * between the two runs.
 */
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

import { BRAIN_RESTORE_STAGING_PREFIX } from "../../../src/core/brain/path-constants.ts";
import { isAtomicWriteTemp } from "../../../src/core/fs-atomic.ts";
import { writeVaultIdentity } from "../../../src/core/brain/vault-identity.ts";
import { migrationGatePath, readMigrationGate } from "../../../src/core/migration-gate.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import {
  readMigrationBackup,
  restoreMigrationBackups,
} from "../../../src/core/store-migration/backup.ts";
import {
  migrationDir,
  readMigrationState,
  ROLLBACK_RESTORE_FILE,
  ROLLBACK_STATE_FILE,
} from "../../../src/core/store-migration/journal.ts";
import { LEGACY_TREE_REMOVED_KIND } from "../../../src/core/store-migration/migration-records.ts";
import {
  RollbackRefusedError,
  type RollbackResult,
} from "../../../src/core/store-migration/rollback.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { makeFleet, type Fleet, type Machine } from "./fixtures/fleet.ts";
import { runMigration } from "./fixtures/migrate.ts";
import { rollback } from "./fixtures/outcome.ts";
import { cutInHalf, STOPPED, stopFs, treeOf, type StoppedFs } from "./fixtures/stopped-fs.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const PAGE = "preferences/pref-open.md";
const LOG = "log/2026-11-01.dev-a.jsonl";

const temp = tempDirs();

let fleet: Fleet | null = null;
let faults: StoppedFs | null = null;
afterEach(() => {
  faults?.restore();
  faults = null;
  fleet?.cleanup();
  fleet = null;
});

interface Migrated {
  readonly a: Machine;
  readonly brain: string;
  readonly vaultId: string;
  /** The legacy tree before the migration. */
  readonly before: Map<string, string>;
  /** Files the migration itself added to the tree. */
  readonly own: ReadonlyArray<string>;
}

function migrated(prepare?: (vault: string) => void): Migrated {
  fleet = makeFleet(["dev-a"]);
  const a = fleet.machine("dev-a");
  a.use();
  const identity = writeVaultIdentity(a.vault);
  prepare?.(a.vault);
  const brain = join(a.vault, "Brain");
  const before = treeOf(brain);
  expect(runMigration(a.vault, { settleMs: 0 }).ok).toBe(true);
  const own = [...legacyTree(brain).keys()].filter((rel) => !before.has(rel));
  return { a, brain, vaultId: identity.vault_id, before, own };
}

/** The legacy tree now, without the snapshot archives. */
function legacyTree(brain: string): Map<string, string> {
  return new Map([...treeOf(brain)].filter(([rel]) => !rel.startsWith(".snapshots/")));
}

function expectRestored(m: Migrated, result: RollbackResult, edits: Record<string, string> = {}) {
  const now = legacyTree(m.brain);
  // The log row of the migration's own snapshot, written after the switch.
  for (const rel of m.own) now.delete(rel);
  for (const [rel, text] of m.before) {
    if (edits[rel] === undefined) expect([rel, now.get(rel)]).toEqual([rel, text]);
  }
  expect([...now.keys()].toSorted()).toEqual(
    [...new Set([...m.before.keys(), ...Object.keys(edits)])].toSorted(),
  );
  for (const [rel, wanted] of Object.entries(edits)) expect(now.get(rel)).toContain(wanted);
  // No legacy page came back as a record written after the switch.
  const written = new Map(m.a.records().map((r) => [r.id, r.kind]));
  const pages = result.replayed.filter((id) => written.get(id) !== "log-event");
  expect(pages.length).toBe(Object.keys(edits).length);
  expect(readMigrationGate()).toBeNull();
}

/** The gate a killed rollback leaves: its own run id, a process that is gone. */
function leaveDeadGate(m: Migrated): void {
  const read = readMigrationState(migrationDir(m.a.store()));
  if (read.kind !== "state") throw new Error("no migration state");
  writeFileSync(
    migrationGatePath(),
    JSON.stringify({
      vault: m.a.vault,
      run_id: `rollback-${read.state.run_id}`,
      since: "2026-11-08T10:00:00.000Z",
      pid: 0,
    }),
  );
}

/** Make every legacy file anew, as an earlier release's restore did: deleted, then copied. */
function makeAnew(m: Migrated): void {
  for (const [rel, text] of legacyTree(m.brain)) {
    const path = join(m.brain, ...rel.split("/"));
    rmSync(path);
    writeFileSync(path, text, "latin1");
  }
}

function drop(m: Migrated, ...names: string[]): void {
  for (const name of names) rmSync(join(m.brain, name), { recursive: true, force: true });
}

const edited = (m: Migrated, rel: string): string =>
  m.before.get(rel)!.replace("Open rule", "Open rule edited between the runs");

describe("the tree a rollback of an earlier release left when it stopped", () => {
  test("every entry removed", () => {
    const m = migrated();
    drop(m, ...new Set([...m.before.keys()].map((rel) => rel.split("/")[0]!)));
    leaveDeadGate(m);
    expect([...legacyTree(m.brain).keys()]).toEqual([]);
    expectRestored(m, rollback(m.a.vault));
  });

  test("some entries missing", () => {
    const m = migrated();
    drop(m, "log", "inbox", "vault-id.json");
    expectRestored(m, rollback(m.a.vault));
  });

  for (const gate of [true, false]) {
    test(`one page half copied and later entries missing, gate ${gate ? "left" : "opened"}`, () => {
      const m = migrated();
      const records = m.a.records().length;
      drop(m, "log", "inbox");
      if (!gate) makeAnew(m);
      cutInHalf(join(m.brain, ...PAGE.split("/")));
      const half = readFileSync(join(m.brain, ...PAGE.split("/")), "utf8");
      if (gate) leaveDeadGate(m);

      const result = rollback(m.a.vault);

      expectRestored(m, result);
      // The page was never taken for an edit: only the switch back is new.
      expect(m.a.records().length).toBe(records + 1);
      // What stood there is kept and named, in case it was an edit after all.
      expect(result.legacy_tree_kept).not.toBeNull();
      expect(readFileSync(join(result.legacy_tree_kept!, ...PAGE.split("/")), "utf8")).toBe(half);
    });
  }

  test("the last file half copied, nothing missing, gate opened", () => {
    const m = migrated();
    const records = m.a.records().length;
    makeAnew(m);
    cutInHalf(join(m.brain, ...PAGE.split("/")));
    const result = rollback(m.a.vault);
    expectRestored(m, result);
    expect(m.a.records().length).toBe(records + 1);
    expect(result.legacy_tree_kept).not.toBeNull();
  });

  test("a page of full length whose tail was never written", () => {
    const m = migrated();
    const page = join(m.brain, ...PAGE.split("/"));
    const size = readFileSync(page).length;
    cutInHalf(page);
    truncateSync(page, size);
    leaveDeadGate(m);
    expectRestored(m, rollback(m.a.vault));
  });

  test("a half copied log, and an edit of another page made since", () => {
    const m = migrated();
    drop(m, "inbox");
    cutInHalf(join(m.brain, ...LOG.split("/")));
    leaveDeadGate(m);
    m.a.write(`Brain/${PAGE}`, edited(m, PAGE));
    expectRestored(m, rollback(m.a.vault), { [PAGE]: "Open rule edited between the runs" });
  });
});

test("a page another machine shortened after the switch keeps its edit", () => {
  const m = migrated();
  const shorter = shortenPinned(m);
  rollback(m.a.vault);
  expectShortened(m, shorter);
});

/** Run the rollback, stopped at change `at`; its result when it had fewer changes. */
function stopRollback(m: Migrated, at: number): RollbackResult | null {
  faults = stopFs(at, [m.brain]);
  let result: RollbackResult | null = null;
  try {
    result = rollback(m.a.vault);
  } catch (error) {
    if (!String(error).includes(STOPPED)) throw error;
  }
  faults.restore();
  faults = null;
  return result;
}

/** `pinned.md` without its last words, as an edit that shortened it leaves it. */
function shortenPinned(m: Migrated): string {
  const text = m.before.get("pinned.md")!;
  const shorter = text.slice(0, text.indexOf(" today."));
  m.a.write("Brain/pinned.md", shorter);
  return shorter;
}

function expectShortened(m: Migrated, shorter: string): void {
  const now = readFileSync(join(m.brain, "pinned.md"), "utf8");
  expect(now).toContain(shorter);
  expect(now).not.toContain("today");
}

test("a shortened page keeps its edit when other pages and a whole folder were deleted", () => {
  const m = migrated();
  drop(m, PAGE, "inbox");
  const shorter = shortenPinned(m);
  rollback(m.a.vault);
  expectShortened(m, shorter);
});

test("a page shortened after a killed rollback of this release keeps its edit", () => {
  const m = migrated();
  // Stopped at its first change inside the tree: nothing was deleted yet.
  expect(stopRollback(m, 1)).toBeNull();
  leaveDeadGate(m);
  const shorter = shortenPinned(m);
  rollback(m.a.vault);
  expectShortened(m, shorter);
});

test("the copy of the tree is named by the error of a stopped run and the report of the next", () => {
  const m = migrated();
  cutInHalf(join(m.brain, ...PAGE.split("/")));
  const half = readFileSync(join(m.brain, ...PAGE.split("/")), "utf8");
  leaveDeadGate(m);
  // The first change is the half copy taken out, the second is in the restore.
  faults = stopFs(2, [m.brain]);
  expect(() => rollback(m.a.vault)).toThrow(/kept in .*rollback-kept/);
  faults.restore();
  faults = null;
  const result = rollback(m.a.vault);
  expectRestored(m, result);
  expect(readFileSync(join(result.legacy_tree_kept!, ...PAGE.split("/")), "utf8")).toBe(half);
});

for (const torn of ["", '{"run_id":"mig', "null"]) {
  test(`a restore record that reads ${JSON.stringify(torn)} loses neither the tree nor its copy`, () => {
    const m = migrated();
    cutInHalf(join(m.brain, ...PAGE.split("/")));
    const half = readFileSync(join(m.brain, ...PAGE.split("/")), "utf8");
    leaveDeadGate(m);
    faults = stopFs(2, [m.brain]);
    expect(() => rollback(m.a.vault)).toThrow(STOPPED);
    faults.restore();
    faults = null;
    const dir = migrationDir(m.a.store());
    writeFileSync(join(dir, ROLLBACK_RESTORE_FILE), torn);
    // A copy a rollback of an earlier migration made is not this one's.
    mkdirSync(join(dir, "rollback-kept", "2020-01-01T00-00-00-000Z"));
    if (process.platform !== "win32") {
      expect(statSync(join(dir, "rollback-kept")).mode & 0o777).toBe(0o700);
    }

    const result = rollback(m.a.vault);

    expectRestored(m, result);
    expect(readFileSync(join(result.legacy_tree_kept!, ...PAGE.split("/")), "utf8")).toBe(half);
  });
}

/** The copies of the vault file `rel` below `rollback-kept`, whichever run made them. */
function keptCopies(m: Migrated, rel: string): string[] {
  const root = join(migrationDir(m.a.store()), "rollback-kept");
  return fs
    .readdirSync(root)
    .map((run) => join(root, run, ...rel.split("/")))
    .filter((copy) => existsSync(copy))
    .map((copy) => readFileSync(copy, "utf8"));
}

test("a file changed outside Brain since the switch is kept and named before its backup replaces it", () => {
  for (const stopped of [false, true]) {
    const m = migrated((vault) => {
      writeFileSync(join(vault, ".open-second-brain", "secrets", "second"), "unchanged\n");
    });
    const outside = readMigrationBackup(migrationDir(m.a.store()))!
      .files.map((row) => row.path)
      .filter((path) => !path.startsWith("Brain/"));
    expect(outside.length).toBeGreaterThan(1);
    const [changed, same] = outside as [string, string];
    const text = readFileSync(join(m.a.vault, ...changed.split("/")), "utf8");
    m.a.write(changed, "changed since the switch\n");
    if (stopped) {
      // Every file is back in place, and the run stops before it notes that.
      const real = fs.renameSync;
      const spy = spyOn(fs, "renameSync").mockImplementation(((
        ...args: Parameters<typeof fs.renameSync>
      ) => {
        if (basename(String(args[1])) === ROLLBACK_STATE_FILE) throw new Error(STOPPED);
        return real(...args);
      }) as never);
      try {
        expect(() => rollback(m.a.vault)).toThrow(/stopped by the test.*kept in .*rollback-kept/);
      } finally {
        spy.mockRestore();
      }
    }
    const result = rollback(m.a.vault);
    expect(readFileSync(join(m.a.vault, ...changed.split("/")), "utf8")).toBe(text);
    expect(keptCopies(m, changed)).toEqual(["changed since the switch\n"]);
    expect(keptCopies(m, same)).toEqual([]);
    expect(dirname(result.legacy_tree_kept!)).toBe(
      join(migrationDir(m.a.store()), "rollback-kept"),
    );
    fleet!.cleanup();
    fleet = null;
  }
});

test("a folder that becomes a link while the backup is put back receives nothing", () => {
  const m = migrated();
  const backup = readMigrationBackup(migrationDir(m.a.store()))!;
  const row = backup.files.find((f) => f.path.startsWith(".open-second-brain/secrets/"))!;
  m.a.write(row.path, "changed since the switch\n");
  const folder = join(m.a.vault, ".open-second-brain", "secrets");
  const outside = join(m.a.vault, "..", "outside");
  mkdirSync(outside);
  const swap = (path: string): void => {
    if (dirname(path) !== folder) return;
    rmSync(folder, { recursive: true });
    symlinkSync(outside, folder, "junction");
  };
  expect(() => restoreMigrationBackups(m.a.vault, backup, restrictToOwner, swap)).toThrow(
    /leads out of the vault by a link, so it was not put back/,
  );
  expect(readdirSync(outside)).toEqual([]);
});

test("a stop while a backed-up file is put back leaves the file that was there", () => {
  const m = migrated();
  const backup = readMigrationBackup(migrationDir(m.a.store()))!;
  expect(backup.files.some((row) => row.path.startsWith("Brain/"))).toBe(true);
  const before = legacyTree(m.brain);
  faults = stopFs(1, [m.brain]);
  expect(() => restoreMigrationBackups(m.a.vault, backup, restrictToOwner)).toThrow(STOPPED);
  faults.restore();
  faults = null;
  // Nor is a copy of the backup, which may hold a secret, left beside it.
  expect([...legacyTree(m.brain)]).toEqual([...before]);
});

test("a backed-up file whose name fills the file system is restored", () => {
  const vault = temp("o2b-restore-long-vault-");
  const dir = temp("o2b-restore-long-backup-");
  const name = `${"n".repeat(240)}.md`;
  const source = join(dir, "files", "Brain", name);
  mkdirSync(dirname(source), { recursive: true });
  writeFileSync(source, "restored text\n");
  const backup = {
    dir,
    snapshot: null,
    files: [
      {
        path: `Brain/${name}`,
        sha256: createHash("sha256").update("restored text\n").digest("hex"),
        bytes: Buffer.byteLength("restored text\n"),
      },
    ],
    vault: { vault_id: null, path: vault },
  };
  const temps: string[] = [];
  const real = fs.renameSync;
  const spy = spyOn(fs, "renameSync").mockImplementation(((
    ...args: Parameters<typeof fs.renameSync>
  ) => {
    temps.push(basename(String(args[0])));
    return real(...args);
  }) as never);
  try {
    expect(restoreMigrationBackups(vault, backup, restrictToOwner)).toBe(1);
  } finally {
    spy.mockRestore();
  }
  expect(temps).toHaveLength(1);
  expect(isAtomicWriteTemp(temps[0]!)).toBe(true);
  expect(readFileSync(join(vault, "Brain", name), "utf8")).toBe("restored text\n");
  expect(readdirSync(join(vault, "Brain"))).toEqual([name]);
});

test("a restore whose staging copy fails leaves the tree, and no half copy, in the vault", () => {
  const m = migrated();
  const before = legacyTree(m.brain);
  const real = fs.cpSync;
  const spy = spyOn(fs, "cpSync").mockImplementation(((...args: Parameters<typeof fs.cpSync>) => {
    real(...args);
    if (String(args[1]).includes(BRAIN_RESTORE_STAGING_PREFIX)) throw new Error(STOPPED);
  }) as never);
  try {
    expect(() => rollback(m.a.vault)).toThrow(STOPPED);
  } finally {
    spy.mockRestore();
  }
  expect([...legacyTree(m.brain)]).toEqual([...before]);
});

test.skipIf(process.platform === "win32")("a relative link is restored as it was", () => {
  const m = migrated((vault) => symlinkSync("pinned.md", join(vault, "Brain", "link.md")));
  rollback(m.a.vault);
  expect(readlinkSync(join(m.brain, "link.md"))).toBe("pinned.md");
});

test("a tree another device removed is not rebuilt when a stop took the vault id", () => {
  const m = migrated();
  appendRecord(m.a.store(), {
    partition: "shared",
    stream: "settings",
    kind: LEGACY_TREE_REMOVED_KIND,
    agent: "t",
    body: { authority: "human", vault_id: m.vaultId, device: "dev-b" },
  });
  drop(m, "vault-id.json");
  expect(() => rollback(m.a.vault)).toThrow(RollbackRefusedError);
});

describe("a rollback stopped at points all through the restore, twice, then finished", () => {
  for (const edit of [false, true]) {
    test(edit ? "an edit between the runs survives" : "nothing else changes", () => {
      let reached = 0;
      for (let at = 1; ; at += edit ? 11 : 7) {
        const m = migrated();
        if (stopRollback(m, at) !== null) break;
        reached += 1;
        const edits: Record<string, string> = {};
        const page = join(m.brain, ...PAGE.split("/"));
        if (edit) {
          mkdirSync(dirname(page), { recursive: true });
          writeFileSync(page, edited(m, PAGE));
          edits[PAGE] = "Open rule edited between the runs";
        }
        // The second run finishes when its stop is past the end.
        expectRestored(m, stopRollback(m, at + 1) ?? rollback(m.a.vault), edits);
        fleet!.cleanup();
        fleet = null;
      }
      expect(reached).toBeGreaterThan(1);
    });
  }
});

describe("a rollback stopped after the tree was restored", () => {
  const STORED = "Open rule set in the store";
  const EDIT = "Open rule edited between the runs";
  const NEW = "preferences/pref-new.md";
  const path = (m: Migrated, rel: string): string => join(m.brain, ...rel.split("/"));
  const text = (m: Migrated, rel: string): string => readFileSync(path(m, rel), "utf8");

  /** A migrated vault whose store holds a note and a changed preference written since. */
  const changedSince = (): Migrated => {
    const m = migrated();
    const put = (kind: string, body: Record<string, unknown>): void => {
      appendRecord(m.a.store(), { partition: "shared", stream: "events", kind, agent: "t", body });
    };
    put("log-event", {
      authority: "agent",
      timestamp: "2026-11-09T10:00:00Z",
      event_type: "note",
      body: { text: "written since" },
    });
    put("preference-set", {
      authority: "human",
      preference: "pref-open",
      fields: { principle: STORED },
    });
    return m;
  };

  /** Stopped with the tree restored and no page written back yet. */
  const stopBeforePages = (m: Migrated): void => {
    const afterReplayed = (): never => {
      throw new Error(STOPPED);
    };
    // The fixture has a line no import reads, so the tree was kept: the error says where.
    expect(() => rollback(m.a.vault, { hooks: { afterReplayed } })).toThrow(
      /stopped by the test.*kept in .*rollback-kept/,
    );
    expect(text(m, PAGE)).toBe(m.before.get(PAGE)!);
  };

  /** Stopped right after the changed preference was written back. */
  const stopAfterPage = (m: Migrated): void => {
    const real = fs.renameSync;
    const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      real(from, to);
      if (String(to) === path(m, PAGE)) throw new Error(STOPPED);
    });
    try {
      expect(() => rollback(m.a.vault)).toThrow(STOPPED);
    } finally {
      spy.mockRestore();
    }
    expect(text(m, PAGE)).toContain(STORED);
  };

  const editPages = (m: Migrated): void => {
    m.a.write(`Brain/${PAGE}`, edited(m, PAGE));
    m.a.write("Brain/pinned.md", "Pinned between the runs.\n");
  };

  /** The fixture has a line no import reads, so the restore kept the tree; the edits are beside. */
  const editsOf = (result: RollbackResult): string => `${result.legacy_tree_kept!}.2`;

  const keptText = (result: RollbackResult, rel: string): string =>
    readFileSync(join(editsOf(result), "Brain", ...rel.split("/")), "utf8");

  const count = (m: Migrated): number => m.a.records().length;

  test("edited pages are kept and named, a new page stays, a deleted one comes back", () => {
    const m = changedSince();
    stopBeforePages(m);
    const records = count(m);
    editPages(m);
    m.a.write(`Brain/${NEW}`, edited(m, PAGE).replaceAll("pref-open", "pref-new"));
    const inbox = [...m.before.keys()].find((rel) => /^inbox\/[^/]+\.md$/.test(rel))!;
    rmSync(path(m, inbox));

    const result = rollback(m.a.vault);

    expect(text(m, PAGE)).toContain(STORED);
    expect(keptText(result, PAGE)).toBe(edited(m, PAGE));
    expect(keptText(result, "pinned.md")).toBe("Pinned between the runs.\n");
    // Only the edits: not every page the replay wrote.
    expect([...treeOf(editsOf(result)).keys()].toSorted()).toEqual([
      "Brain/pinned.md",
      `Brain/${PAGE}`,
    ]);
    expect(text(m, NEW)).toContain(EDIT);
    expect(existsSync(path(m, inbox))).toBe(true);
    // The store gained the switch back and nothing else, and no row came back twice.
    expect(count(m)).toBe(records + 1);
    const log = [...legacyTree(m.brain)].filter(([rel]) => rel.startsWith("log/"));
    expect(
      log
        .map(([, rows]) => rows)
        .join("")
        .split("written since").length,
    ).toBe(2);
  });

  test("a state record cut short still names the copy, and the edits are kept", () => {
    const m = changedSince();
    stopBeforePages(m);
    editPages(m);
    truncateSync(join(migrationDir(m.a.store()), ROLLBACK_STATE_FILE), 9);
    const result = rollback(m.a.vault);
    expect(text(m, PAGE)).toContain(STORED);
    expect(keptText(result, PAGE)).toBe(edited(m, PAGE));
  });

  test("a page that already holds the version of the store is no edit", () => {
    const m = changedSince();
    stopAfterPage(m);
    const result = rollback(m.a.vault);
    expect(text(m, PAGE)).toContain(STORED);
    expect(existsSync(editsOf(result))).toBe(false);
  });

  test("a page the second read of the store writes again is no edit, and an edit is kept once", () => {
    for (const edit of [false, true]) {
      const m = changedSince();
      stopBeforePages(m);
      if (edit) editPages(m);
      const result = rollback(m.a.vault, {
        hooks: {
          afterSwitchCleared: () => {
            appendRecord(m.a.store(), {
              partition: "shared",
              stream: "events",
              kind: "preference-set",
              agent: "t",
              body: {
                authority: "human",
                preference: "pref-open",
                fields: { principle: "Written while the rollback ran" },
              },
            });
          },
        },
      });
      expect(text(m, PAGE)).toContain("Written while the rollback ran");
      expect(existsSync(editsOf(result))).toBe(edit);
      if (edit) expect(keptText(result, PAGE)).toBe(edited(m, PAGE));
      fleet!.cleanup();
      fleet = null;
    }
  });

  test("a stop in the middle of writing a page back leaves the page whole", () => {
    const m = changedSince();
    const real = fs.writeSync as (
      fd: number,
      data: string | Uint8Array,
      ...rest: number[]
    ) => number;
    // Half of the page reaches the disk, then the run stops.
    const spy = spyOn(fs, "writeSync").mockImplementation(((
      fd: number,
      data: Uint8Array,
      ...rest: number[]
    ) => {
      const page = Buffer.from(data).toString("utf8");
      if (!page.startsWith("---") || !page.includes(STORED)) return real(fd, data, ...rest);
      real(fd, page.slice(0, Math.floor(page.length / 2)));
      throw new Error(STOPPED);
    }) as never);
    try {
      expect(() => rollback(m.a.vault)).toThrow(STOPPED);
    } finally {
      spy.mockRestore();
    }
    expect(text(m, PAGE)).toBe(m.before.get(PAGE)!);
    const result = rollback(m.a.vault);
    expect(text(m, PAGE)).toContain(STORED);
    expect(existsSync(editsOf(result))).toBe(false);
  });

  test("an edit that changes no field, a comment, is kept before the page is replaced", () => {
    const m = changedSince();
    stopBeforePages(m);
    const commented = m.before.get(PAGE)!.replace("---\n", "---\n# a comment of mine\n");
    m.a.write(`Brain/${PAGE}`, commented);
    const result = rollback(m.a.vault);
    expect(text(m, PAGE)).toContain(STORED);
    expect(keptText(result, PAGE)).toBe(commented);
  });

  test.skipIf(process.platform === "win32")(
    "an edit of the file a linked page writes to is kept",
    () => {
      const m = migrated();
      appendRecord(m.a.store(), {
        partition: "private",
        stream: "events",
        kind: "pinned-set",
        agent: "t",
        body: { authority: "human", content: "Pinned after the switch." },
      });
      const afterReplayed = (): never => {
        throw new Error(STOPPED);
      };
      expect(() => rollback(m.a.vault, { hooks: { afterReplayed } })).toThrow(
        /stopped by the test.*kept in .*rollback-kept/,
      );
      rmSync(path(m, "pinned.md"));
      symlinkSync("../notes.md", path(m, "pinned.md"));
      const edit = "Notes edited between the runs.\n";
      writeFileSync(join(m.a.vault, "notes.md"), edit);
      const result = rollback(m.a.vault);
      expect(readlinkSync(path(m, "pinned.md"))).toBe("../notes.md");
      expect(readFileSync(join(m.a.vault, "notes.md"), "utf8")).toBe("Pinned after the switch.\n");
      expect(readFileSync(join(editsOf(result), "notes.md"), "utf8")).toBe(edit);
    },
  );

  test.skipIf(process.platform === "win32")(
    "edits of a page outside Brain/ and of a page below Brain/ never share a kept copy",
    () => {
      const page = "outside-Brain/notes.md";
      const m = migrated((vault) => {
        mkdirSync(join(vault, "Brain", "outside-Brain"), { recursive: true });
        writeFileSync(join(vault, "Brain", ...page.split("/")), "Lane page.\n");
      });
      const put = (kind: string, body: Record<string, unknown>): void => {
        appendRecord(m.a.store(), {
          partition: "private",
          stream: "events",
          kind,
          agent: "t",
          body,
        });
      };
      const lane = m.a
        .records()
        .find((r) => r.kind === "lane-entry" && JSON.stringify(r.body).includes(page))!;
      put("lane-entry", {
        authority: "human",
        lane: lane.body["lane"],
        entry: lane.body["entry"],
        fields: {},
        text: "Lane page of the store.\n",
      });
      put("pinned-set", { authority: "human", content: "Pinned after the switch." });
      stopBeforePages(m);
      rmSync(path(m, "pinned.md"));
      symlinkSync("../notes.md", path(m, "pinned.md"));
      writeFileSync(join(m.a.vault, "notes.md"), "Notes edited between the runs.\n");
      m.a.write(`Brain/${page}`, "Lane page edited between the runs.\n");

      const result = rollback(m.a.vault);

      expect(text(m, page)).toContain("Lane page of the store.");
      expect(readFileSync(join(m.a.vault, "notes.md"), "utf8")).toBe("Pinned after the switch.\n");
      expect([...treeOf(editsOf(result))].toSorted()).toEqual([
        [`Brain/${page}`, "Lane page edited between the runs.\n"],
        ["notes.md", "Notes edited between the runs.\n"],
      ]);
    },
  );

  test("an edit of a page already written back is kept, and named after another stop", () => {
    const m = changedSince();
    stopAfterPage(m);
    editPages(m);
    stopAfterPage(m);
    const result = rollback(m.a.vault);
    expect(text(m, PAGE)).toContain(STORED);
    expect(keptText(result, PAGE)).toBe(edited(m, PAGE));
  });
});
