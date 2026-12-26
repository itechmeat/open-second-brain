/**
 * What the store writes for another user: `sudo o2b brain freeze` from the
 * owner's home stamps a record, so it replaces the owner's clock and may
 * make the first folders of the log. All of it belongs to the owner of the
 * store afterwards, or the owner's own writes stay refused once the freeze
 * is lifted. Nothing that existed is given to anybody.
 *
 * The test cannot change its own user, so it reports the administrator as
 * the runner, files this run makes as the administrator's, and another owner
 * of the two folders that decide, and records what is asked of the system by
 * the place of the open file.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { basename, dirname, join, relative } from "node:path";

import {
  giveMovedFile,
  giveNewFile,
  makeFoldersForOwner,
  openForOwner,
  pathIdentity,
} from "../../../src/core/fs/index.ts";
import { createFileOnce, STORE_LINE_CAP_BYTES } from "../../../src/core/store-engine/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { observeClock, raiseLostClock } from "../../../src/core/store/clock-store.ts";
import { relocateStore } from "../../../src/core/store/store-relocation.ts";
import { recordHeldPartitions } from "../../../src/core/store/held-ledger.ts";
import { openStore, type StoreHandle } from "../../../src/core/store/store-open.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";
import {
  machineOnOldDefault,
  staleHandle,
  type OldDefaultMachine,
} from "./fixtures/old-default-store.ts";
import { makeStoreEnv, type StoreEnv } from "./fixtures/store-env.ts";

const OWNER = 4321;
const CREATE = fs.constants.O_WRONLY | fs.constants.O_CREAT;
/** The inodes of what was given away in this test. */
const givenFiles = new Set<number>();

let env: StoreEnv | undefined;
let machine: OldDefaultMachine | undefined;
const undo: Array<() => void> = [];

afterEach(() => {
  for (const step of undo.splice(0).toReversed()) step();
  givenFiles.clear();
  env?.cleanup();
  env = undefined;
  machine?.fleet.cleanup();
  machine = undefined;
});

/**
 * Act as user `runner` in the folders `owned` by `owner`; the places given
 * away, below `top`. A folder this run opens is `older` milliseconds older
 * than it is; without end, its time of birth is not known. With `below`, what
 * lies in those folders has the same owner.
 */
function runAs(
  runner: number,
  top: string,
  owned: ReadonlyArray<string>,
  { owner = OWNER, older = 0, below = false } = {},
): string[] {
  const given: string[] = [];
  const { statSync, fstatSync } = fs;
  const { geteuid } = process;
  process.geteuid = () => runner;
  undo.push(() => {
    process.geteuid = geteuid;
  });
  const asked = (fd: number) => relative(top, fs.readlinkSync(`/proc/self/fd/${fd}`));
  const as = (uid: number, stat: unknown) =>
    Object.assign(stat as object, {
      uid: typeof (stat as fs.BigIntStats).uid === "bigint" ? BigInt(uid) : uid,
      gid: typeof (stat as fs.BigIntStats).gid === "bigint" ? BigInt(uid) : uid,
    });
  const spies = [
    spyOn(fs, "fstatSync").mockImplementation(((fd: number, options) =>
      Object.assign(as(runner, fstatSync(fd, options as never)), {
        birthtimeMs: Math.max(0, fstatSync(fd).birthtimeMs - older),
      })) as typeof fs.fstatSync),
    spyOn(fs, "statSync").mockImplementation(((path: string, options) => {
      const found = statSync(path, options as never);
      const isOwned = (one: string) => path === one || (below && path.startsWith(join(one, "/")));
      return found !== undefined && owned.some(isOwned) ? as(owner, found) : found;
    }) as typeof fs.statSync),
    spyOn(fs, "fchownSync").mockImplementation((fd, uid, gid) => {
      expect([uid, gid]).toEqual([OWNER, OWNER]);
      givenFiles.add(fstatSync(fd).ino);
      given.push(asked(fd));
    }),
    ...(["lchownSync", "chownSync"] as const).map((name) =>
      spyOn(fs, name).mockImplementation((path) => {
        throw new Error(`given by its path: ${String(path)}`);
      }),
    ),
  ];
  undo.push(() => {
    for (const spy of spies) spy.mockRestore();
  });
  return given;
}

function openedStore(): StoreHandle {
  env = makeStoreEnv("o2b-administrator-writes-", { dualWrite: false });
  return openStore({ root: env.storeRoot, device: "dev-a" });
}

const record = {
  partition: "shared",
  stream: "log",
  kind: "log-event",
  agent: "tester",
  body: { text: "x" },
} as const;

/** The names a temporary file carries besides its target's. */
const plain = (path: string) =>
  path.replace(/(^|\/)\.([^/]+?)\.\d+\.\d+\.[0-9a-f]+\.tmp$/u, "$1$2");

const LINUX = process.platform === "linux";

test.skipIf(!LINUX)(
  "the first record of a stream leaves its folders, file and clock to the owner",
  () => {
    const store = openedStore();
    const given = runAs(0, env!.parent, [store.root, store.deviceStateDir]);
    const { path } = appendRecord(store, record);
    const at = (absolute: string) => relative(env!.parent, absolute);
    const lock = join(store.deviceStateDir, "locks", "shared", "log", store.device);
    const wanted = [
      at(join(store.deviceStateDir, "clock", `${store.device}.json`)),
      at(dirname(lock)),
      at(lock),
      at(dirname(dirname(path))),
      at(dirname(path)),
      at(path),
    ];
    for (const place of wanted) expect(given.map(plain)).toContain(place);
  },
);

test.skipIf(!LINUX)(
  "nothing a record too long for its line makes stays the administrator's",
  () => {
    const store = openedStore();
    // The folder of this store's state is not there yet: the write makes it too.
    const stores = dirname(store.deviceStateDir);
    const places = () =>
      [store.root, stores].flatMap((top) =>
        fs
          .readdirSync(top, { recursive: true, encoding: "utf8" })
          .map((name) => relative(env!.parent, join(top, name))),
      );
    const before = new Set(places());
    const given = runAs(0, env!.parent, [store.root, stores, store.deviceStateDir]);
    appendRecord(store, { ...record, body: { text: "x".repeat(STORE_LINE_CAP_BYTES) } });
    const made = places().filter((place) => !before.has(place));
    expect(made.some((place) => place.includes("blobs"))).toBe(true);
    // A blob is written under another name and linked to its own.
    const kept = made.filter((place) => {
      const name = basename(place);
      return !given.some((one) => plain(one) === place || basename(one).startsWith(`${name}.`));
    });
    expect(kept).toEqual([]);
  },
);

test.skipIf(!LINUX)("a record in a file that existed gives the clock alone", () => {
  const store = openedStore();
  appendRecord(store, record);
  const given = runAs(0, env!.parent, [store.root, store.deviceStateDir]);
  appendRecord(store, record);
  const clock = join(store.deviceStateDir, "clock", `${store.device}.json`);
  expect(given.map(plain)).toEqual([relative(env!.parent, clock)]);
});

test.skipIf(!LINUX)("the clock belongs to the owner after a raise as after a write", () => {
  const store = openedStore();
  const given = runAs(0, env!.parent, [store.root, store.deviceStateDir]);
  observeClock(store.deviceStateDir, store.device, { physical: Date.now() + 5_000, counter: 1 });
  expect(given.map(plain)).toContain(
    relative(env!.parent, join(store.deviceStateDir, "clock", `${store.device}.json`)),
  );
});

test.skipIf(!LINUX)("a write by anyone but the administrator gives nothing", () => {
  const store = openedStore();
  const given = runAs(1234, env!.parent, [store.root, store.deviceStateDir]);
  appendRecord(store, record);
  expect(given).toEqual([]);
});

test.skipIf(!LINUX)("the administrator's own store stays the administrator's", () => {
  const store = openedStore();
  const given = runAs(0, env!.parent, [store.root, store.deviceStateDir], { owner: 0 });
  appendRecord(store, record);
  expect(given).toEqual([]);
});

test.skipIf(!LINUX)("a folder that existed, or was swapped in, is not given", () => {
  env = makeStoreEnv("o2b-administrator-writes-", { dualWrite: false });
  const base = join(env.parent, "base");
  const victim = join(env.parent, "victim");
  fs.mkdirSync(join(base, "kept"), { recursive: true });
  fs.mkdirSync(victim);
  const given = runAs(0, env.parent, [base]);
  makeFoldersForOwner(base, join(base, "kept"), 0o700);
  expect(given).toEqual([]);

  const { mkdirSync } = fs;
  let instead: (path: string) => void = () => undefined;
  const spy = spyOn(fs, "mkdirSync").mockImplementation(((
    path: string,
    options: fs.MakeDirectoryOptions,
  ) => {
    const made = mkdirSync(path, options);
    instead(path);
    return made;
  }) as typeof fs.mkdirSync);
  undo.push(() => spy.mockRestore());

  // A link to a folder of the administrator.
  instead = (path) => {
    fs.rmdirSync(path);
    fs.symlinkSync(victim, path);
  };
  makeFoldersForOwner(base, join(base, "linked"), 0o700);
  expect(given).toEqual([]);

  // A folder of the administrator that holds something.
  instead = (path) => fs.writeFileSync(join(path, "marker"), "x");
  makeFoldersForOwner(base, join(base, "filled"), 0o700);
  expect(given).toEqual([]);

  instead = () => undefined;
  makeFoldersForOwner(base, join(base, "new", "below"), 0o700);
  expect(given).toEqual(["base/new", "base/new/below"]);
});

test.skipIf(!LINUX)("nothing made behind a link that leads out of the folder is given", () => {
  const store = openedStore();
  const away = join(env!.parent, "away");
  fs.mkdirSync(store.deviceStateDir, { recursive: true });
  for (const name of ["clock", "locks"]) {
    fs.mkdirSync(join(away, name), { recursive: true });
    fs.rmSync(join(store.deviceStateDir, name), { recursive: true, force: true });
    fs.symlinkSync(join(away, name), join(store.deviceStateDir, name));
  }
  const given = runAs(0, env!.parent, [store.root, store.deviceStateDir]);
  observeClock(store.deviceStateDir, store.device, { physical: Date.now() + 5_000, counter: 1 });
  appendRecord(store, record);
  // The write itself stands, with files that stay the administrator's.
  expect(fs.readdirSync(join(away, "clock"))).toEqual([`${store.device}.json`]);
  expect(fs.readdirSync(join(away, "locks"))).toEqual(["shared"]);
  expect(given.filter((place) => place.startsWith("away"))).toEqual([]);
  expect(given.length).toBeGreaterThan(0);
});

test.skipIf(!LINUX)("a record behind a linked partition folder stays the administrator's", () => {
  const store = openedStore();
  const away = join(env!.parent, "away");
  fs.mkdirSync(store.deviceStateDir, { recursive: true });
  fs.renameSync(join(store.root, "shared"), away);
  fs.symlinkSync(away, join(store.root, "shared"));
  const given = runAs(0, env!.parent, [store.root, store.deviceStateDir]);
  appendRecord(store, { ...record, body: { text: "x".repeat(STORE_LINE_CAP_BYTES) } });
  for (const made of ["blobs", "log"]) expect(fs.readdirSync(away)).toContain(made);
  expect(given.filter((place) => place.startsWith("away"))).toEqual([]);
});

test.skipIf(!LINUX)("a folder swapped for a link to the administrator's gets nothing", () => {
  env = makeStoreEnv("o2b-administrator-writes-", { dualWrite: false });
  const [base, away] = [join(env.parent, "base"), join(env.parent, "away")];
  for (const folder of [base, away]) fs.mkdirSync(folder);
  const given = runAs(0, env.parent, [base]);
  const { realpathSync } = fs;
  const spy = spyOn(fs, "realpathSync").mockImplementation(((path: string) => {
    if (path === base && !fs.lstatSync(base).isSymbolicLink()) {
      fs.renameSync(base, join(env!.parent, "before"));
      fs.symlinkSync(away, base);
    }
    return realpathSync(path);
  }) as typeof fs.realpathSync);
  undo.push(() => spy.mockRestore());
  const fd = fs.openSync(join(away, "new"), "wx");
  try {
    giveNewFile(fd, join(base, "new"), base);
  } finally {
    fs.closeSync(fd);
  }
  expect(given).toEqual([]);
});

test.skipIf(!LINUX)("a file is given only when every ask for its place agrees", () => {
  env = makeStoreEnv("o2b-administrator-writes-", { dualWrite: false });
  const [base, away] = [join(env.parent, "base"), join(env.parent, "away")];
  for (const folder of [base, away]) fs.mkdirSync(folder);
  fs.symlinkSync(away, join(base, "link"));
  const path = join(base, "link", "new");
  const given = runAs(0, env.parent, [base]);
  const { realpathSync } = fs;
  // The owner swaps the folder for the link just after its path was resolved.
  let swapped = 0;
  const spy = spyOn(fs, "realpathSync").mockImplementation(((asked: string) => {
    if (asked !== dirname(path) || swapped === 0) return realpathSync(asked);
    swapped -= 1;
    return asked;
  }) as typeof fs.realpathSync);
  undo.push(() => spy.mockRestore());
  for (const times of [1, 2, 15]) {
    swapped = times;
    fs.closeSync(openForOwner(path, CREATE, 0o600, base));
    expect(swapped).toBe(0);
    fs.unlinkSync(path);
  }
  expect(given).toEqual([]);
  fs.closeSync(openForOwner(join(base, "own"), CREATE, 0o600, base));
  expect(given).toEqual(["base/own"]);
});

test.skipIf(!LINUX)("a folder older than the call is not given", () => {
  env = makeStoreEnv("o2b-administrator-writes-", { dualWrite: false });
  const given = runAs(0, env.parent, [env.parent], { older: 60_000 });
  // The owner sets the time of the folder above it back.
  fs.utimesSync(env.parent, 0, 0);
  makeFoldersForOwner(env.parent, join(env.parent, "older"), 0o700);
  expect(given).toEqual([]);
});

test.skipIf(!LINUX)(
  "a file system without a time of birth leaves a new folder to the owner",
  () => {
    env = makeStoreEnv("o2b-administrator-writes-", { dualWrite: false });
    const given = runAs(0, env.parent, [env.parent], { older: Number.POSITIVE_INFINITY });
    makeFoldersForOwner(env.parent, join(env.parent, "new"), 0o700);
    expect(given).toEqual(["new"]);
  },
);

test.skipIf(!LINUX)("a named pipe put at the name does not hold the call", () => {
  env = makeStoreEnv("o2b-administrator-writes-", { dualWrite: false });
  const pipe = join(env.parent, "pipe");
  expect(Bun.spawnSync(["mkfifo", pipe]).exitCode).toBe(0);
  const given = runAs(0, env.parent, [env.parent]);
  const { openSync } = fs;
  const asked: number[] = [];
  const spy = spyOn(fs, "openSync").mockImplementation(((path: string, flags: number) => {
    asked.push(flags);
    // Set here too, or an open without it would wait for a writer for ever.
    return openSync(path, flags | fs.constants.O_NONBLOCK);
  }) as typeof fs.openSync);
  undo.push(() => spy.mockRestore());
  giveMovedFile(pipe, pathIdentity(env.parent), env.parent);
  // Asked out here: the call swallows what is thrown inside the open.
  expect(asked.map((flags) => (flags & fs.constants.O_NONBLOCK) !== 0)).toEqual([true]);
  expect(given).toEqual([]);
});

test.skipIf(!LINUX)("the folders a file is made with are the owner's, not the file's alone", () => {
  env = makeStoreEnv("o2b-administrator-writes-", { dualWrite: false });
  const top = join(env.parent, "home");
  fs.mkdirSync(top);
  const given = runAs(0, env.parent, [top], { below: true });
  // The marker itself stays the administrator's: only its being there counts.
  recordHeldPartitions(join(top, "store"), ["shared"], {
    storesStateDir: join(top, "state", "open-second-brain", "stores"),
  });
  createFileOnce(join(top, "store", "shared", "identity.json"), Buffer.from("x"), {
    tempDir: join(top, "store"),
    processId: 1,
  });
  expect(given.map(plain)).toEqual([
    "home/state",
    "home/state/open-second-brain",
    "home/state/open-second-brain/stores",
    "home/state/open-second-brain/stores/held-partitions",
    "home/store",
    "home/store/shared",
    "home/store/shared/identity.json",
  ]);
});

test.skipIf(!LINUX)(
  "a restored clock belongs to the owner with its folder, and the kept copy to the one who made it",
  () => {
    const store = openedStore();
    const folder = join(store.deviceStateDir, "clock");
    const at = (name: string) => relative(env!.parent, join(folder, name));
    fs.mkdirSync(store.deviceStateDir, { recursive: true });
    fs.rmSync(folder, { recursive: true, force: true });
    const given = runAs(0, env!.parent, [store.root, store.deviceStateDir]);
    const floor = { physical: Date.now(), counter: 1 };
    raiseLostClock(store.deviceStateDir, store.device, floor);
    expect(given.map(plain)).toEqual([at(""), at(`${store.device}.json`)]);

    // The owner put a link at the name, to a file only the administrator reads.
    const secret = join(env!.parent, "secret");
    fs.writeFileSync(secret, "not a clock");
    fs.rmSync(join(folder, `${store.device}.json`));
    fs.symlinkSync(secret, join(folder, `${store.device}.json`));
    given.length = 0;
    const { kept } = raiseLostClock(store.deviceStateDir, store.device, floor);
    expect(kept).not.toBeNull();
    expect(given.map(plain)).toEqual([at(`${store.device}.json`)]);
    // The file can be shut off by its folder alone, and is open to all by its own mode.
    expect(fs.statSync(kept!).mode & 0o777).toBe(0o600);
  },
);

describe.skipIf(!LINUX)("a store the administrator moves into the owner's vault", () => {
  const pathsUnder = (dir: string): string[] =>
    fs.readdirSync(dir, { recursive: true }).map((name) => join(dir, String(name)));

  test.each([
    ["a new store folder", false],
    ["a store folder of the owner in a vault of someone else", true],
  ])("belongs to the owner: %s", (_title, stands) => {
    machine = machineOnOldDefault();
    const { a } = machine;
    staleHandle(a);
    if (stands) fs.mkdirSync(a.vaultStore);
    runAs(0, a.home, [stands ? a.vaultStore : dirname(a.vaultStore)], { below: true });
    expect(relocateStore({ place: migrationSite() }).kind).toBe("relocated");
    const made = [...(stands ? [] : [a.vaultStore]), ...pathsUnder(a.vaultStore)];
    expect(made.length).toBeGreaterThan(5);
    expect(made.filter((path) => !givenFiles.has(fs.lstatSync(path).ino))).toEqual([]);
  });

  /** Puts a link to what the administrator alone reads at the name of a file, or of its folder. */
  const swaps: Record<string, (shared: string, secret: string) => void> = {
    "a file": (shared, secret) => {
      fs.writeFileSync(secret, "for the administrator alone");
      fs.rmSync(join(shared, "store.json"));
      fs.symlinkSync(secret, join(shared, "store.json"));
    },
    "a partition": (shared, secret) => {
      fs.cpSync(shared, secret, { recursive: true });
      fs.writeFileSync(join(secret, "note"), "for the administrator alone");
      const identity = JSON.parse(fs.readFileSync(join(secret, "store.json"), "utf8"));
      const other = { ...identity, store_id: crypto.randomUUID() };
      fs.writeFileSync(join(secret, "store.json"), JSON.stringify(other));
      fs.renameSync(shared, `${shared}-before`);
      fs.symlinkSync(secret, shared);
    },
  };

  test.each(Object.keys(swaps))("takes nothing a link at the name of %s leads to", (what) => {
    machine = machineOnOldDefault();
    const { a } = machine;
    staleHandle(a);
    const shared = join(a.externalStore, "shared");
    fs.writeFileSync(join(shared, "note"), "of the owner");
    const { mkdirSync } = fs;
    let isSwapped = false;
    // Once the files are listed the owner puts the link there.
    const spy = spyOn(fs, "mkdirSync").mockImplementation(((path: string, options) => {
      if (path === a.vaultStore && !isSwapped) {
        isSwapped = true;
        swaps[what]!(shared, join(a.home, "secret"));
      }
      return mkdirSync(path, options as never);
    }) as typeof fs.mkdirSync);
    undo.push(() => spy.mockRestore());
    let found: unknown;
    try {
      found = relocateStore({ place: migrationSite() }).kind;
    } catch (err) {
      found = err;
    }
    expect([isSwapped, found]).not.toEqual([true, "relocated"]);
    expect(isSwapped).toBe(true);
    const texts = pathsUnder(a.vaultStore)
      .filter((path) => fs.lstatSync(path).isFile())
      .map((path) => fs.readFileSync(path, "utf8"));
    expect(texts.join()).not.toContain("administrator alone");
  });
});

test.skipIf(IS_WINDOWS)("a file nobody may give away is kept and the write stands", () => {
  env = makeStoreEnv("o2b-administrator-writes-", { dualWrite: false });
  runAs(0, env.parent, [env.parent]);
  const refused = spyOn(fs, "fchownSync").mockImplementation(() => {
    throw Object.assign(new Error("not permitted"), { code: "EPERM" });
  });
  undo.push(() => refused.mockRestore());
  const fd = fs.openSync(join(env.parent, "new"), "wx");
  try {
    expect(() => giveNewFile(fd, join(env!.parent, "new"), env!.parent)).not.toThrow();
    expect(refused).toHaveBeenCalledTimes(1);
  } finally {
    fs.closeSync(fd);
  }
});
