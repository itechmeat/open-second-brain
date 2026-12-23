/**
 * A freeze is the operator's stop signal: it survives the migration to the
 * store and the rollback, whoever set it and whether or not its marker can
 * be examined, it never makes either of them fail, and `unfreeze` lifts it
 * afterwards as before. A freeze that was lifted never comes back.
 */
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import {
  FREEZE_MARKER_UNREADABLE_REASON,
  frozenMarkerPath,
  readFreezeMarker,
  resetFreezeMarkerCache,
} from "../../../src/core/brain/freeze-marker.ts";
import { openPolicy } from "../../../src/core/brain/policy/index.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { writeVaultIdentity } from "../../../src/core/brain/vault-identity.ts";
import { readMigrationGate } from "../../../src/core/migration-gate.ts";
import { assertStoreContentWrite } from "../../../src/core/store/content-write-gates.ts";
import { VaultFrozenError } from "../../../src/core/store/freeze-gate.ts";
import {
  FREEZE_MARKER_REL,
  carryFreezeToDevice,
} from "../../../src/core/store-migration/freeze-carry.ts";
import {
  migrationDir,
  readMigrationState,
  ROLLBACK_STATE_FILE,
} from "../../../src/core/store-migration/journal.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../helpers/platform.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { makeFleet, type Fleet, type Machine } from "./fixtures/fleet.ts";
import { MIGRATION_STEP, runMigration, type MigrationHooks } from "./fixtures/migrate.ts";
import { rollback } from "./fixtures/outcome.ts";
import { STOPPED, stopFs } from "./fixtures/stopped-fs.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let fleet: Fleet | null = null;
afterEach(() => {
  fleet?.cleanup();
  fleet = null;
});

function machine(): Machine {
  fleet = makeFleet(["dev-a"]);
  const a = fleet.machine("dev-a");
  a.use();
  writeVaultIdentity(a.vault);
  return a;
}

/** The freeze operations as the two commands take them. */
const operations = (a: Machine) =>
  openPolicy({
    vault: a.vault,
    configPath: defaultConfigPath(),
    deviceProvider: () => "dev-a",
  }).freeze();
const freeze = async (a: Machine, reason: string): Promise<void> => {
  expect((await operations(a)).freezeVault({ agent: "tester", reason }).changed).toBe(true);
};
const lift = async (a: Machine) => (await operations(a)).unfreezeVault({ agent: "tester" });
const migrate = (a: Machine, options: { hooks?: MigrationHooks; resume?: boolean } = {}) =>
  runMigration(a.vault, { settleMs: 0, agent: "tester", ...options });

/** The marker in the vault, whichever layout this machine is on. */
const vaultMarker = (a: Machine): string => join(a.vault, ...FREEZE_MARKER_REL.split("/"));
/** A marker another machine set, as sync brings it. */
const OF_ANOTHER = `${JSON.stringify({
  schema: 1,
  frozen_at: "2026-11-09T10:00:00Z",
  by: "other",
  device_id: "dev-b",
  reason: "from another machine",
})}\n`;
const setByAnother = (a: Machine, text = OF_ANOTHER): void => {
  mkdirSync(dirname(vaultMarker(a)), { recursive: true });
  writeFileSync(vaultMarker(a), text);
};
const deviceMarker = (a: Machine): string =>
  join(migrationDir(a.store()), "local", ...FREEZE_MARKER_REL.split("/"));

/** Why this machine is frozen, or null; asked of the reader and of the write gate alike. */
function frozenFor(a: Machine): string | null {
  resetFreezeMarkerCache();
  const marker = readFreezeMarker(a.vault);
  if (marker === null) assertStoreContentWrite(a.vault);
  else expect(() => assertStoreContentWrite(a.vault)).toThrow(VaultFrozenError);
  return marker?.reason ?? null;
}

const noted = (a: Machine): string | null | undefined => {
  const read = readMigrationState(migrationDir(a.store()));
  if (read.kind !== "state") throw new Error("no migration state");
  return read.state.freeze;
};

test("a freeze lifted between two attempts stays lifted when the second is stopped too", () => {
  const base = mkdtempSync(join(tmpdir(), "o2b-freeze-twice-"));
  try {
    const vault = join(base, "vault");
    const dir = join(base, "migration");
    const inVault = join(vault, ...FREEZE_MARKER_REL.split("/"));
    const onDevice = join(dir, "local", ...FREEZE_MARKER_REL.split("/"));
    mkdirSync(dirname(inVault), { recursive: true });
    writeFileSync(inVault, OF_ANOTHER);
    let state: string | null | undefined;
    const note = (print: string | null): void => {
      state = print;
    };
    expect(carryFreezeToDevice(vault, dir, "dev-a", state, note)).toBe(true);
    // The first attempt ends here; the person lifts the freeze.
    rmSync(inVault);
    expect(() =>
      carryFreezeToDevice(vault, dir, "dev-a", state, (print) => {
        note(print);
        throw new Error("stopped by the test");
      }),
    ).toThrow("stopped by the test");
    expect(carryFreezeToDevice(vault, dir, "dev-a", state, note)).toBe(false);
    expect(existsSync(onDevice)).toBe(false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

describe("the migration", () => {
  test("a frozen brain comes out frozen, by the same marker, and unfreeze lifts it", async () => {
    const a = machine();
    await freeze(a, "stop everything");
    const bytes = readFileSync(vaultMarker(a), "utf8");
    const result = migrate(a);
    expect(result.ok).toBe(true);
    // The steps after the switch are not held by the freeze.
    expect(result.view_writer).toBe("dev-a");
    expect(readMigrationGate()).toBeNull();
    expect(frozenFor(a)).toBe("stop everything");
    expect(frozenMarkerPath(a.vault)).toBe(deviceMarker(a));
    expect(readFileSync(deviceMarker(a), "utf8")).toBe(bytes);
    expect((await lift(a)).changed).toBe(true);
    expect(frozenFor(a)).toBeNull();
  });

  test("a brain that was not frozen is not frozen afterwards", async () => {
    const a = machine();
    expect(migrate(a).ok).toBe(true);
    expect(frozenFor(a)).toBeNull();
    expect(noted(a)).toBeNull();
  });

  test("the marker is in place before the switch is recorded", async () => {
    const a = machine();
    await freeze(a, "stop everything");
    let there = false as boolean;
    migrate(a, {
      hooks: {
        atStep: (step) => {
          if (step === MIGRATION_STEP.deviceSwitched) there = existsSync(deviceMarker(a));
        },
      },
    });
    expect(there).toBe(true);
  });

  test("a freeze set or lifted while the import runs counts", async () => {
    const set = machine();
    // By another machine: this one refuses the command while its gate is closed.
    migrate(set, { hooks: { beforeVerify: () => setByAnother(set) } });
    expect(frozenFor(set)).toBe("from another machine");
    fleet?.cleanup();

    const lifted = machine();
    await freeze(lifted, "lifted during the import");
    migrate(lifted, { hooks: { beforeVerify: () => rmSync(vaultMarker(lifted)) } });
    expect(frozenFor(lifted)).toBeNull();
  });

  test("a run stopped before the switch leaves no freeze of its own behind", async () => {
    const a = machine();
    await freeze(a, "stop everything");
    const stop = new Error("stopped here");
    const atStep = (step: string): void => {
      if (step === MIGRATION_STEP.migrationDone) throw stop;
    };
    expect(() => migrate(a, { hooks: { atStep } })).toThrow(stop);
    expect(existsSync(deviceMarker(a))).toBe(false);
    expect(frozenFor(a)).toBe("stop everything");
    // Killed instead of thrown: the marker it placed is still there.
    carryFreezeToDevice(a.vault, migrationDir(a.store()), "dev-a", undefined, () => {});
    expect(typeof noted(a)).toBe("string");
    await lift(a);
    expect(migrate(a, { resume: true }).ok).toBe(true);
    expect(frozenFor(a)).toBeNull();
  });
});

/** Each way a marker stands there and cannot be examined or read. */
const UNEXAMINABLE: ReadonlyArray<[string, boolean, (path: string) => void]> = [
  ["a link loop", IS_WINDOWS, (path) => symlinkSync(path, path)],
  [
    "a file nobody may read",
    CHMOD_CANNOT_DENY,
    (path) => {
      writeFileSync(path, "{}");
      chmodSync(path, 0o000);
    },
  ],
  [
    "a pipe",
    IS_WINDOWS,
    (path) => {
      expect(Bun.spawnSync(["mkfifo", path]).exitCode).toBe(0);
    },
  ],
];

for (const [name, skipped, make] of UNEXAMINABLE) {
  describe.skipIf(skipped)(`a marker that is ${name}`, () => {
    const plant = (path: string): void => {
      mkdirSync(dirname(path), { recursive: true });
      make(path);
    };

    test("freezes the migrated machine until it is lifted", async () => {
      const a = machine();
      plant(vaultMarker(a));
      expect(migrate(a).ok).toBe(true);
      expect(frozenFor(a)).toContain(FREEZE_MARKER_UNREADABLE_REASON);
      expect((await lift(a)).changed).toBe(true);
      expect(frozenFor(a)).toBeNull();
    });

    test("freezes the machine rolled back until it is lifted", async () => {
      const a = machine();
      migrate(a);
      plant(deviceMarker(a));
      rollback(a.vault);
      expect(frozenMarkerPath(a.vault)).toBe(vaultMarker(a));
      expect(frozenFor(a)).toContain(FREEZE_MARKER_UNREADABLE_REASON);
      expect((await lift(a)).changed).toBe(true);
      expect(frozenFor(a)).toBeNull();
    });

    test("freezes the machine rolled back when another machine set it since", async () => {
      const a = machine();
      migrate(a);
      plant(vaultMarker(a));
      rollback(a.vault);
      expect(frozenFor(a)).toContain(FREEZE_MARKER_UNREADABLE_REASON);
      expect((await lift(a)).changed).toBe(true);
      expect(frozenFor(a)).toBeNull();
    });
  });
}

describe("the rollback", () => {
  test("a freeze set after the switch stands in the vault, and unfreeze lifts it", async () => {
    const a = machine();
    migrate(a);
    await freeze(a, "set after the switch");
    const bytes = readFileSync(deviceMarker(a), "utf8");
    rollback(a.vault);
    expect(frozenFor(a)).toBe("set after the switch");
    expect(readFileSync(vaultMarker(a), "utf8")).toBe(bytes);
    expect(existsSync(deviceMarker(a))).toBe(false);
    expect(readMigrationGate()).toBeNull();
    expect((await lift(a)).changed).toBe(true);
    expect(frozenFor(a)).toBeNull();
  });

  test("a freeze carried by the switch goes back, and one lifted since does not", async () => {
    const a = machine();
    await freeze(a, "set before the migration");
    migrate(a);
    rollback(a.vault);
    expect(frozenFor(a)).toBe("set before the migration");

    migrate(a);
    await lift(a);
    rollback(a.vault);
    expect(frozenFor(a)).toBeNull();
  });

  test("a freeze a machine on the legacy layout set in the vault stands", async () => {
    const a = machine();
    await freeze(a, "the first freeze");
    migrate(a);
    await lift(a);
    setByAnother(a);
    rollback(a.vault);
    expect(frozenFor(a)).toBe("from another machine");
  });

  test("a brain an earlier release migrated comes back as frozen as it was", async () => {
    const a = machine();
    await freeze(a, "set before the migration");
    migrate(a);
    // An earlier release carried no freeze and noted none.
    await lift(a);
    const path = join(migrationDir(a.store()), "state.json");
    const { freeze: _, ...earlier } = JSON.parse(readFileSync(path, "utf8")) as { freeze: string };
    writeFileSync(path, JSON.stringify(earlier));
    rollback(a.vault);
    expect(frozenFor(a)).toBe("set before the migration");
  });

  test("a rollback stopped after the switch was cleared takes no lifted freeze back", async () => {
    const a = machine();
    migrate(a);
    await freeze(a, "set after the switch");
    const stop = new Error("stopped here");
    const afterSwitchCleared = (): void => {
      throw stop;
    };
    expect(() => rollback(a.vault, { hooks: { afterSwitchCleared } })).toThrow(stop);
    expect(frozenFor(a)).toBe("set after the switch");
    await lift(a);
    rollback(a.vault);
    expect(frozenFor(a)).toBeNull();
    expect(existsSync(deviceMarker(a))).toBe(false);
  });
});

describe("a rollback stopped between its restore and the note of it, and run again", () => {
  /** The tree is restored, its marker with it, and the run stops before it notes that. */
  const stopAfterRestore = (a: Machine): void => {
    const real = fs.renameSync;
    const spy = spyOn(fs, "renameSync").mockImplementation(((
      ...args: Parameters<typeof fs.renameSync>
    ) => {
      if (basename(String(args[1])) === ROLLBACK_STATE_FILE) throw new Error(STOPPED);
      return real(...args);
    }) as never);
    try {
      expect(() => rollback(a.vault)).toThrow(STOPPED);
    } finally {
      spy.mockRestore();
    }
  };
  /** Frozen when the snapshot is taken; `change` is what happens to that during the import. */
  const migratedFrozen = async (change: (a: Machine) => void): Promise<Machine> => {
    const a = machine();
    await freeze(a, "in the snapshot");
    migrate(a, { hooks: { beforeVerify: () => change(a) } });
    return a;
  };

  test("a freeze lifted during the import stays lifted, however often it is stopped", async () => {
    const a = await migratedFrozen((m) => rmSync(vaultMarker(m)));
    for (let run = 0; run < 2; run++) {
      stopAfterRestore(a);
      // The snapshot's marker stands in the vault: what the next run has to tell apart.
      expect(readFileSync(vaultMarker(a), "utf8")).toContain("in the snapshot");
      expect(frozenFor(a)).toBeNull();
    }
    rollback(a.vault);
    expect(frozenFor(a)).toBeNull();
    expect(existsSync(vaultMarker(a))).toBe(false);
  });

  test("a freeze replaced during the import stands as the new one", async () => {
    const a = await migratedFrozen(setByAnother);
    stopAfterRestore(a);
    rollback(a.vault);
    expect(frozenFor(a)).toBe("from another machine");
  });

  for (const lifted of ["before the first run", "between the runs"]) {
    test(`a freeze replaced during the import and lifted ${lifted} stays lifted`, async () => {
      const a = await migratedFrozen(setByAnother);
      if (lifted === "before the first run") {
        await lift(a);
        // The legacy tree still holds the marker the switch carried.
        expect(existsSync(vaultMarker(a))).toBe(true);
      }
      stopAfterRestore(a);
      if (lifted === "between the runs") await lift(a);
      rollback(a.vault);
      expect(frozenFor(a)).toBeNull();
    });
  }

  test("a freeze the first run took from the vault, lifted between the runs, stays lifted", async () => {
    // Stopped at the first change of the tree: the marker it took still stands there.
    const a = machine();
    migrate(a);
    setByAnother(a);
    const faults = stopFs(1, [join(a.vault, "Brain")]);
    try {
      expect(() => rollback(a.vault)).toThrow(STOPPED);
    } finally {
      faults.restore();
    }
    expect(existsSync(vaultMarker(a))).toBe(true);
    expect(frozenFor(a)).toBe("from another machine");
    await lift(a);
    rollback(a.vault);
    expect(frozenFor(a)).toBeNull();
  });

  /** Stopped at the first change of the tree, before anything of it is replaced. */
  const stopBeforeRestore = (a: Machine): void => {
    const faults = stopFs(1, [join(a.vault, "Brain")]);
    try {
      expect(() => rollback(a.vault)).toThrow(STOPPED);
    } finally {
      faults.restore();
    }
  };
  for (const [when, stop] of [
    ["before the restore", stopBeforeRestore],
    ["after the restore", stopAfterRestore],
  ] as const) {
    test(`a freeze another machine set stands when this machine's own is lifted, stopped ${when}`, async () => {
      const a = machine();
      migrate(a);
      await freeze(a, "of this machine");
      setByAnother(a);
      stop(a);
      expect(frozenFor(a)).toBe("of this machine");
      await lift(a);
      // However often it is stopped.
      stop(a);
      rollback(a.vault);
      expect(frozenFor(a)).toBe("from another machine");
      await lift(a);
      expect(frozenFor(a)).toBeNull();
    });
  }

  test.skipIf(IS_WINDOWS)(
    "what this machine keeps of a freeze is for its owner alone",
    async () => {
      const a = machine();
      const mode = (path: string): number => statSync(path).mode & 0o777;
      setByAnother(a);
      migrate(a);
      expect(mode(deviceMarker(a))).toBe(0o600);
      await lift(a);
      await freeze(a, "of this machine");
      expect(mode(deviceMarker(a))).toBe(0o600);
      setByAnother(a, OF_ANOTHER.replace("10:00", "11:00"));
      stopBeforeRestore(a);
      expect(mode(join(migrationDir(a.store()), "freeze-waiting.json"))).toBe(0o600);
      await lift(a);
      stopBeforeRestore(a);
      expect(mode(deviceMarker(a))).toBe(0o600);
      // The marker of the vault is for everyone the vault is for, whoever set it.
      chmodSync(vaultMarker(a), 0o644);
      rollback(a.vault);
      expect(frozenFor(a)).toBe("from another machine");
      expect(mode(vaultMarker(a))).toBe(0o644);
      await lift(a);
      await freeze(a, "in the vault");
      expect(mode(vaultMarker(a)) & 0o444).toBe(0o444);
    },
  );

  test("a run stopped while it takes a freeze over neither loses it nor brings it back", async () => {
    for (const liftedBetween of [false, true]) {
      const a = machine();
      migrate(a);
      setByAnother(a);
      // The one change that puts the marker into the state of this machine.
      const faults = stopFs(1, [deviceMarker(a)]);
      try {
        expect(() => rollback(a.vault)).toThrow(STOPPED);
      } finally {
        faults.restore();
      }
      expect(frozenFor(a)).toBe("from another machine");
      if (liftedBetween) await lift(a);
      rollback(a.vault);
      expect(frozenFor(a)).toBe(liftedBetween ? null : "from another machine");
      fleet?.cleanup();
    }
  });

  test("a later migration and its rollback bring back no freeze an earlier one kept", async () => {
    const a = machine();
    migrate(a);
    await freeze(a, "of this machine");
    setByAnother(a);
    rollback(a.vault);
    expect(frozenFor(a)).toBe("of this machine");
    await lift(a);
    migrate(a);
    rollback(a.vault);
    expect(frozenFor(a)).toBeNull();
  });

  test("a freeze another machine sets between the runs still counts", async () => {
    const a = await migratedFrozen((m) => rmSync(vaultMarker(m)));
    stopAfterRestore(a);
    setByAnother(a);
    rollback(a.vault);
    expect(frozenFor(a)).toBe("from another machine");
  });
});

test("the commands move a frozen brain there and back, and each side can be unfrozen", async () => {
  const a = machine();
  const env = Object.fromEntries(
    Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
  );
  const run = async (...args: string[]) => {
    const result = await runCli(["brain", ...args, "--vault", a.vault], { env });
    expect([args, result.returncode, result.stderr]).toEqual([args, 0, expect.any(String)]);
    return result.stdout;
  };
  await run("freeze", "--reason", "stop everything");
  await run("migrate-store");
  expect(frozenFor(a)).toBe("stop everything");
  await run("migrate-store", "--rollback");
  expect(frozenFor(a)).toBe("stop everything");
  await run("unfreeze");
  expect(frozenFor(a)).toBeNull();
});
