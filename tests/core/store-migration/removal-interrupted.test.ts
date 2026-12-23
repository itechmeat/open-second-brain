/**
 * A removal of the legacy tree whose archive is on another volume, stopped
 * while it copies the tree or deletes its source, in either direction:
 * every file that was in the vault is afterwards whole in the vault or in
 * the archive, and only a removal that archived everything says so.
 */
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";

import { AUTO_STORE_MIGRATION_ENV } from "../../../src/core/config.ts";
import { migrationGatePath } from "../../../src/core/migration-gate.ts";
import type { OwnerProtection } from "../../../src/core/paths/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import {
  autoRemovalNoticeFor,
  type AutoRemovalState,
} from "../../../src/core/store-migration/auto-removal-notice.ts";
import { migrationDir } from "../../../src/core/store-migration/journal.ts";
import { MigrationGateBusyError } from "../../../src/core/store-migration/quiesce.ts";
import {
  LEGACY_ARCHIVE_DIR,
  readRemovalInProgress,
  RemovalStoppedError,
  secretStagingName,
  type RemovalResult,
} from "../../../src/core/store-migration/removal.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../helpers/platform.ts";
import { moveNeverHeld } from "../../helpers/held-partitions.ts";
import { makeFleet, type Fleet, type Machine } from "./fixtures/fleet.ts";
import { runMigration } from "./fixtures/migrate.ts";
import {
  cutInHalf,
  filesBelow,
  STOPPED,
  stopFs,
  treeOf,
  type StoppedFs,
} from "./fixtures/stopped-fs.ts";
import { removeLegacyTree, runAutoLegacyRemoval } from "./fixtures/outcome.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const AT = "2026-11-08T10:00:00.000Z";
const PAGE = "Brain/preferences/pref-open.md";
const INDEX = ".open-second-brain/brain.sqlite";
const LATE = "Brain/inbox/2026-11-08-secret.md";
/** Every how many changes a run is stopped, to bound the time; 1 stops at every one. */
const STEP = 17;
const ROOTS = ["Brain", ".open-second-brain"];

let fleet: Fleet | null = null;
let faults: StoppedFs | null = null;
afterEach(() => {
  faults?.restore();
  faults = null;
  fleet?.cleanup();
  fleet = null;
});

interface Ready {
  readonly a: Machine;
  readonly archive: string;
  /** Every legacy file of the vault, by vault-relative path. */
  readonly before: Map<string, string>;
}

const at = (root: string, rel: string): string => join(root, ...rel.split("/"));

/** The legacy roots below `root`. */
function legacy(root: string): Map<string, string> {
  return new Map([...treeOf(root)].filter(([rel]) => ROOTS.includes(rel.split("/")[0]!)));
}

function ready(): Ready {
  fleet = makeFleet(["dev-a"]);
  const a = fleet.machine("dev-a");
  a.use();
  expect(runMigration(a.vault, { settleMs: 0 }).ok).toBe(true);
  const archive = join(a.store().deviceStateDir, LEGACY_ARCHIVE_DIR, AT.replace(/[:.]/g, "-"));
  return { a, archive, before: legacy(a.vault) };
}

/** Remove the tree with the vault on a volume of its own, stopped at change `stopAt`. */
function remove(r: Ready, stopAt = 0): { result: RemovalResult | null; stopped: boolean } {
  faults = stopFs(stopAt, [r.a.vault, dirname(r.archive)], r.a.vault);
  let result: RemovalResult | null = null;
  try {
    result = removeLegacyTree(r.a.vault, r.a.store(), {
      agent: "t",
      force: true,
      now: new Date(AT),
    });
  } catch (error) {
    if (!String(error).includes(STOPPED)) throw error;
  }
  const stopped = faults.stopped();
  faults.restore();
  faults = null;
  return { result, stopped };
}

/** Files of the wanted tree that are whole neither in the vault nor in the archive. */
function lost(r: Ready, wanted: Map<string, string> = r.before): string[] {
  const places = [legacy(r.a.vault), existsSync(r.archive) ? legacy(r.archive) : new Map()];
  return [...wanted]
    .filter(([rel, text]) => places.every((place) => place.get(rel) !== text))
    .map(([rel]) => rel);
}

function recorded(r: Ready): boolean {
  return r.a.records().some((record) => record.kind === "legacy-tree-removed");
}

/** The finished removal: the vault holds no legacy file, the archive every one it did not skip. */
function expectRemoved(r: Ready, result: RemovalResult | null, wanted = r.before): void {
  if (result?.removed !== true) throw new Error(`not removed: ${JSON.stringify(result)}`);
  expect([...legacy(r.a.vault).keys()]).toEqual([]);
  expect(result.archive).toBe(r.archive);
  expect(lost(r, wanted).filter((rel) => !skipped(result, rel))).toEqual([]);
  expect(recorded(r)).toBe(true);
  expect(readRemovalInProgress(r.a.store())).toBeNull();
}

function skipped(result: RemovalResult, rel: string): boolean {
  return (
    result.removed && result.skipped.some((path) => rel === path || rel.startsWith(`${path}/`))
  );
}

/** The journal of a removal that began and did not finish: as 2.6.4 writes it, with `fields`. */
function journal(r: Ready, fields: Record<string, unknown> = {}): void {
  const entry = { vault: r.a.vault, at: AT, archive: r.archive, tree_already_left: false };
  writeFileSync(
    join(migrationDir(r.a.store()), "removal.json"),
    `${JSON.stringify({ ...entry, ...fields })}\n`,
  );
}

describe("what a removal of an earlier release left when it stopped", () => {
  /** `Brain/` copied whole into the archive, as that release did before it deleted the source. */
  const copied = (): Ready => {
    const r = ready();
    mkdirSync(r.archive, { recursive: true });
    cpSync(join(r.a.vault, "Brain"), join(r.archive, "Brain"), { recursive: true });
    journal(r);
    return r;
  };

  test("the copy complete, the source partly deleted", () => {
    const r = copied();
    rmSync(join(r.a.vault, "Brain", "preferences"), { recursive: true });
    unlinkSync(at(r.a.vault, "Brain/pinned.md"));
    expect(lost(r)).toEqual([]);
    expectRemoved(r, remove(r).result);
  });

  test("the copy partial, one file cut short, the source whole", () => {
    const r = copied();
    rmSync(join(r.archive, "Brain", "log"), { recursive: true });
    cutInHalf(at(r.archive, PAGE));
    expectRemoved(r, remove(r).result);
  });

  test("an index started again empty in the vault does not stop the removal", () => {
    const r = ready();
    const old = r.before.get(INDEX)!;
    expect(old.length).toBeGreaterThan(0);
    mkdirSync(r.archive, { recursive: true });
    renameSync(join(r.a.vault, ".open-second-brain"), join(r.archive, ".open-second-brain"));
    journal(r);
    r.a.write(INDEX, "");
    expectRemoved(r, remove(r).result);
    // Neither index is kept: a rebuild recreates it.
    const kept = filesBelow(dirname(r.archive));
    expect(kept.filter((path) => basename(path) === "brain.sqlite")).toEqual([]);
  });

  test("a page edited in the vault since keeps its edit and the archived version", () => {
    const r = copied();
    rmSync(join(r.a.vault, "Brain", "log"), { recursive: true });
    const edit = r.before.get(PAGE)!.replace("Open rule", "Open rule edited since");
    r.a.write(PAGE, edit);
    expectRemoved(r, remove(r).result, new Map([...r.before, [PAGE, edit]]));
    // The edit reached the store, and the version it replaced is kept too.
    expect(r.a.records().some((x) => JSON.stringify(x.body).includes("edited since"))).toBe(true);
    const kept = filesBelow(dirname(r.archive)).map((path) => readFileSync(path, "utf8"));
    expect(kept).toContain(r.before.get(PAGE)!);
  });
});

test("on one volume, a root sync created again is merged into the archive", () => {
  const r = ready();
  mkdirSync(r.archive, { recursive: true });
  for (const top of ROOTS) renameSync(join(r.a.vault, top), join(r.archive, top));
  journal(r);
  const edit = r.before.get(PAGE)!.replace("Open rule", "Open rule edited since");
  r.a.write(PAGE, edit);
  const result = removeLegacyTree(r.a.vault, r.a.store(), {
    agent: "t",
    force: true,
    now: new Date(AT),
  });
  expectRemoved(r, result, new Map([...r.before, [PAGE, edit]]));
  if (!result.removed) throw new Error("not removed");
  // The replaced version is kept, and the report names where.
  const kept = at(result.replaced!, PAGE);
  expect(readFileSync(kept, "utf8")).toBe(r.before.get(PAGE)!);
  // A folder of secrets may be among them: the new folders are their owner's alone.
  if (process.platform !== "win32") expect(statSync(dirname(kept)).mode & 0o777).toBe(0o700);
});

test("a removal across volumes stopped at points all through it, twice, then finished", () => {
  const whole = ready();
  const { result } = remove(whole);
  expectRemoved(whole, result);
  const recreated = result!;
  let reached = 0;
  for (let step = 1; ; step += STEP) {
    fleet!.cleanup();
    const r = ready();
    const missing = (): string[] => lost(r).filter((rel) => !skipped(recreated, rel));
    const first = remove(r, step);
    expect(missing()).toEqual([]);
    if (!first.stopped) break;
    reached += 1;
    expect(first.result).toBeNull();
    // Stopped after its record was written, the removal is done; before it, it goes on.
    if (recorded(r)) continue;
    const second = remove(r, step + 1);
    expect(missing()).toEqual([]);
    if (second.stopped && !recorded(r)) remove(r);
    expect(missing()).toEqual([]);
    expect([...legacy(r.a.vault).keys()]).toEqual([]);
    expect(recorded(r)).toBe(true);
  }
  expect(reached).toBeGreaterThan(5);
});

/** A removal that moved everything and then met a page it cannot import here. */
const heldBack = (): Ready => {
  const r = ready();
  for (const device of ["dev-b", "dev-c"]) {
    appendRecord(r.a.store(), {
      partition: "shared",
      stream: "settings",
      kind: "device-retire",
      agent: "t",
      body: { authority: "human", device },
    });
  }
  moveNeverHeld(r.a.storeRoot, join(fleet!.parent, "private-aside"));
  r.a.write(
    LATE,
    "---\nid: sig-secret\ntopic: secret\nprinciple: secret\nvisibility: private\n---\nRaw.\n",
  );
  const before = legacy(r.a.vault);
  mkdirSync(r.archive, { recursive: true });
  for (const top of ROOTS) {
    if (existsSync(join(r.a.vault, top))) renameSync(join(r.a.vault, top), join(r.archive, top));
  }
  journal(r);
  return { ...r, before };
};

describe("secrets a removal copies across volumes", () => {
  const FOLDERS = [".open-second-brain/secrets", ".open-second-brain/keys"];
  const SECRETS = FOLDERS.map((folder) => `${folder}/made-up`);

  /** Run the removal and name each restriction and each place a secret was copied to, in order. */
  const order = (r: Ready): { log: string[]; result: RemovalResult } => {
    const log: string[] = [];
    const named = (path: string): string =>
      relative(path.startsWith(r.archive) ? r.archive : r.a.vault, path)
        .split(sep)
        .join("/");
    const protect = Object.assign(
      (path: string, kind: string, _platform?: string, force?: boolean) => {
        expect([kind, filesBelow(path)]).toEqual(["directory", []]);
        // Made anew at a path this process may have restricted before.
        expect(force).toBe(true);
        log.push(`restrict ${named(path)}`);
        return true;
      },
      { warn: () => {} },
    ) as unknown as OwnerProtection;
    faults = stopFs(0, [], r.a.vault, (name, paths) => {
      const from = name === "cpSync" ? paths[0]! : "";
      if (FOLDERS.some((folder) => named(from).startsWith(folder))) {
        const copy = `copy ${named(dirname(paths[1]!))}`;
        if (log.at(-1) !== copy) log.push(copy);
      }
    });
    const result = removeLegacyTree(r.a.vault, r.a.store(), {
      agent: "t",
      force: true,
      now: new Date(AT),
      protectToOwner: protect,
    });
    return { log, result };
  };
  const wanted = FOLDERS.toSorted().flatMap((folder) => [`restrict ${folder}`, `copy ${folder}`]);

  test("their folder is restricted before the first one is written into the archive", () => {
    const r = ready();
    for (const rel of SECRETS) r.a.write(rel, "made up\n");
    const { log, result } = order(r);
    expect(result.removed).toBe(true);
    expect(log).toEqual(wanted);
    for (const rel of SECRETS) expect(readFileSync(at(r.archive, rel), "utf8")).toBe("made up\n");
  });

  test("and before the first one is put back into the vault", () => {
    const r = heldBack();
    for (const rel of SECRETS) {
      mkdirSync(dirname(at(r.archive, rel)), { recursive: true });
      writeFileSync(at(r.archive, rel), "made up\n");
    }
    const { log, result } = order(r);
    expect(result).toMatchObject({ removed: false, reason: "held-back" });
    expect(log).toEqual(wanted);
    for (const rel of SECRETS) expect(readFileSync(at(r.a.vault, rel), "utf8")).toBe("made up\n");
  });

  test("half a copy a stopped run left in the folder is not kept", () => {
    const r = heldBack();
    for (const root of [r.a.vault, r.archive]) {
      const half = at(root, `${FOLDERS[0]}/${secretStagingName(r.archive)}`);
      mkdirSync(dirname(half), { recursive: true });
      writeFileSync(half, "half");
    }
    expect(remove(r).result).toMatchObject({ removed: false, reason: "held-back" });
    expect(
      filesBelow(r.a.vault).filter((path) => basename(path) === secretStagingName(r.archive)),
    ).toEqual([]);
  });
});

describe("a tree put back into the vault across volumes", () => {
  test("stopped at points all through it, twice, then run again", () => {
    let reached = 0;
    for (let step = 1; ; step += STEP) {
      const r = heldBack();
      const first = remove(r, step);
      expect(lost(r)).toEqual([]);
      expect(recorded(r)).toBe(false);
      if (!first.stopped) break;
      reached += 1;
      remove(r, step + 1);
      expect(lost(r)).toEqual([]);
      const last = remove(r).result;
      expect(last).toMatchObject({ removed: false, reason: "held-back", missing: ["private"] });
      // The whole tree is back in the vault, and nothing else was left there.
      expect([...legacy(r.a.vault)].toSorted()).toEqual([...r.before].toSorted());
      expect(readdirSync(r.a.vault).filter((name) => name.includes("put-back"))).toEqual([]);
      expect(readRemovalInProgress(r.a.store())).toBeNull();
      expect(recorded(r)).toBe(false);
      fleet!.cleanup();
      fleet = null;
    }
    expect(reached).toBeGreaterThan(1);
  });

  test("a page written in the vault since stays, beside the version it replaced", () => {
    const r = heldBack();
    r.a.write(PAGE, "written since\n");
    // An index started again meanwhile: the one it replaces is not kept.
    r.a.write(INDEX, "");
    // Half a copy the stopped run was making is not left behind either.
    writeFileSync(`${r.archive}.partial`, "half");
    const result = remove(r).result;
    expect(result).toMatchObject({ removed: false, reason: "held-back" });
    if (result?.removed !== false || result.reason !== "held-back") throw new Error("not held");
    expect(readFileSync(at(result.replaced!, PAGE), "utf8")).toBe(r.before.get(PAGE)!);
    expect(filesBelow(result.replaced!).map((path) => basename(path))).toEqual([basename(PAGE)]);
    expect(existsSync(`${r.archive}.partial`)).toBe(false);
    expect(lost(r, new Map([...r.before, [PAGE, "written since\n"]]))).toEqual([INDEX]);
    const kept = filesBelow(dirname(r.archive)).map((path) => readFileSync(path, "utf8"));
    expect(kept).toContain(r.before.get(PAGE)!);
  });

  test("a held back tree sync created again is never overwritten", () => {
    const r = heldBack();
    r.a.write(PAGE, "written since\n");
    r.a.write(LATE, r.before.get(LATE)!);
    expect(() => remove(r)).toThrow(/move them back by hand/);
    expect(readFileSync(at(r.a.vault, PAGE), "utf8")).toBe("written since\n");
    expect(lost(r)).toEqual([]);
  });

  test("an automatic removal that cannot put the tree back records what it replaced", () => {
    const r = heldBack();
    r.a.write(PAGE, "written since\n");
    r.a.write(LATE, r.before.get(LATE)!);
    const replaced = `${r.archive}.replaced`;
    const earlier = at(replaced, PAGE);
    mkdirSync(dirname(earlier), { recursive: true });
    writeFileSync(earlier, "replaced by the stopped run\n");
    // The test preload turns the automatic migration, and with it the removal, off.
    const setting = process.env[AUTO_STORE_MIGRATION_ENV];
    process.env[AUTO_STORE_MIGRATION_ENV] = "true";
    let state: AutoRemovalState | null;
    try {
      state = runAutoLegacyRemoval(r.a.vault, { now: new Date(AT) });
    } finally {
      if (setting === undefined) delete process.env[AUTO_STORE_MIGRATION_ENV];
      else process.env[AUTO_STORE_MIGRATION_ENV] = setting;
    }
    expect(state).toMatchObject({ outcome: "refused", replaced });
    expect(state!.reason).toMatch(/move them back by hand/);
    // The notice names the folder once, beside the clipped reason.
    const message = autoRemovalNoticeFor(state!, migrationSite(), new Date(AT), true)!.message;
    expect(message.split(replaced)).toHaveLength(2);
    expect(existsSync(earlier)).toBe(true);
  });

  test("an automatic removal names the folder a failed move displaced a page into", () => {
    const r = heldBack();
    r.a.write(PAGE, "written since\n");
    const replaced = `${r.archive}.replaced`;
    expect(existsSync(replaced)).toBe(false);
    const real = fs.cpSync;
    const spy = spyOn(fs, "cpSync").mockImplementation(((...args: Parameters<typeof fs.cpSync>) => {
      if (String(args[0]) === at(r.a.vault, PAGE)) {
        throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
      }
      return real(...args);
    }) as never);
    const setting = process.env[AUTO_STORE_MIGRATION_ENV];
    process.env[AUTO_STORE_MIGRATION_ENV] = "true";
    let state: AutoRemovalState | null = null;
    try {
      state = runAutoLegacyRemoval(r.a.vault, { now: new Date(AT) });
    } finally {
      spy.mockRestore();
      if (setting === undefined) delete process.env[AUTO_STORE_MIGRATION_ENV];
      else process.env[AUTO_STORE_MIGRATION_ENV] = setting;
    }
    expect(state).toMatchObject({ outcome: "refused", replaced });
    expect(state!.reason).toMatch(/ENOSPC/);
    expect(readFileSync(at(replaced, PAGE), "utf8")).toBe(r.before.get(PAGE)!);
  });

  test("a removal stopped by a file system fault keeps that fault as its cause", () => {
    const r = heldBack();
    r.a.write(PAGE, "written since\n");
    const replaced = `${r.archive}.replaced`;
    const fault = Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    const real = fs.cpSync;
    const spy = spyOn(fs, "cpSync").mockImplementation(((...args: Parameters<typeof fs.cpSync>) => {
      if (String(args[0]) === at(r.a.vault, PAGE)) throw fault;
      return real(...args);
    }) as never);
    let error: unknown;
    try {
      removeLegacyTree(r.a.vault, r.a.store(), {
        agent: "t",
        force: true,
        now: new Date(AT),
      });
    } catch (caught) {
      error = caught;
    } finally {
      spy.mockRestore();
    }
    expect(error).toBeInstanceOf(RemovalStoppedError);
    const stopped = error as RemovalStoppedError;
    expect(stopped.replaced).toBe(replaced);
    expect(stopped.cause).toBe(fault);
  });

  test("a file where the displaced versions' folder belongs is not named as one", () => {
    const r = ready();
    mkdirSync(r.archive, { recursive: true });
    writeFileSync(join(r.archive, "Brain"), "taken\n");
    const replaced = `${r.archive}.replaced`;
    writeFileSync(replaced, "not a folder\n");
    let error: unknown;
    try {
      removeLegacyTree(r.a.vault, r.a.store(), { agent: "t", force: true, now: new Date(AT) });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(RemovalStoppedError);
    expect((error as Error).message).not.toContain(`kept in ${replaced}`);
  });

  test("a resumed removal names the versions it already replaced before a check stops it", () => {
    const r = heldBack();
    const replaced = `${r.archive}.replaced`;
    mkdirSync(join(replaced, "Brain"), { recursive: true });
    writeFileSync(join(replaced, "Brain", "earlier.md"), "earlier\n");
    const original = readFileSync(at(r.archive, PAGE), "utf8");
    r.a.write(PAGE, original.slice(0, 10));
    let error: unknown;
    try {
      removeLegacyTree(r.a.vault, r.a.store(), {
        agent: "t",
        force: true,
        now: new Date(AT),
      });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(RemovalStoppedError);
    const stopped = error as RemovalStoppedError;
    expect(stopped.replaced).toBe(replaced);
    expect(stopped.summary).toMatch(/shorter in the vault/);
  });

  describe("a resumed removal a check refuses names the versions an earlier run replaced", () => {
    const OLD = "replaced by the stopped run\n";
    const replacedOf = (r: Ready): string => `${r.archive}.replaced`;
    const displace = (r: Ready, ...rels: string[]): void => {
      for (const rel of rels) {
        const path = at(replacedOf(r), rel);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, OLD);
      }
    };
    /** A settings shard of a peer with a line that does not parse. */
    const unreadLine = (r: Ready): void => {
      const peer = openStore({ root: r.a.storeRoot, device: "dev-p" });
      for (const value of ["en", "fr"]) {
        appendRecord(peer, {
          partition: "shared",
          stream: "settings",
          kind: "setting-set",
          agent: "t",
          body: { authority: "human", key: "view.language", value },
        });
      }
      const dir = join(r.a.storeRoot, "shared", "settings", "dev-p");
      const shard = join(dir, readdirSync(dir)[0]!);
      writeFileSync(shard, readFileSync(shard, "utf8").replace('"kind":', '"kind";'));
    };
    /** A Brain log another device's sync is still writing: it may say that device switched. */
    const tornLog = (r: Ready): void => r.a.write("Brain/log/2026-11-08.dev-z.jsonl", '{"torn');
    const refusal = (r: Ready, beforeGate: () => void = () => {}): unknown => {
      try {
        removeLegacyTree(r.a.vault, r.a.store(), { agent: "t", now: new Date(AT), beforeGate });
      } catch (error) {
        return error;
      }
      throw new Error("not refused");
    };
    const automatic = (r: Ready): AutoRemovalState | null => {
      const setting = process.env[AUTO_STORE_MIGRATION_ENV];
      process.env[AUTO_STORE_MIGRATION_ENV] = "true";
      try {
        return runAutoLegacyRemoval(r.a.vault, { now: new Date(AT) });
      } finally {
        if (setting === undefined) delete process.env[AUTO_STORE_MIGRATION_ENV];
        else process.env[AUTO_STORE_MIGRATION_ENV] = setting;
      }
    };

    for (const [what, hold, reason] of [
      ["a shard read in part", unreadLine, /cannot be read in full/],
      ["records in flight", tornLog, /cannot tell which devices switched/],
    ] as const) {
      test(`${what}, before the gate: nothing is tidied`, () => {
        const r = heldBack();
        displace(r, PAGE, INDEX);
        hold(r);
        const error = refusal(r, () => {
          throw new Error("the gate was reached");
        });
        expect(error).toBeInstanceOf(RemovalStoppedError);
        expect(error).toMatchObject({ replaced: replacedOf(r) });
        expect((error as RemovalStoppedError).summary).toMatch(reason);
        expect(readFileSync(at(replacedOf(r), INDEX), "utf8")).toBe(OLD);
      });

      test(`${what}, found once the gate is held`, () => {
        const r = heldBack();
        displace(r, PAGE);
        const error = refusal(r, () => hold(r));
        expect(error).toBeInstanceOf(RemovalStoppedError);
        expect(error).toMatchObject({ replaced: replacedOf(r) });
      });

      test(`${what}, in the state of an automatic removal`, () => {
        const r = heldBack();
        displace(r, PAGE);
        hold(r);
        const state = automatic(r);
        expect(state).toMatchObject({ replaced: replacedOf(r) });
        expect(state!.reason).toMatch(reason);
        // The session line names the folder, whether the removal waits or was refused.
        const message = autoRemovalNoticeFor(state!, migrationSite(), new Date(AT), true)!.message;
        expect(message.split(replacedOf(r))).toHaveLength(2);
      });
    }

    test("the gate of an interrupted rollback", () => {
      const r = heldBack();
      displace(r, PAGE, INDEX);
      const gate = { vault: r.a.vault, run_id: "rollback-interrupted", since: "", pid: 0 };
      const error = refusal(r, () => writeFileSync(migrationGatePath(), JSON.stringify(gate)));
      expect(error).toBeInstanceOf(RemovalStoppedError);
      expect(error).toMatchObject({ replaced: replacedOf(r) });
      expect((error as RemovalStoppedError).summary).toMatch(/interrupted run rollback-interr/);
      expect((error as RemovalStoppedError).cause).toBeInstanceOf(MigrationGateBusyError);
      expect(readFileSync(at(replacedOf(r), INDEX), "utf8")).toBe(OLD);
    });

    test("a page cut short, found once the gate is held: nothing is tidied", () => {
      const r = heldBack();
      displace(r, PAGE, INDEX);
      r.a.write(PAGE, readFileSync(at(r.archive, PAGE), "utf8").slice(0, 10));
      const error = refusal(r);
      expect(error).toMatchObject({ replaced: replacedOf(r) });
      expect((error as RemovalStoppedError).summary).toMatch(/shorter in the vault/);
      expect(readFileSync(at(replacedOf(r), INDEX), "utf8")).toBe(OLD);
    });

    test.skipIf(CHMOD_CANNOT_DENY)("a folder that cannot be listed is named all the same", () => {
      const r = heldBack();
      displace(r, PAGE);
      unreadLine(r);
      chmodSync(replacedOf(r), 0o000);
      try {
        expect(refusal(r)).toMatchObject({ replaced: replacedOf(r) });
      } finally {
        chmodSync(replacedOf(r), 0o700);
      }
    });

    test("a folder that holds only an index, or another vault's, is not named", () => {
      const r = heldBack();
      displace(r, INDEX);
      unreadLine(r);
      expect(refusal(r)).not.toBeInstanceOf(RemovalStoppedError);
      displace(r, PAGE);
      const journalPath = join(migrationDir(r.a.store()), "removal.json");
      const entry = JSON.parse(readFileSync(journalPath, "utf8")) as Record<string, unknown>;
      writeFileSync(journalPath, JSON.stringify({ ...entry, vault: fleet!.parent }));
      expect(refusal(r)).not.toBeInstanceOf(RemovalStoppedError);
    });
  });

  test("a stopped removal summary keeps notes added after construction", () => {
    const stopped = new RemovalStoppedError("the move stopped", "/state/archive.replaced");
    stopped.message += "; the gate stays closed";
    expect(stopped.message).toContain("kept in /state/archive.replaced");
    expect(stopped.summary).toBe("the move stopped; the gate stays closed");
  });

  test("a page an earlier release put back by half refuses, and changes nothing", () => {
    const r = heldBack();
    const records = r.a.records().length;
    r.a.write(PAGE, r.before.get(PAGE)!);
    cutInHalf(at(r.a.vault, PAGE));
    expect(() => remove(r)).toThrow(/shorter in the vault/);
    expect(lost(r)).toEqual([]);
    expect(r.a.records().length).toBe(records);
  });
});

describe("a removal run again without its archive", () => {
  /** Everything was moved, then the run stopped; its journal holds `fields` too. */
  const moved = (fields?: Record<string, unknown>): Ready => {
    const r = heldBack();
    // What held the tree back is not the point here.
    rmSync(at(r.archive, LATE), { force: true });
    if (fields !== undefined) journal(r, fields);
    return r;
  };

  for (const [what, fields] of [
    ["every root", { roots: ROOTS }],
    ["this machine's leftovers", { tree_already_left: true, roots: [".open-second-brain"] }],
  ] as const) {
    test(`a journal that names ${what}: it refuses, and finishes once they are back`, () => {
      const r = moved(fields);
      renameSync(r.archive, `${r.archive}.elsewhere`);
      expect(() => remove(r)).toThrow(`moved ${fields.roots.join(", ")} into ${r.archive}`);
      faults?.restore();
      expect(recorded(r)).toBe(false);
      renameSync(`${r.archive}.elsewhere`, r.archive);
      expect(remove(r).result?.removed).toBe(true);
    });
  }

  test("an empty root tidied away since is not a lost one", () => {
    const r = ready();
    const root = join(r.a.vault, ".open-second-brain");
    rmSync(root, { recursive: true });
    mkdirSync(join(root, "metrics"), { recursive: true });
    expect(remove(r, 1).stopped).toBe(true);
    for (const top of [r.a.vault, r.archive]) {
      rmSync(join(top, ".open-second-brain"), { recursive: true, force: true });
    }
    expect(remove(r).result?.removed).toBe(true);
  });

  test("a root that was empty and took a file before its move is a lost one", () => {
    const r = ready();
    const root = join(r.a.vault, ".open-second-brain");
    rmSync(root, { recursive: true });
    mkdirSync(root);
    const real = fs.renameSync;
    const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      real(from, to);
      if (basename(String(to)) === "removal.json") writeFileSync(join(root, "late.json"), "{}\n");
      if (String(from) === root) throw new Error(STOPPED);
    });
    try {
      expect(() =>
        removeLegacyTree(r.a.vault, r.a.store(), { agent: "t", force: true, now: new Date(AT) }),
      ).toThrow(STOPPED);
    } finally {
      spy.mockRestore();
    }
    expect(existsSync(join(r.archive, ".open-second-brain", "late.json"))).toBe(true);
    rmSync(join(r.archive, ".open-second-brain"), { recursive: true });
    expect(() => remove(r)).toThrow(`moved .open-second-brain into ${r.archive}`);
  });

  test("an empty root that is gone before its move is not a lost one", () => {
    const r = ready();
    const root = join(r.a.vault, ".open-second-brain");
    rmSync(root, { recursive: true });
    mkdirSync(root);
    const real = fs.renameSync;
    const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      real(from, to);
      if (basename(String(to)) === "removal.json") rmSync(root, { recursive: true });
    });
    try {
      expect(() =>
        removeLegacyTree(r.a.vault, r.a.store(), { agent: "t", force: true, now: new Date(AT) }),
      ).toThrow("ENOENT");
    } finally {
      spy.mockRestore();
    }
    expect(existsSync(root)).toBe(false);
    expect(remove(r).result?.removed).toBe(true);
  });

  test.skipIf(IS_WINDOWS)("a relative link that dangles in the archive is not a lost root", () => {
    const r = ready();
    renameSync(join(r.a.vault, "Brain"), join(r.a.vault, "real"));
    mkdirSync(r.archive, { recursive: true });
    symlinkSync("real", join(r.archive, "Brain"));
    journal(r);
    expect(remove(r).result?.removed).toBe(true);
  });

  for (const left of ["gone", "an empty folder"] as const) {
    test(`${left}: it refuses, records nothing, and finishes once it is back`, () => {
      const r = moved();
      const aside = `${r.archive}.elsewhere`;
      renameSync(r.archive, aside);
      if (left === "an empty folder") mkdirSync(r.archive);
      expect(() => remove(r)).toThrow(/no longer there; nothing was moved/);
      faults?.restore();
      expect(recorded(r)).toBe(false);
      expect(readRemovalInProgress(r.a.store())).not.toBeNull();
      if (left === "an empty folder") rmSync(r.archive, { recursive: true });
      renameSync(aside, r.archive);
      expect(remove(r).result?.removed).toBe(true);
    });
  }

  test("a tree still in the vault does not need it", () => {
    const r = ready();
    journal(r);
    expectRemoved(r, remove(r).result);
  });

  test("files named like a half copy of another removal stay", () => {
    const r = moved();
    const own = [".open-second-brain-put-back.tmp", ".open-second-brain-put-back.x.tmp"];
    for (const rel of own) r.a.write(rel, "the owner's\n");
    expect(remove(r).result?.removed).toBe(true);
    for (const rel of own) expect(readFileSync(at(r.a.vault, rel), "utf8")).toBe("the owner's\n");
  });
});
