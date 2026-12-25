/**
 * The records a removal and a rollback keep on this machine, cut or
 * damaged: the removal marker is one per vault, an unreadable record is
 * never taken for "there is none", and the next command says what to do.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

import { BRAIN_SNAPSHOT_REASON } from "../../../src/core/brain/types.ts";
import {
  AUTO_LEGACY_REMOVAL_ENV,
  AUTO_STORE_MIGRATION_ENV,
  defaultConfigPath,
} from "../../../src/core/config.ts";
import type { OwnerProtection } from "../../../src/core/paths/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { legacyArchivePath } from "../../../src/core/store/removal-marker.ts";
import { exportRecords } from "../../../src/core/store-migration/exporters.ts";
import { migrationDir } from "../../../src/core/store-migration/journal.ts";
import { rollback as realRollback } from "../../../src/core/store-migration/rollback-outcome.ts";
import { RollbackRefusedError } from "../../../src/core/store-migration/rollback.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { createSnapshot } from "../../../src/core/snapshots/snapshot.ts";
import { snapshotPath } from "../../../src/core/state/machine-state-paths.ts";
import { writeRemovalMarker } from "../../../src/core/store/removal-marker.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { makeFleet, type Fleet, type Machine } from "./fixtures/fleet.ts";
import { runMigration } from "./fixtures/migrate.ts";
import { removeLegacy, rollback, runAutoLegacyRemoval } from "./fixtures/outcome.ts";
import { MIGRATION_HOST } from "../../helpers/store-migration-operations.ts";
import { UNDO_OPERATIONS } from "../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const OLD_MARKER = "legacy-removed.json";
const KILL_CHILD = join(import.meta.dir, "fixtures", "kill-child.ts");
const ID_AT_END = /[0-9A-HJKMNP-TV-Z]{26}$/;

let fleet: Fleet | null = null;
let saved: ReadonlyArray<readonly [string, string | undefined]> = [];
beforeEach(() => {
  // The test preload turns the automatic steps off; these are at their default.
  saved = [AUTO_STORE_MIGRATION_ENV, AUTO_LEGACY_REMOVAL_ENV].map((k) => [k, process.env[k]]);
  for (const [key] of saved) delete process.env[key];
});
afterEach(() => {
  fleet?.cleanup();
  fleet = null;
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function switched(prepare?: (a: Machine) => void): Machine {
  fleet = makeFleet(["dev-a"]);
  const a = fleet.machine("dev-a");
  a.use();
  prepare?.(a);
  expect(runMigration(a.vault, { settleMs: 0 }).ok).toBe(true);
  a.use();
  return a;
}

const inMigration = (a: Machine, name: string): string => join(migrationDir(a.store()), name);

const markerOf = (vault: string, archive: string) => ({
  vault,
  at: "2026-11-08T10:00:00.000Z",
  archive,
  forced: false,
  stopped: [],
});

/** One log event written to the store after the switch. */
function logNote(
  a: Machine,
  text: string,
  minutes: number,
): ReturnType<typeof appendRecord>["record"] {
  const at = Date.now() + minutes * 60_000;
  return appendRecord(
    a.store(),
    {
      partition: "shared",
      stream: "log",
      kind: "log-event",
      agent: "t",
      body: { timestamp: new Date(at).toISOString(), event_type: "note", body: { text } },
    },
    { now: () => at },
  ).record;
}

/** One signal written to the store after the switch: its page needs no start line. */
function signal(a: Machine, name: string, minutes: number): void {
  const at = Date.now() + minutes * 60_000;
  appendRecord(
    a.store(),
    {
      partition: "shared",
      stream: "events",
      kind: "signal",
      agent: "t",
      body: {
        id: `sig-${name}`,
        path: `Brain/inbox/2026-11-08-${name}.md`,
        staged: false,
        frontmatter: { id: `sig-${name}`, topic: name, principle: `Rule ${name}` },
        raw: "After.",
      },
    },
    { now: () => at },
  );
}

/** A rollback killed after it wrote `count` records back. */
function killedRollback(a: Machine, count: number): void {
  const child = Bun.spawnSync(
    [process.execPath, "run", KILL_CHILD, "rollback", a.vault, String(count)],
    { env: { ...process.env }, stdout: "ignore", stderr: "pipe" },
  );
  expect(child.success).toBe(false);
  expect(child.exitCode).not.toBe(3);
  a.use();
}

const logText = (a: Machine): string => {
  const dir = join(a.vault, "Brain", "log");
  return readdirSync(dir)
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => readFileSync(join(dir, name), "utf8"))
    .join("");
};

const timesIn = (text: string, part: string): number => text.split(part).length - 1;

describe("the removal marker", () => {
  test("the one file of an earlier release still refuses a rollback of the vault it names", () => {
    const a = switched();
    writeFileSync(inMigration(a, OLD_MARKER), JSON.stringify(markerOf(a.vault, "/archive/one")));
    expect(() => rollback(a.vault)).toThrow(/has left the vault/);
  });

  test("another vault's old marker does not refuse this vault's rollback", () => {
    const a = switched();
    const other = join(fleet!.parent, "other-vault");
    writeFileSync(inMigration(a, OLD_MARKER), JSON.stringify(markerOf(other, "/archive/two")));
    expect(rollback(a.vault).restored_files).toBeGreaterThan(0);
  });

  for (const which of ["its own", "the earlier release's"] as const) {
    test(`a rollback refuses while ${which} marker cannot be read, and names it`, () => {
      const a = switched();
      writeRemovalMarker(a.store(), markerOf(a.vault, "/archive/one"));
      const own = readdirSync(migrationDir(a.store())).find((n) => n.startsWith("legacy-removed"))!;
      const path = inMigration(a, own);
      const torn = which === "its own" ? path : inMigration(a, OLD_MARKER);
      renameSync(path, torn);
      truncateSync(torn, 20);
      const page = join(a.vault, "Brain", "preferences", "pref-open.md");
      const before = lstatSync(page).ino;
      expect(() => rollback(a.vault)).toThrow(RollbackRefusedError);
      expect(() => rollback(a.vault)).toThrow(torn);
      // The way out keeps the file: it may be another vault's.
      expect(() => rollback(a.vault)).toThrow(`rename that file to ${basename(torn)}.unreadable`);
      expect(lstatSync(page).ino).toBe(before);
      // The readers a hook runs through answer "no archive" and go on.
      expect(legacyArchivePath(a.vault, "Brain/x.md", processDirsEnv())).toBeNull();
      renameSync(torn, `${torn}.unreadable`);
      expect(rollback(a.vault).restored_files).toBeGreaterThan(0);
    });
  }
});

describe("the records of a rollback", () => {
  for (const text of ["", '{"restored":tr']) {
    test(`a state record cut to ${text.length} bytes: what was written back is not lost`, () => {
      const a = switched();
      logNote(a, "first note", 1);
      signal(a, "second", 2);
      logNote(a, "third note", 3);
      killedRollback(a, 2);
      writeFileSync(inMigration(a, "rollback.json"), text);
      rollback(a.vault);
      expect(timesIn(logText(a), "first note")).toBe(1);
      expect(timesIn(logText(a), "third note")).toBe(1);
      expect(existsSync(join(a.vault, "Brain", "inbox", "2026-11-08-second.md"))).toBe(true);
    });
  }

  test("a state record cut after the switch was cleared: the rollback still finishes", () => {
    const a = switched();
    expect(() =>
      rollback(a.vault, {
        hooks: {
          afterSwitchCleared: () => {
            throw new Error("stopped");
          },
        },
      }),
    ).toThrow("stopped");
    a.use();
    writeFileSync(inMigration(a, "rollback.json"), "");
    // The tree is not restored a second time over what the legacy layout wrote since.
    const page = join(a.vault, "Brain", "preferences", "pref-new.md");
    writeFileSync(page, "---\nid: pref-new\nprinciple: New rule\n---\n");
    expect(rollback(a.vault).restored_files).toBe(0);
    expect(existsSync(page)).toBe(true);
    expect(existsSync(inMigration(a, "rollback.json"))).toBe(false);
  });

  test("a state record that cannot be read refuses, and says the tree may be restored already", () => {
    const a = switched();
    logNote(a, "first note", 1);
    killedRollback(a, 1);
    const path = inMigration(a, "rollback.json");
    const text = readFileSync(path, "utf8");
    rmSync(path);
    // A folder in its place fails the read on every system, for every user.
    mkdirSync(path);
    expect(() => rollback(a.vault)).toThrow(/may have restored the legacy tree already/);
    rmSync(path, { recursive: true });
    writeFileSync(path, text);
    rollback(a.vault);
    expect(timesIn(logText(a), "first note")).toBe(1);
  });

  test("a journal that is there and cannot be read refuses, and writes nothing twice", () => {
    const a = switched();
    logNote(a, "first note", 1);
    logNote(a, "second note", 2);
    killedRollback(a, 2);
    const journal = inMigration(a, "rollback-journal.jsonl");
    const text = readFileSync(journal, "utf8");
    // A folder in its place fails the read on every system, for every user.
    rmSync(journal);
    mkdirSync(journal);
    const before = logText(a);
    let refusal: unknown;
    try {
      rollback(a.vault);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(RollbackRefusedError);
    expect(String(refusal)).toContain(journal);
    expect(logText(a)).toBe(before);
    rmSync(journal, { recursive: true });
    writeFileSync(journal, text);
    rollback(a.vault);
    expect(timesIn(logText(a), "first note")).toBe(1);
    expect(timesIn(logText(a), "second note")).toBe(1);
  });

  test("a line after a cut journal line stands on its own", () => {
    const a = switched();
    for (const [i, name] of ["one", "two", "three", "four"].entries()) signal(a, name, i + 1);
    killedRollback(a, 1);
    const journal = inMigration(a, "rollback-journal.jsonl");
    appendFileSync(journal, "start 01KA");
    const length = readFileSync(journal, "utf8").length;
    killedRollback(a, 2);
    const added = readFileSync(journal, "utf8").slice(length);
    // The line the kill cut ends first, so every line added is whole on its own.
    expect(added.startsWith("\n")).toBe(true);
    for (const line of added.split("\n").filter(Boolean)) {
      expect(line).toMatch(/^(start )?[0-7][0-9A-HJKMNP-TV-Z]{25}( (-|[0-9a-f]{64}))?$/);
    }
    const written = added
      .split("\n")
      .filter((line) => !line.startsWith("start "))
      .map((line) => ID_AT_END.exec(line)?.[0])
      .filter((id) => id !== undefined);
    expect(written).toHaveLength(2);
    const last = rollback(a.vault).replayed;
    expect(last.filter((id) => written.includes(id))).toEqual([]);
  });

  test("lines an earlier release glued to a cut one are still read", () => {
    const a = switched();
    const notes = [logNote(a, "first note", 1), logNote(a, "second note", 2)];
    // The first two records are the migration's own log lines.
    killedRollback(a, 3);
    const journal = inMigration(a, "rollback-journal.jsonl");
    writeFileSync(journal, `start 01KA${notes[0]!.id}\n`);
    expect(rollback(a.vault).replayed).not.toContain(notes[0]!.id);
    expect(timesIn(logText(a), "first note")).toBe(1);
    expect(timesIn(logText(a), "second note")).toBe(1);
  });

  test("a row written after a cut log row stands on its own", () => {
    const a = switched();
    const record = logNote(a, "after the cut", 1);
    const day = String(record.body["timestamp"]).slice(0, 10);
    const shard = join(a.vault, "Brain", "log", `${day}.dev-a.jsonl`);
    mkdirSync(dirname(shard), { recursive: true });
    appendFileSync(shard, '{"ts":"2026-');
    const refused = exportRecords(
      a.vault,
      "dev-a",
      { records: [record], all: [record] },
      { done: new Set(), started: new Map(), onStart: () => {}, onRecord: () => {} },
      MIGRATION_HOST.preferenceText,
    );
    expect(refused).toEqual([]);
    const lines = readFileSync(shard, "utf8").trimEnd().split("\n");
    expect(JSON.parse(lines.at(-1)!).payload.text).toBe("after the cut");
  });
});

describe("the snapshot archive", () => {
  /** The archive the rollback reads first, cut to 40 bytes. */
  const cutArchive = (a: Machine): string => {
    const name = basename(copyOf(a));
    const archive = snapshotPath(a.vault, name.slice(0, -".tar.zst".length));
    mkdirSync(dirname(archive), { recursive: true });
    copyFileSync(copyOf(a), archive);
    truncateSync(archive, 40);
    return archive;
  };
  const copyOf = (a: Machine): string => {
    const dir = inMigration(a, join("backup", "snapshot"));
    return join(dir, readdirSync(dir)[0]!);
  };

  test("a damaged archive gives way to the copy in the backup, and is kept", () => {
    const a = switched();
    const archive = cutArchive(a);
    expect(rollback(a.vault).restored_files).toBeGreaterThan(0);
    expect(lstatSync(`${archive}.damaged`).size).toBe(40);
  });

  test("an archive that extracts but is another one gives way too", () => {
    const page = "Brain/preferences/pref-open.md";
    let other = "";
    const a = switched((machine) => {
      const before = readFileSync(join(machine.vault, page), "utf8");
      machine.write(page, "---\nid: pref-open\nprinciple: Another tree\n---\n");
      const reason = { reason: BRAIN_SNAPSHOT_REASON.dream };
      const taken = createSnapshot(machine.vault, "other-tree", reason, defaultConfigPath()).path;
      other = join(dirname(machine.vault), "other.tar.zst");
      renameSync(taken, other);
      machine.write(page, before);
    });
    const archive = cutArchive(a);
    copyFileSync(other, archive);
    rollback(a.vault);
    expect(readFileSync(`${archive}.damaged`).equals(readFileSync(other))).toBe(true);
    expect(readFileSync(join(a.vault, page), "utf8")).not.toContain("Another tree");
  });

  test("with the backup's copy damaged too, the one in the vault is used", () => {
    const a = switched();
    cutArchive(a);
    truncateSync(copyOf(a), 50);
    expect(rollback(a.vault).restored_files).toBeGreaterThan(0);
  });

  test("with every copy damaged nothing is touched", () => {
    const a = switched();
    const archive = cutArchive(a);
    truncateSync(copyOf(a), 50);
    truncateSync(join(a.vault, "Brain", ".snapshots", basename(archive)), 60);
    const page = join(a.vault, "Brain", "preferences", "pref-open.md");
    const before = lstatSync(page).ino;
    const shown: string[] = [];
    const real = fs.renameSync;
    const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(from) !== `${archive}.damaged`) shown.push(String(to));
      real(from, to);
    });
    const realLink = fs.linkSync;
    const linkSpy = spyOn(fs, "linkSync").mockImplementation((from, to) => {
      shown.push(String(to));
      realLink(from, to);
    });
    try {
      expect(() => rollback(a.vault)).toThrow(
        `Put a whole copy of it at ${archive} from a backup or another device, then roll back again`,
      );
    } finally {
      linkSpy.mockRestore();
      spy.mockRestore();
    }
    // No other archive stands under the snapshot's name, not even for a moment.
    expect(shown).not.toContain(archive);
    expect(lstatSync(page).ino).toBe(before);
    expect(lstatSync(archive).size).toBe(40);
  });

  test("copies that cannot be read put the archive back", () => {
    const a = switched();
    const archive = cutArchive(a);
    for (const copy of [copyOf(a), join(a.vault, "Brain", ".snapshots", basename(archive))]) {
      rmSync(copy);
      mkdirSync(copy);
    }
    expect(() => rollback(a.vault)).toThrow();
    expect(lstatSync(archive).size).toBe(40);
    expect(existsSync(`${archive}.damaged`)).toBe(false);
  });

  test("an archive a killed run left set aside is named when no copy is left", () => {
    const a = switched();
    const archive = cutArchive(a);
    renameSync(archive, `${archive}.damaged`);
    rmSync(copyOf(a));
    rmSync(join(a.vault, "Brain", ".snapshots", basename(archive)), { force: true });
    const wayOut = `Put a whole copy of it at ${archive} from a backup or another device`;
    expect(() => rollback(a.vault)).toThrow(`kept as ${archive}.damaged. ${wayOut}`);
    rmSync(`${archive}.damaged`);
    expect(() => rollback(a.vault)).toThrow(`is gone. ${wayOut}`);
  });
});

describe("a removal journal that cannot be read", () => {
  const elsewhere = '{"vault":"/x","at":"2026-11-08T10:00:00.000Z","archive":"/x/photos"}\n';
  for (const text of ["", '{"vault":"/x"}\n', elsewhere]) {
    test(`${text.length} bytes: the removal and the rollback refuse and name it`, () => {
      const a = switched();
      const journal = inMigration(a, "removal.json");
      writeFileSync(journal, text);
      expect(() => removeLegacy(a.vault, { force: true })).toThrow(journal);
      expect(() => rollback(a.vault)).toThrow(RollbackRefusedError);
      expect(() => rollback(a.vault)).toThrow(journal);
      expect(existsSync(join(a.vault, "Brain"))).toBe(true);
      expect(readFileSync(journal, "utf8")).toBe(text);
      expect(() => rollback(a.vault)).toThrow("rename the record to removal.json.unreadable");
      renameSync(journal, `${journal}.unreadable`);
      expect(removeLegacy(a.vault, { force: true }).removed).toBe(true);
    });
  }

  for (const left of [false, true]) {
    test(`the automatic removal reports it, the tree ${left ? "gone" : "there"}`, () => {
      const a = switched();
      const journal = inMigration(a, "removal.json");
      writeFileSync(journal, '{"vau');
      if (left) {
        for (const top of ["Brain", ".open-second-brain"]) {
          rmSync(join(a.vault, top), { recursive: true, force: true });
        }
      }
      const state = runAutoLegacyRemoval(a.vault);
      expect(state?.outcome).toBe("refused");
      expect(state?.reason).toContain(journal);
    });
  }
});

describe("the backup restore of a rollback", () => {
  test("no owner protection, no rollback", () => {
    const a = switched();
    const page = join(a.vault, "Brain", "preferences", "pref-open.md");
    const before = lstatSync(page).ino;
    expect(() => realRollback(a.vault, {} as never)).toThrow(/owner protection is required/);
    expect(lstatSync(page).ino).toBe(before);
  });

  test("a manifest path that climbs out of Brain/ refuses before the tree is touched", () => {
    const a = switched();
    const manifest = inMigration(a, join("backup", "manifest.json"));
    const parsed = JSON.parse(readFileSync(manifest, "utf8"));
    const row = { path: "Brain/../../outside.md", sha256: "0", bytes: 0 };
    writeFileSync(manifest, JSON.stringify({ ...parsed, files: [...parsed.files, row] }));
    const page = join(a.vault, "Brain", "preferences", "pref-open.md");
    const before = lstatSync(page).ino;
    expect(() => rollback(a.vault)).toThrow(/a path outside the vault/);
    expect(lstatSync(page).ino).toBe(before);
  });

  test.skipIf(!IS_WINDOWS)("the secrets folder is restricted to its owner", () => {
    const a = switched();
    const restricted: string[] = [];
    const protectToOwner = Object.assign((path: string) => restricted.push(path) > 0, {
      warn: () => {},
    }) as unknown as OwnerProtection;
    realRollback(a.vault, { at: migrationSite(), ...UNDO_OPERATIONS, protectToOwner });
    expect(restricted).toContain(join(a.vault, ".open-second-brain", "secrets"));
  });

  test.skipIf(IS_WINDOWS)("a linked place refuses before the tree is touched", () => {
    const a = switched();
    const outside = join(fleet!.parent, "outside");
    mkdirSync(outside);
    const secrets = join(a.vault, ".open-second-brain", "secrets");
    rmSync(secrets, { recursive: true });
    symlinkSync(outside, secrets);
    const page = join(a.vault, "Brain", "preferences", "pref-open.md");
    const before = lstatSync(page).ino;
    expect(() => rollback(a.vault)).toThrow(/link/);
    expect(lstatSync(page).ino).toBe(before);
  });

  test.skipIf(IS_WINDOWS)("a linked Brain folder is never emptied", () => {
    const a = switched();
    const outside = join(fleet!.parent, "outside");
    renameSync(join(a.vault, "Brain"), outside);
    symlinkSync(outside, join(a.vault, "Brain"));
    const page = join(outside, "preferences", "pref-open.md");
    const before = lstatSync(page).ino;
    expect(() => rollback(a.vault)).toThrow(/link/);
    expect(lstatSync(page).ino).toBe(before);
  });
});
