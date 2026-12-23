/**
 * No copy of the migration, the state move or their rollbacks holds a whole
 * file in memory: a search index of several gigabytes could not be moved
 * then. The files here are small; what is checked is that nothing asks for
 * one in a single read, and that no single write carries it.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { atomicCopyFileSync, isFileDrift } from "../../../src/core/fs-atomic.ts";
import { sha256HexOfFile } from "../../../src/core/integrity/index.ts";
import { buildManifest } from "../../../src/core/snapshots/snapshot-transient.ts";
import { filesCutShort, sameEntry } from "../../../src/core/store-migration/backup.ts";
import { migrationCatalogue } from "../../../src/core/store-migration/catalogue.ts";
import { migrationDir } from "../../../src/core/store-migration/journal.ts";
import { placeVaultFiles } from "../../../src/core/store-migration/local-state.ts";
import {
  applyStateMigration,
  applyStateRollback,
  planStateMigration,
  planStateRollback,
} from "../../../src/core/store-migration/state-migrate.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { makeFleet } from "./fixtures/fleet.ts";
import { runMigration } from "./fixtures/migrate.ts";
import { rollback } from "./fixtures/outcome.ts";
import { OWNER_COPIES, SEARCH_READS } from "../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const LARGE = "large.bin";
const SIZE = 3 * 1024 * 1024 + 17;

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(join(tmpdir(), "o2b-large-copies-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function writeLarge(path: string): string {
  fs.mkdirSync(dirname(path), { recursive: true });
  const bytes = Buffer.alloc(SIZE);
  for (let i = 0; i < SIZE; i += 1) bytes[i] = (i * 31 + (i >> 12)) & 0xff;
  fs.writeFileSync(path, bytes);
  return sha256HexOfFile(path);
}

/** Every whole read of a large file, and every write as long as one, while `run` runs. */
function wholeFileSteps(run: () => void): string[] {
  const found: string[] = [];
  const { readFileSync, writeSync } = fs;
  const read = spyOn(fs, "readFileSync").mockImplementation(((path: unknown, ...rest: never[]) => {
    // Throws for a file that is not there, which is no read of one.
    const bytes = (readFileSync as (...a: unknown[]) => unknown)(path, ...rest);
    if (basename(String(path)) === LARGE) found.push(`read ${String(path)}`);
    return bytes;
  }) as never);
  const write = spyOn(fs, "writeSync").mockImplementation(((
    fd: number,
    data: Uint8Array,
    ...rest: never[]
  ) => {
    if (data.length >= SIZE) found.push(`write of ${data.length} bytes`);
    return (writeSync as (...a: unknown[]) => number)(fd, data, ...rest);
  }) as never);
  try {
    run();
  } finally {
    read.mockRestore();
    write.mockRestore();
  }
  return found;
}

describe("large files are copied in steps", () => {
  test("a state move and its rollback", () => {
    const vault = join(dir, "vault");
    const destination = join(dir, "moved");
    const files = [`Brain/log/${LARGE}`, `.open-second-brain/secrets/${LARGE}`];
    const digests = files.map((rel) => writeLarge(join(vault, ...rel.split("/"))));
    const at = (root: string) => files.map((rel) => sha256HexOfFile(join(root, ...rel.split("/"))));
    const steps = wholeFileSteps(() => {
      const plan = planStateMigration({
        writerLockHeldAt: SEARCH_READS.isWriterLockHeld,
        dirs: migrationSite().dirs,
        vault,
        destination,
        env: {},
        config: {},
        now: new Date(),
      });
      expect(plan.refusals).toEqual([]);
      applyStateMigration(plan, OWNER_COPIES, migrationSite());
      expect(at(destination)).toEqual(digests);
      for (const rel of files) fs.rmSync(join(vault, ...rel.split("/")), { force: true });
      applyStateRollback(planStateRollback({ destination }), OWNER_COPIES, migrationSite());
    });
    expect(at(vault)).toEqual(digests);
    expect(steps).toEqual([]);
  });

  test("the store migration's backup, its local copies and the restore", () => {
    const fleet = makeFleet(["dev-a"]);
    try {
      const a = fleet.machine("dev-a");
      a.use();
      const secret = join(a.vault, ".open-second-brain", "secrets", LARGE);
      const digest = writeLarge(secret);
      const steps = wholeFileSteps(() => {
        expect(runMigration(a.vault, { settleMs: 0 }).ok).toBe(true);
        a.use();
        const local = join(
          migrationDir(a.store()),
          "local",
          ".open-second-brain",
          "secrets",
          LARGE,
        );
        expect(sha256HexOfFile(local)).toBe(digest);
        fs.rmSync(secret);
        rollback(a.vault);
      });
      expect(sha256HexOfFile(secret)).toBe(digest);
      expect(steps).toEqual([]);
    } finally {
      fleet.cleanup();
    }
  });

  test("an accepted skill placed in the vault", () => {
    const vault = join(dir, "vault");
    const digest = writeLarge(join(vault, "Brain", "skills", "one", LARGE));
    const steps = wholeFileSteps(() => {
      expect(placeVaultFiles(vault, migrationCatalogue(vault)).placed).toHaveLength(1);
    });
    expect(sha256HexOfFile(join(vault, "skills", "one", LARGE))).toBe(digest);
    expect(steps).toEqual([]);
  });
});

describe("large files are compared in steps", () => {
  const CHUNK = 1024 * 1024;
  /** Write the large file, changed by `change`, under `folder`. */
  const variant = (folder: string, change: (bytes: Buffer) => Buffer): string => {
    const path = join(dir, folder, LARGE);
    writeLarge(path);
    fs.writeFileSync(path, change(fs.readFileSync(path)));
    return path;
  };
  const withByte = (at: number, value: number) => (bytes: Buffer) => {
    bytes[at] = value;
    return bytes;
  };
  const zeroFrom = (at: number) => (bytes: Buffer) => bytes.fill(0, at);
  const cases: ReadonlyArray<readonly [string, (b: Buffer) => Buffer, boolean, boolean]> = [
    ["the same bytes", (b) => b, true, false],
    ["one other byte in the last step", withByte(SIZE - 2, 0xaa), false, false],
    ["cut at a step", (b) => b.subarray(0, CHUNK), false, true],
    ["cut inside a step", (b) => b.subarray(0, CHUNK + 5), false, true],
    ["empty", (b) => b.subarray(0, 0), false, true],
    ["a tail of zeros from an earlier step", zeroFrom(CHUNK + 5), false, true],
    ["zeros, then an edit", (b) => withByte(SIZE - 1, 1)(zeroFrom(CHUNK)(b)), false, false],
    ["shorter with an edit", (b) => withByte(7, 0xaa)(b).subarray(0, CHUNK * 2), false, false],
  ];
  for (const [name, change, same, cut] of cases) {
    test(name, () => {
      const whole = variant("whole", (bytes) => bytes);
      const found = variant("found", change);
      let answers: unknown;
      const steps = wholeFileSteps(() => {
        answers = [sameEntry(found, whole), filesCutShort(dirname(found), dirname(whole))];
      });
      expect(answers).toEqual([same, cut ? [LARGE] : []]);
      expect(steps).toEqual([]);
    });
  }

  test("the manifest of a snapshot", () => {
    const sha256 = writeLarge(join(dir, "Brain", LARGE));
    const steps = wholeFileSteps(() => {
      expect(buildManifest(join(dir, "Brain")).files[LARGE]).toEqual({ sha256, size: SIZE });
    });
    expect(steps).toEqual([]);
  });
});

describe("atomicCopyFileSync", () => {
  test("a copy that fails leaves the target as it was and no temp file", () => {
    const target = join(dir, "target");
    fs.writeFileSync(target, "before");
    expect(() => atomicCopyFileSync(join(dir, "missing"), target)).toThrow("ENOENT");
    expect(fs.readFileSync(target, "utf8")).toBe("before");
    expect(fs.readdirSync(dir)).toEqual(["target"]);
  });

  test("a file expected to be absent is never replaced", () => {
    const [source, target] = [join(dir, "source"), join(dir, "target")];
    fs.writeFileSync(source, "copy");
    fs.writeFileSync(target, "before");
    let error: unknown;
    try {
      atomicCopyFileSync(source, target, { expectBefore: null });
    } catch (caught) {
      error = caught;
    }
    expect(isFileDrift(error)).toBe(true);
    expect(fs.readFileSync(target, "utf8")).toBe("before");
  });

  test("a file made right before the copy gets its name is not replaced", () => {
    const [source, target] = [join(dir, "source"), join(dir, "target")];
    fs.writeFileSync(source, "copy");
    const publish = (["linkSync", "renameSync"] as const).map((name) => {
      const real = fs[name] as (from: fs.PathLike, to: fs.PathLike) => void;
      return spyOn(fs, name).mockImplementation(((from: string, to: string) => {
        if (to === target) fs.writeFileSync(target, "made meanwhile");
        real(from, to);
      }) as never);
    });
    let error: unknown;
    try {
      atomicCopyFileSync(source, target, { expectBefore: null });
    } catch (caught) {
      error = caught;
    } finally {
      for (const spy of publish) spy.mockRestore();
    }
    expect(isFileDrift(error)).toBe(true);
    expect(fs.readFileSync(target, "utf8")).toBe("made meanwhile");
    expect(fs.readdirSync(dir).toSorted()).toEqual(["source", "target"]);
  });

  test("on Windows the temp name is removed once another process lets go of it", () => {
    const [source, target] = [join(dir, "source"), join(dir, "target")];
    fs.writeFileSync(source, "copy");
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    const real = fs.unlinkSync;
    let held = 2;
    const unlink = spyOn(fs, "unlinkSync").mockImplementation((path) => {
      if (String(path).endsWith(".tmp") && (held -= 1) >= 0) {
        throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
      }
      real(path);
    });
    Object.defineProperty(process, "platform", { ...platform, value: "win32" });
    let written: string;
    try {
      written = atomicCopyFileSync(source, target, { expectBefore: null });
    } finally {
      Object.defineProperty(process, "platform", platform);
      unlink.mockRestore();
    }
    expect(held).toBeLessThan(0);
    expect(written).toBe(sha256HexOfFile(target));
    expect(fs.readdirSync(dir).toSorted()).toEqual(["source", "target"]);
  });

  test("without hard links a copy still lands, and only where nothing is", () => {
    const [source, target] = [join(dir, "source"), join(dir, "target")];
    fs.writeFileSync(source, "copy");
    const link = spyOn(fs, "linkSync").mockImplementation((() => {
      throw Object.assign(new Error("ENOTSUP: operation not supported"), { code: "ENOTSUP" });
    }) as never);
    try {
      atomicCopyFileSync(source, target, { expectBefore: null });
      expect(fs.readFileSync(target, "utf8")).toBe("copy");
      expect(() => atomicCopyFileSync(source, target, { expectBefore: null })).toThrow(/changed/);
    } finally {
      link.mockRestore();
    }
    expect(fs.readdirSync(dir).toSorted()).toEqual(["source", "target"]);
  });

  test.skipIf(IS_WINDOWS)("the temp file has the final mode before its first byte", () => {
    const [source, target] = [join(dir, "source"), join(dir, "target")];
    fs.writeFileSync(source, "secret bytes", { mode: 0o644 });
    const modes: number[] = [];
    const { writeSync } = fs;
    const write = spyOn(fs, "writeSync").mockImplementation(((fd: number, ...rest: never[]) => {
      modes.push(fs.fstatSync(fd).mode & 0o777);
      return (writeSync as (...a: unknown[]) => number)(fd, ...rest);
    }) as never);
    try {
      atomicCopyFileSync(source, target, { mode: 0o600 });
    } finally {
      write.mockRestore();
    }
    expect(modes).toEqual([0o600]);
    expect(fs.statSync(target).mode & 0o777).toBe(0o600);
  });
});
