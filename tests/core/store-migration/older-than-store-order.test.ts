/**
 * What stands of a page after a file left in the vault is imported: by where
 * the page came from, who removed it from the store, when the file was
 * written, and what the switch records say of the machine that wrote to the
 * store. A person's removal stands unless it was certainly made while that
 * machine still kept its pages in files.
 */
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";

import { removedLines, runRemoveLegacy } from "../../../src/cli/brain/verbs/migrate-store-forms.ts";
import { renderOutcome } from "../../../src/cli/brain/verbs/migrate-store.ts";
import { AUTO_LEGACY_REMOVAL_ENV, defaultConfigPath } from "../../../src/core/config.ts";
import { BRAIN_SNAPSHOTS_REL } from "../../../src/core/brain/paths.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { PREFERENCE_SET_KIND, STORE_DUAL_WRITE_ENV } from "../../../src/core/store/constants.ts";
import { laneEntryInPrivate } from "../../../src/core/store/lane-pages.ts";
import { isPrivatePageFile } from "../../../src/core/store/dual-write-records.ts";
import { foldLaneEntries, LANE_ENTRY_REMOVE_KIND } from "../../../src/core/store/lane-records.ts";
import { readShard } from "../../../src/core/store/reader.ts";
import { addQuarantine } from "../../../src/core/store/shard-quarantine-write.ts";
import { lineSha256At } from "../../../src/core/store/shard-quarantine.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import { openStoreMigration } from "../../../src/core/store-migration/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { MIGRATION_HOST } from "../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";
import { AUTO_MIGRATION_OUTCOME, runAutoStoreMigration } from "./fixtures/auto-worker.ts";
import type { Machine } from "./fixtures/fleet.ts";
import {
  ahead,
  asPerson,
  BY_PERSON,
  FAST,
  file,
  HOUR,
  lateImport,
  migrate,
  MINUTE,
  onFiles,
  PAGE,
  read,
  remove,
  switched,
  switchedAndNext,
  sync,
  text,
  write,
} from "./fixtures/left-files.ts";
import { AUTO_MIGRATION_ENV, endHistory, RULE, RULES } from "./fixtures/import-histories.ts";
import { runMigration } from "./fixtures/migrate.ts";
import {
  LEGACY_ARCHIVE_DIR,
  migrateStore,
  removeLegacy,
  rollback,
  runAutoLegacyRemoval,
} from "./fixtures/outcome.ts";
import { filesBelow } from "./fixtures/stopped-fs.ts";

const { runAutoTransition } = await openStoreMigration().transition();
const { migrationDir, readLeftFiles } = await openStoreMigration().diagnostics();

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
afterEach(endHistory);

/** The last shard of the first machine on `m`. */
const lastShard = (m: Machine): string =>
  filesBelow(join(m.storeRoot, "shared", "events", "dev-a"))
    .toSorted()
    .at(-1)!;

/** Cut the end off the last line of the first machine's shard on `m`, and return the shard. */
function cutLastLine(m: Machine): string {
  const shard = lastShard(m);
  writeFileSync(shard, readFileSync(shard).subarray(0, -20));
  return shard;
}

/** Where the page came from: a file, the store, or the store with a file already set aside. */
type Origin = "file" | "store" | "aside";
/** What the machine of the import knows of the machine that wrote to the store. */
type Marks =
  /** It is that machine. */
  | "own"
  /** The records of another machine came before its switch record. */
  | "late"
  /** The other machine has rolled back since, and migrated again. */
  | "back"
  /** The other machine wrote beside its files, and switched afterwards. */
  | "beside";
type Remover = "agent" | "person";

const STORE = "the pier";
const FILE = "the dunes";
const TEXT_AT = 10;
const REMOVED_AT = [20, 30];

/** The removal of a machine that had not learned of the one before it. */
function removeOnceMore(m: Machine, remover: Remover): void {
  appendRecord(m.store(), {
    partition: "shared",
    stream: "events",
    kind: LANE_ENTRY_REMOVE_KIND,
    agent: "tester",
    body: {
      authority: remover === "person" ? "human" : "agent",
      lane: "notes",
      entry: "terns",
    },
  });
}

/** Write the page to the store of `m`, in minutes from now, and remove it. */
function history(m: Machine, origin: Origin, removers: ReadonlyArray<Remover>): void {
  if (origin === "file") {
    file(m, PAGE, text("the cove"), -3 * HOUR);
    lateImport(m);
  }
  ahead(TEXT_AT * MINUTE, () => write(m, text(STORE)));
  if (origin === "aside") {
    file(m, PAGE, text("the marsh"), -2 * HOUR);
    expect(lateImport(m).named).toEqual([PAGE]);
  }
  for (const [i, remover] of removers.entries()) {
    ahead(REMOVED_AT[i]! * MINUTE, () => {
      if (i > 0) removeOnceMore(m, remover);
      else if (remover === "person") asPerson(() => remove(m));
      else remove(m);
    });
  }
}

/** The machine that imports the file, once the store it holds has that history. */
function importer(origin: Origin, removers: ReadonlyArray<Remover>, marks: Marks): Machine {
  if (marks === "own") {
    const a = switched();
    history(a, origin, removers);
    return a;
  }
  const [a, b] = switchedAndNext();
  if (marks === "back") {
    a.use();
    history(a, origin, removers);
    rollback(a.vault);
    migrate(a);
    sync(a, b);
    return b;
  }
  if (marks === "late") migrate(b);
  b.use();
  if (marks === "beside") process.env[STORE_DUAL_WRITE_ENV] = "1";
  history(b, origin, removers);
  if (marks === "beside") {
    delete process.env[STORE_DUAL_WRITE_ENV];
    ahead(60 * MINUTE, () => migrate(b));
  }
  sync(b, a, marks === "late" ? (rel) => rel.includes("/events/") : undefined);
  a.use();
  return a;
}

const removers = (who: string): Remover[] => (who === "" ? [] : (who.split(", ") as Remover[]));

describe("a page and a file left at its path", () => {
  test.each<[Origin, string, number, Marks, string | null]>([
    // page from, removed by (at 20, 30), file written at, switch record, what stands
    ["file", "", -30, "own", STORE],
    ["file", "", 40, "own", FILE],
    ["store", "", -30, "own", STORE],
    ["store", "", 40, "own", STORE],
    ["aside", "", -30, "own", STORE],
    ["aside", "", 40, "own", STORE],
    ["file", "", 40, "late", FILE],
    ["file", "", -30, "late", STORE],
    ["file", "agent", 15, "own", null],
    ["file", "agent", 40, "own", FILE],
    ["store", "agent", 15, "own", null],
    ["store", "agent", 40, "own", FILE],
    ["aside", "agent", 15, "own", null],
    ["aside", "agent", 40, "own", FILE],
    ["store", "agent", 15, "back", null],
    ["store", "agent", 15, "beside", FILE],
    ["file", "person", 40, "own", null],
    ["store", "person", 40, "own", null],
    ["aside", "person", 40, "own", null],
    ["store", "agent, person", 25, "own", null],
    ["store", "agent, person", 40, "own", null],
    ["store", "person", 40, "late", null],
    ["store", "person", -30, "back", null],
    ["store", "person", 40, "back", null],
    ["store", "person", 40, "beside", FILE],
  ])("from the %s, removed by [%s], file at %d, marks %s: %p", (origin, who, at, marks, stands) => {
    const m = importer(origin, removers(who), marks);
    const content = text(FILE, BY_PERSON);
    file(m, PAGE, content, at * MINUTE);
    const { named } = lateImport(m);
    const whole = stands === null ? null : text(stands);
    expect(read(m)).toBe(stands === FILE ? content : whole);
    expect(named).toEqual(stands === FILE ? [] : [PAGE]);
    const again = lateImport(m);
    expect([again.imported, again.named]).toEqual([0, []]);
  });
});

describe("what the import reads of the store", () => {
  test("a text written into the page after its file was set aside stands over another old file", () => {
    const a = switched();
    write(a, text(STORE));
    file(a, PAGE, text("the cove"), -HOUR);
    lateImport(a);
    write(a, text("the cove"));
    file(a, PAGE, text("the marsh"), -5 * HOUR);
    expect(lateImport(a).named).toEqual([PAGE]);
    expect(read(a)).toBe(text("the cove"));
  });

  test("a page written while the import runs is found by its batch", () => {
    const a = switched();
    const page = (n: number): string => `Brain/notes/p${String(n).padStart(4, "0")}.md`;
    // More than one batch holds.
    const last = 520;
    for (let n = 0; n <= last; n++) file(a, page(n), text(`shore ${n}`), -HOUR);
    let first = true;
    const outcome = migrateStore(a.vault, {
      ...FAST,
      hooks: {
        afterItemAppended: () => {
          if (first) write(a, text(STORE), page(last));
          first = false;
        },
      },
    });
    if (outcome.mode !== "transition") throw new Error(`unexpected ${outcome.mode}`);
    expect([read(a, page(last)), outcome.older_than_store]).toEqual([text(STORE), [page(last)]]);
    expect(read(a, page(last - 1))).toBe(text(`shore ${last - 1}`));
  });

  test("a stopped import names its files when it goes on, and only then", () => {
    const a = switched();
    write(a, text(STORE));
    file(a, PAGE, text("the cove"), -HOUR);
    expect(() =>
      migrateStore(a.vault, {
        ...FAST,
        hooks: {
          afterShardAppended: () => {
            throw new Error("stopped");
          },
        },
      }),
    ).toThrow("stopped");
    a.use();
    expect(lateImport(a).named).toEqual([PAGE]);
    expect(lateImport(a).named).toEqual([]);
  });

  /** `a` wrote a large text of `rel` whose line alone reached `b`. */
  function textMissing(rel = PAGE, more = ""): readonly [Machine, Machine, string] {
    const [a, b] = switchedAndNext();
    a.use();
    file(a, PAGE, text("the cove"), -3 * HOUR);
    lateImport(a);
    sync(a, b);
    migrate(b);
    sync(b, a);
    a.use();
    const large = text(`${STORE}${" and the marsh".repeat(20_000)}`, more);
    write(a, large, rel);
    sync(a, b, (path) => !path.includes("blob"));
    b.use();
    return [a, b, large];
  }
  /** The import that runs by itself, which reads the tree only where something changed. */
  const byItself = (m: Machine): ReturnType<typeof runAutoTransition> =>
    runAutoTransition({
      store: m.store(),
      vault: m.vault,
      agent: "tester",
      at: migrationSite(),
      vaultId: null,
      trigger: "worker",
      preferenceText: MIGRATION_HOST.preferenceText,
    });

  test("a file of a known page waits while a text of the store has not arrived, and the next import decides", () => {
    const [a, b, large] = textMissing();
    file(b, PAGE, text("the dunes"), -HOUR);
    // The missing text alone keeps the import from being complete. The file is
    // an hour old by then: a fresh one is read again in any case.
    const first = ahead(HOUR, () => lateImport(b, false));
    expect([first.waiting, first.named]).toEqual([[PAGE], []]);
    expect(first.shown).toContain(`  ${PAGE}\n`);
    // The line and the way on without its text, with the days it takes.
    expect(first.shown).toMatch(
      /7 days[^\n]+\n {2}o2b store shard quarantine shared\/events\/dev-a\/\d{4}-\d\d\.jsonl --offset \d+\n/,
    );
    expect(read(b)).toBe(text("the cove"));
    sync(a, b);
    const second = ahead(HOUR, () => byItself(b));
    expect(second).toMatchObject({ status: "imported", older_than_store: [PAGE] });
    expect(read(b)).toBe(large);
  });

  test("a page the store holds nothing of comes in beside a missing text, and the text wins once it is here", () => {
    const NEXT = "Brain/notes/gulls.md";
    const [a, b, large] = textMissing(NEXT);
    file(b, NEXT, text("the dunes"), -HOUR);
    file(b, "Brain/notes/knots.md", text("the shore"), -HOUR);
    const first = ahead(HOUR, () => byItself(b));
    expect(first).toMatchObject({ status: "imported", imported: 2 });
    expect(first).not.toHaveProperty("waiting_for_store");
    expect([read(b, NEXT), read(b, "Brain/notes/knots.md")]).toEqual([
      text("the dunes"),
      text("the shore"),
    ]);
    // Nothing changed in the tree: only the text arrived.
    sync(a, b);
    const second = ahead(3 * HOUR, () => byItself(b));
    expect(second).toMatchObject({ status: "imported", older_than_store: [NEXT] });
    expect([read(b, NEXT), read(b, "Brain/notes/knots.md")]).toEqual([large, text("the shore")]);
    expect(lateImport(b).named).toEqual([NEXT]);
    expect(lateImport(b).named).toEqual([]);
  });

  test("a text that arrives while a machine migrates wins, and the next import names the file", () => {
    const NEXT = "Brain/notes/gulls.md";
    const [a, b] = switchedAndNext();
    a.use();
    write(a, text("the pier".repeat(20_000)), NEXT);
    b.use();
    file(b, NEXT, text("the dunes"), -HOUR);
    const migrated = ahead(HOUR, () =>
      runMigration(b.vault, {
        ...FAST,
        hooks: {
          afterBackup: () => sync(a, b, (path) => !path.includes("blob")),
          beforeVerify: () => sync(a, b),
        },
      }),
    );
    expect(migrated.ok).toBe(true);
    expect(migrated).not.toHaveProperty("older_than_store");
    b.use();
    expect(read(b, NEXT)).toBe(text("the pier".repeat(20_000)));
    const next = ahead(3 * HOUR, () => byItself(b));
    expect(next).toMatchObject({ status: "imported", older_than_store: [NEXT] });
    expect(lateImport(b).named).toEqual([NEXT]);
  });

  test("a page that came in beside a missing text is edited in its file like any other", () => {
    const [a, b] = textMissing("Brain/notes/gulls.md");
    const NEXT = "Brain/notes/knots.md";
    file(b, NEXT, text("the dunes"), -2 * HOUR);
    lateImport(b, false);
    file(b, NEXT, text("the shore"), -HOUR);
    lateImport(b, false);
    expect(read(b, NEXT)).toBe(text("the shore"));
    sync(a, b);
    b.use();
    write(b, text(STORE), NEXT);
    file(b, NEXT, text("the heath"), HOUR);
    expect(lateImport(b).named).toEqual([]);
    expect(read(b, NEXT)).toBe(text("the heath"));
  });

  test("an open file that comes in while a private text is missing is private", () => {
    const NEXT = "Brain/notes/gulls.md";
    const [a, b, large] = textMissing(NEXT, "visibility: private\n");
    file(b, NEXT, text("the dunes"), -HOUR);
    expect(lateImport(b, false).waiting).toEqual([]);
    expect(read(b, NEXT)).toBe(text("the dunes"));
    sync(a, b);
    expect([lateImport(b).named, read(b, NEXT)]).toEqual([[NEXT], large]);
    const shared = readPartition(join(b.storeRoot, "shared")).flatMap((shard) => shard.all);
    expect(shared.some((r) => JSON.stringify(r.body).includes("the dunes"))).toBe(false);
  });

  test("a line a person gave up as damaged holds no file back", () => {
    const [, b] = textMissing("Brain/notes/gulls.md");
    file(b, PAGE, text(FILE), -HOUR);
    expect(lateImport(b, false).waiting).toEqual([PAGE]);

    const partitionRoot = join(b.storeRoot, "shared");
    const [lost, path] = filesBelow(join(partitionRoot, "events", "dev-a"))
      .flatMap((shard) =>
        readShard(shard, { partitionRoot }).records.map((record) => [record, shard] as const),
      )
      .find(([record]) => record.bodyState === "pending")!;
    addQuarantine(b.storeRoot, {
      partition: "shared",
      shard: relative(partitionRoot, path).split("\\").join("/"),
      offset: lost.offset,
      sha256: lineSha256At(path, lost.offset, partitionRoot)!,
      kind: "blob-pending",
      reason: "test",
    });
    // The shard still counts as one that cannot be read whole.
    expect(lateImport(b, false).waiting).toEqual([]);
    expect(read(b)).toBe(text(FILE));
  });

  /** A machine whose file of a known page waits, because a line of the store has no end yet. */
  function waitingFile(): { m: Machine; arrives: () => void } {
    const [a, b] = switchedAndNext();
    a.use();
    file(a, PAGE, text("the cove"), -3 * HOUR);
    lateImport(a);
    sync(a, b);
    migrate(b);
    sync(b, a);
    a.use();
    write(a, text(STORE));
    sync(a, b);
    const shard = join(b.storeRoot, relative(a.storeRoot, lastShard(a)));
    const whole = readFileSync(shard);
    cutLastLine(b);
    file(b, PAGE, text(FILE), -HOUR);
    b.use();
    return { m: b, arrives: () => writeFileSync(shard, whole) };
  }

  test("a file waits while the last line of another machine's shard is still being written", () => {
    const { m, arrives } = waitingFile();
    expect(lateImport(m, false).waiting).toEqual([PAGE]);
    expect(() => removeLegacy(m.vault)).toThrow(/wait/);
    arrives();
    const second = lateImport(m);
    expect([second.waiting, second.named, read(m)]).toEqual([[], [PAGE], text(STORE)]);
  });

  const WINDOWS = process.platform === "win32";
  const UNREADABLE: ReadonlyArray<[string, boolean, (shard: string) => () => void]> = [
    [
      "may not be read",
      CHMOD_CANNOT_DENY,
      (shard) => {
        chmodSync(shard, 0o000);
        return () => chmodSync(shard, 0o600);
      },
    ],
    [
      "is a link",
      WINDOWS,
      (shard) => {
        const aside = `${shard}.aside`;
        renameSync(shard, aside);
        symlinkSync(aside, shard);
        return () => renameSync(aside, shard);
      },
    ],
  ];
  for (const [how, skipped, hide] of UNREADABLE)
    test.skipIf(skipped)(`a file of a known page waits while a shard of the store ${how}`, () => {
      const [a, b] = switchedAndNext();
      a.use();
      file(a, PAGE, text("the cove"), -3 * HOUR);
      lateImport(a);
      sync(a, b);
      migrate(b);
      b.use();
      write(b, text(STORE));
      sync(b, a);
      const [shard] = filesBelow(join(a.storeRoot, "shared", "events", "dev-b"));
      file(a, PAGE, text(FILE), -HOUR);
      const show = hide(shard!);
      try {
        const first = lateImport(a, false);
        expect([first.waiting, first.named]).toEqual([[PAGE], []]);
      } finally {
        show();
      }
      const second = lateImport(a);
      expect([second.waiting, second.named, read(a)]).toEqual([[], [PAGE], text(STORE)]);
    });

  test.each(["and by a person before", "alone"])(
    "a rollback copies a rule of which a part is older aside, named by it %s",
    (by) => {
      const { history } = RULES.find(({ name }) => name.startsWith("rewritten in the store by a"))!;
      const m = history() as Machine;
      const left = readFileSync(join(m.vault, RULE), "utf8");
      if (by !== "alone") expect(lateImport(m).named).toEqual([RULE]);
      const { legacy_tree_kept: kept } = rollback(m.vault);
      expect(readFileSync(join(kept!, RULE), "utf8")).toBe(left);
    },
  );

  test("a rollback copies a file that waits aside before it restores the tree", () => {
    const { m } = waitingFile();
    const { legacy_tree_kept: kept } = rollback(m.vault);
    expect(readFileSync(join(kept!, PAGE), "utf8")).toBe(text(FILE));
  });

  /** A removal of `m` that was stopped once the tree lay in its archive. */
  function stoppedRemoval(m: Machine): void {
    const store = m.store();
    const archive = join(store.deviceStateDir, LEGACY_ARCHIVE_DIR, "2026-11-08T10-00-00-000Z");
    mkdirSync(archive, { recursive: true });
    renameSync(join(m.vault, "Brain"), join(archive, "Brain"));
    writeFileSync(
      join(migrationDir(store), "removal.json"),
      `${JSON.stringify({ vault: m.vault, at: "2026-11-08T10:00:00.000Z", archive })}\n`,
    );
  }

  /** The error of a removal that must refuse, and what the command shows of the next one. */
  async function refusedRemoval(m: Machine) {
    const { RemovalStoppedError } = await openStoreMigration().removal();
    let error: unknown;
    try {
      removeLegacy(m.vault);
    } catch (thrown) {
      error = thrown;
    }
    if (!(error instanceof RemovalStoppedError)) throw new Error("not refused", { cause: error });
    const shown: string[] = [];
    const spy = spyOn(process.stderr, "write").mockImplementation((chunk) => {
      shown.push(String(chunk));
      return true;
    });
    try {
      expect(await runRemoveLegacy(m.vault, defaultConfigPath(), false, false)).toBe(1);
    } finally {
      spy.mockRestore();
    }
    return { error, shown: shown.join("") };
  }

  test("what is read of a refused removal that ran by itself holds no name and no number of files", () => {
    const { m } = waitingFile();
    const saved = process.env[AUTO_LEGACY_REMOVAL_ENV];
    process.env[AUTO_LEGACY_REMOVAL_ENV] = "true";
    process.env[AUTO_MIGRATION_ENV] = "true";
    try {
      const state = runAutoLegacyRemoval(m.vault);
      expect(state?.outcome).toBe("refused");
      expect(state?.reason).toMatch(/^files .* wait .*; nothing was moved/);
      expect(JSON.stringify(state)).not.toContain("terns");
      expect(state?.reason).not.toMatch(/\d/);
    } finally {
      if (saved === undefined) delete process.env[AUTO_LEGACY_REMOVAL_ENV];
      else process.env[AUTO_LEGACY_REMOVAL_ENV] = saved;
    }
  });

  test("a resumed removal names the files a stopped run had noted, and those that came since", () => {
    const NEXT = "Brain/notes/gulls.md";
    const a = switched();
    for (const rel of [PAGE, NEXT]) write(a, text(STORE), rel);
    file(a, PAGE, text(FILE), -HOUR);
    byItself(a);
    stoppedRemoval(a);
    file(a, NEXT, text(FILE), -HOUR);
    const { deviceStateDir } = a.store();
    const lies = join(deviceStateDir, LEGACY_ARCHIVE_DIR, "2026-11-08T10-00-00-000Z", PAGE);
    expect(readFileSync(lies, "utf8")).toBe(text(FILE));
    const done = removeLegacy(a.vault);
    if (!done.removed) throw new Error(`not removed: ${done.reason}`);
    expect(done.older_than_store).toEqual([NEXT, PAGE]);
  });

  test("a file a stopped removal moved away stays noted while an import names the others", () => {
    const a = switched();
    write(a, text(STORE));
    file(a, PAGE, text(FILE), -HOUR);
    byItself(a);
    stoppedRemoval(a);
    // The report of this run holds nothing of the file: it lies in the archive.
    expect(lateImport(a).named).toEqual([]);
    const done = removeLegacy(a.vault);
    if (!done.removed) throw new Error(`not removed: ${done.reason}`);
    expect(done.older_than_store).toEqual([PAGE]);
  });

  test("a removal that finds a file waiting in the archive puts the tree back, and names the file once it is imported", async () => {
    const { m, arrives } = waitingFile();
    stoppedRemoval(m);
    const { error, shown } = await refusedRemoval(m);
    expect(error.message).toMatch(/^files .* wait .*; the tree was put back/);
    expect(error.message).not.toMatch(/terns|\d/);
    expect(error.waiting).toEqual([PAGE]);
    // The command a person runs names them beside the message.
    expect(shown).toContain(`  ${PAGE}\n`);
    expect(readFileSync(join(m.vault, PAGE), "utf8")).toBe(text(FILE));
    m.use();
    expect(m.records().some((r) => r.kind === "legacy-tree-removed")).toBe(false);

    arrives();
    const done = removeLegacy(m.vault);
    if (!done.removed) throw new Error(`not removed: ${done.reason}`);
    expect(done.older_than_store).toEqual([PAGE]);
    const { describeBytes } = await openStoreMigration().groups("sizes");
    expect(removedLines(done, { describeBytes })).toContain(`  ${PAGE}`);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a rollback that stops before the tree is restored names the older files in its next run",
    () => {
      const a = switched();
      write(a, text(STORE));
      file(a, PAGE, text(FILE), -HOUR);
      const notes = join(a.vault, "Brain", "notes");
      chmodSync(notes, 0o500);
      try {
        expect(() => rollback(a.vault)).toThrow();
      } finally {
        chmodSync(notes, 0o700);
      }
      a.use();
      const left = (): unknown => readLeftFiles(migrationDir(a.store()), a.vault).older;
      expect(left()).toEqual([PAGE]);
      expect(rollback(a.vault).legacy_tree_kept).not.toBeNull();
      a.use();
      expect(left()).toEqual([]);
    },
  );

  test("a machine does not change to the store beside such a line while it holds a rule in a file", () => {
    const [a, b] = switchedAndNext();
    a.use();
    write(a, text(STORE));
    sync(a, b);
    cutLastLine(b);
    const rule = "Brain/preferences/pref-terns.md";
    b.use();
    file(
      b,
      rule,
      "---\nid: pref-terns\nkind: brain-preference\ntopic: terns\n" +
        "created_at: 2026-01-01T00:00:00Z\nprinciple: watch the shore\n---\n\nProse.\n",
      -HOUR,
    );
    const snapshots = (): number => readdirSync(join(b.vault, BRAIN_SNAPSHOTS_REL)).length;
    const byItself = () => {
      b.use();
      process.env[AUTO_MIGRATION_ENV] = "true";
      return runAutoStoreMigration(b.vault, { settleMs: 0 });
    };
    const first = byItself();
    expect([first.outcome, first.error]).toEqual([AUTO_MIGRATION_OUTCOME.waiting, null]);
    expect(first.wait?.reason).toMatch(/^files of the vault wait/);
    expect(first.wait?.reason).not.toMatch(/terns|\d/);
    const taken = snapshots();
    const byPerson = migrateStore(b.vault, FAST);
    expect(byPerson).toMatchObject({ mode: "waiting", ok: false, wait: { files: [rule] } });
    expect(renderOutcome(byPerson)).toContain(`\n  ${rule}\n`);
    // While the same is missing, a run takes no backups to say so again.
    expect([byItself().outcome, snapshots()]).toEqual([AUTO_MIGRATION_OUTCOME.waiting, taken]);
    // The next start tries again: a wait is no failure with a time to cool down.
    sync(a, b);
    expect(byItself().outcome).toBe(AUTO_MIGRATION_OUTCOME.applied);
    expect(read(b)).toBe(text(STORE));
  });

  test.each([
    ["", 0],
    [" of a shard whose machine has a clock 3 days ahead", 72 * HOUR],
  ])("a last line that stays cut off holds nothing back%s", (_, aheadMs) => {
    const [a, b] = textMissing();
    sync(a, b);
    const shard = cutLastLine(b);
    const at = new Date(Date.now() + aheadMs);
    utimesSync(shard, at, at);
    file(b, PAGE, text("the dunes"), 2 * HOUR);
    b.use();
    expect(ahead(3 * HOUR, () => lateImport(b)).waiting).toEqual([]);
    expect(read(b)).toBe(text("the dunes"));
  });
});

describe("a file beside a private page of the store", () => {
  const PRIVATE = "visibility: private\n";
  /** Whether the shared partition says `word`. */
  const shared = (m: Machine, word: string): boolean =>
    readPartition(join(m.storeRoot, "shared")).some((shard) =>
      shard.all.some((record) => JSON.stringify(record.body).includes(word)),
    );

  test.each([
    ["older than it", "store", "", -30, STORE],
    ["later than it", "file", "", 40, FILE],
    ["left after an agent removed it", "store", "agent", 15, null],
    ["left after a person removed it", "store", "person", 40, null],
  ] as const)("%s is imported as private", (_, origin, who, at, stands) => {
    const a = switched();
    if (origin === "file") {
      file(a, PAGE, text("the cove"), -3 * HOUR);
      lateImport(a);
    }
    write(a, text(STORE, PRIVATE));
    ahead(20 * MINUTE, () => {
      if (who === "person") asPerson(() => remove(a));
      if (who === "agent") remove(a);
    });
    file(a, PAGE, text(FILE), at * MINUTE);
    lateImport(a);
    const now = read(a);
    if (stands === null) expect(now).toBeNull();
    else expect(now).toContain(stands);
    expect(shared(a, FILE)).toBe(false);
    if (stands !== null) expect(laneEntryInPrivate(a.vault, join(a.vault, PAGE))).toBe(true);
  });

  test.each([
    ["with other marks", "visibility: team\n", "visibility: [team, private]\n"],
    ["with a comment in its head", "# the head\nsource: field\n", "# the head\nsource: field\n"],
    ["without a mark", "", "visibility: private\n"],
    ...['visibility: ["a]b\n  c", ops]\n', 'visibility: [{name: "a]b"},\n  ops]\n'].map(
      (declared, i) => {
        const lines = `${declared}place:\n  coast: north # of the river\n`;
        return [`with the lines ${i + 1} an edit would lose`, lines, lines] as const;
      },
    ),
  ])(
    "an open page %s moves there when a private file is set aside, also after a rollback",
    (_, more, now) => {
      const a = switched();
      write(a, text(STORE, more));
      file(a, PAGE, text(FILE, PRIVATE), HOUR);
      expect(lateImport(a).named).toEqual([PAGE]);
      expect(laneEntryInPrivate(a.vault, join(a.vault, PAGE))).toBe(true);
      expect(read(a)).toContain(STORE);
      expect(read(a)).toContain(now);
      // A machine that holds only the shared part sees no page there.
      const open = readPartition(join(a.storeRoot, "shared")).flatMap((shard) => shard.all);
      expect(foldLaneEntries(open).entries.get("notes/terns")?.removed).toBe(true);
      expect(lateImport(a).imported).toBe(0);

      rollback(a.vault);
      const restored = join(a.vault, PAGE);
      expect(readFileSync(restored, "utf8")).toContain(STORE);
      expect(isPrivatePageFile(restored, a.vault)).toBe(true);
    },
  );

  const REWRITE = "kind: brain-skill-proposal\nrewrites_skill: terns\n";
  test.each([
    ["a file of a skill", "private", "Brain/notes/SKILL.md", "", true],
    ["a file of a skill", "open", "Brain/notes/SKILL.md", "", false],
    ["a rewrite of a skill", "private", "skills/terns/SKILL.md", REWRITE, true],
    ["a rewrite of a skill", "open", "skills/terns/SKILL.md", REWRITE, false],
  ])(
    "an open page moves there when %s is set aside: a skill that is %s",
    (_, __, skill, head, moves) => {
      const a = switched();
      write(a, text(STORE));
      file(a, skill, `---\nname: terns\n${moves ? PRIVATE : ""}---\nSteps.\n`, 0);
      file(a, PAGE, text(FILE).replace("kind: note\n", head || "kind: note\n"), -HOUR);
      expect(lateImport(a).named).toEqual([PAGE]);
      expect(laneEntryInPrivate(a.vault, join(a.vault, PAGE))).toBe(moves);
      expect(read(a)).toContain(STORE);
      expect(shared(a, FILE)).toBe(!moves);
    },
  );

  test.each(["agent", "person"])(
    "a move stopped halfway takes no page away and is ended by the next import, page of %s",
    (who) => {
      const a = switched();
      if (who === "person") asPerson(() => write(a, text(STORE)));
      else write(a, text(STORE));
      file(a, PAGE, text(FILE, PRIVATE), -HOUR);
      const sharedText = (): string | undefined =>
        foldLaneEntries(
          readPartition(join(a.storeRoot, "shared")).flatMap(({ all }) => all),
        ).entries.get("notes/terns")?.value?.text;
      const before = sharedText();
      expect(before).toContain(STORE);
      a.use();
      expect(() =>
        migrateStore(a.vault, {
          ...FAST,
          hooks: {
            afterShardAppended: () => {
              throw new Error("stopped");
            },
          },
        }),
      ).toThrow("stopped");
      a.use();
      // Here the page is private already; elsewhere nothing is there that was not.
      expect(read(a)).toContain(STORE);
      expect(laneEntryInPrivate(a.vault, join(a.vault, PAGE))).toBe(true);
      expect(sharedText()).toBe(before);

      expect(lateImport(a).named).toEqual([PAGE]);
      const stands = read(a)!;
      expect(stands).toContain(STORE);
      expect(stands.match(/private/g)).toHaveLength(1);
      expect([laneEntryInPrivate(a.vault, join(a.vault, PAGE)), sharedText()]).toEqual([
        true,
        undefined,
      ]);
      const records = a.records().length;
      expect([lateImport(a).imported, a.records().length]).toEqual([0, records]);
    },
  );

  test("an open file set aside while the text of a rule is missing leaves its page open", () => {
    const [a, b] = switchedAndNext();
    a.use();
    file(a, PAGE, text("the cove"), -3 * HOUR);
    lateImport(a);
    sync(a, b);
    migrate(b);
    sync(b, a);
    a.use();
    write(a, text(STORE));
    appendRecord(a.store(), {
      partition: "shared",
      stream: "events",
      kind: PREFERENCE_SET_KIND,
      agent: "tester",
      body: {
        authority: "agent",
        preference: "pref-terns",
        fields: { principle: "watch the shore ".repeat(5_000) },
      },
    });
    sync(a, b, (path) => !path.includes("blob"));
    b.use();
    file(b, PAGE, text(FILE), -HOUR);
    expect(lateImport(b, false).named).toEqual([PAGE]);
    sync(a, b);
    b.use();
    expect(read(b)).toBe(text(STORE));
    expect(laneEntryInPrivate(b.vault, join(b.vault, PAGE))).toBe(false);
  });

  test("a second old file stays below a page that moved there with a text from its file", () => {
    const a = switched();
    file(a, PAGE, text("the cove"), -9 * HOUR);
    lateImport(a);
    write(a, text(STORE));
    file(a, PAGE, text(STORE), MINUTE);
    lateImport(a);
    file(a, PAGE, text(FILE, PRIVATE), -HOUR);
    expect(lateImport(a).named).toEqual([PAGE]);
    file(a, PAGE, text("the marsh"), -2 * HOUR);
    expect(lateImport(a).named).toEqual([PAGE]);
    expect(read(a)).toContain(STORE);
  });

  test("an open file beside a page that came in early as private stays out of the shared part", () => {
    const NEXT = "Brain/notes/gulls.md";
    const [a, b] = switchedAndNext();
    migrate(b);
    sync(b, a);
    a.use();
    write(a, text("the pier".repeat(20_000)));
    sync(a, b, (path) => !path.includes("blob"));
    b.use();
    file(b, NEXT, text("the cove", PRIVATE), -2 * HOUR);
    lateImport(b, false);
    // The text is here now, and the line of another page has no end yet.
    a.use();
    write(a, text(STORE), "Brain/notes/knots.md");
    sync(a, b);
    cutLastLine(b);
    b.use();
    file(b, NEXT, text(FILE), -3 * HOUR);
    lateImport(b);
    expect(shared(b, FILE)).toBe(false);
  });

  test("on a machine without files a page an agent removed comes back as open as its file", () => {
    const a = onFiles().machine("dev-a");
    migrate(a);
    write(a, text(STORE, PRIVATE));
    remove(a);
    file(a, PAGE, text(FILE), 40 * MINUTE);
    lateImport(a);
    expect([read(a), shared(a, FILE)]).toEqual([text(FILE), true]);
  });
});
