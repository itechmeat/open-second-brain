/**
 * A command of the store migration that writes loads no file of the product
 * after its first write: whatever the operation needs is there before the
 * operation begins, so an install that is replaced while it runs cannot
 * take a file away from it half way. Each command runs as a real process
 * under a preload that writes down, in order, every change below the
 * sandbox and every source file resolved for the first time.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { IS_WINDOWS } from "../helpers/platform.ts";
import { machineOnOldDefault } from "../core/store/fixtures/old-default-store.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { migrationSandbox, type MigrationSandbox } from "../helpers/migration-sandbox.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const REPO = resolve(import.meta.dir, "..", "..");
const CLI = join(REPO, "src", "cli", "main.ts");
const PRELOAD = join(REPO, "tests", "helpers", "late-load-preload.ts");

let box: MigrationSandbox;

beforeEach(() => {
  box = migrationSandbox("o2b-late-loads-");
});
afterEach(() => box.restore());

interface LateLoads {
  readonly exitCode: number | null;
  readonly stderr: string;
  /** How many changes the command made below the sandbox. */
  readonly changes: number;
  /** The source files resolved for the first time after the first change. */
  readonly late: ReadonlyArray<string>;
  /** Every source file the command resolved. */
  readonly loaded: ReadonlyArray<string>;
}

/** Runs with the environment this process holds now. */
function run(args: ReadonlyArray<string>, sandbox: string = box.parent): LateLoads {
  const out = join(box.parent, "events.txt");
  const child = Bun.spawnSync([process.execPath, "--preload", PRELOAD, CLI, ...args], {
    cwd: sandbox,
    env: { ...process.env, O2B_LATE_LOADS_OUT: out, O2B_LATE_LOADS_WATCHED: sandbox },
    stdin: "ignore",
  });
  const events = readFileSync(out, "utf8").split("\n");
  rmSync(out);
  const first = events.findIndex((event) => event.startsWith("change "));
  return {
    exitCode: child.exitCode,
    stderr: child.stderr.toString(),
    changes: events.filter((event) => event.startsWith("change ")).length,
    loaded: events.filter((event) => event.startsWith("load ")),
    late: first < 0 ? [] : events.slice(first).filter((event) => event.startsWith("load ")),
  };
}

/** The command ended well, changed files, and loaded nothing after the first change. */
function expectNothingLate({ exitCode, stderr, changes, late }: LateLoads): void {
  expect({ exitCode, stderr, late }).toEqual({ exitCode: 0, stderr, late: [] });
  expect(changes).toBeGreaterThan(0);
}

const migrateStore = (...args: string[]) =>
  run(["brain", "migrate-store", "--vault", box.vault, ...args]);

describe("a command of the store migration loads nothing after its first write", () => {
  test("the migration, its repetition and the removal", () => {
    box.createStore();
    expectNothingLate(migrateStore());
    expectNothingLate(migrateStore("--resume"));
    expectNothingLate(migrateStore("--remove-legacy", "--force"));
  });

  test("the rollback", () => {
    box.createStore();
    expectNothingLate(migrateStore());
    expectNothingLate(migrateStore("--rollback"));
  });

  test("the release of the gate", () => {
    expectNothingLate(run(["brain", "migrate-store", "--force-release-gate"]));
  });

  test("the automatic migration with the removal that follows it", () => {
    const result = migrateStore("--auto", box.claimWorker());
    expect(result.stderr).toContain("outcome applied");
    expectNothingLate(result);
  });

  test("the automatic removal", () => {
    box.createStore();
    expectNothingLate(migrateStore());
    expectNothingLate(migrateStore("--auto-remove-legacy"));
  });

  test("the automatic migration and the automatic removal of a brain that has a board page", () => {
    box.createStore();
    const page = box.openBoardPage();
    const migrated = migrateStore("--auto", box.claimWorker());
    expect(migrated.stderr).toContain("outcome applied");
    expectNothingLate(migrated);
    expect(migrated.loaded).toContain("load src/core/pages/html-state.ts");
    expectNothingLate(migrateStore("--auto-remove-legacy"));
    expect(existsSync(page)).toBe(true);
  });

  test("the update of the installation, with the migration it runs", () => {
    // The files of a shared process that is gone: the update clears them.
    const shared = join(box.env["XDG_RUNTIME_DIR"]!, "open-second-brain");
    mkdirSync(shared, { recursive: true, mode: 0o700 });
    writeFileSync(join(shared, "s-0123456789abcdef.lock"), "");
    const result = run(["update"]);
    expect(result.stderr).toContain("store migration: ");
    expectNothingLate(result);
    if (!IS_WINDOWS) expect(result.loaded).toContain("load src/core/serving/shared/lock.ts");
  });

  test("the move of the store into the vault", () => {
    const machine = machineOnOldDefault();
    try {
      machine.a.use();
      expectNothingLate(run(["store", "move-into-vault"], machine.a.home));
    } finally {
      machine.fleet.cleanup();
    }
  });

  test("the move of the state out of the vault and back", () => {
    box.seedVaultState();
    const dest = join(box.parent, "moved");
    expectNothingLate(
      run(["state", "migrate", "--vault", box.vault, "--to", dest, "--apply", "--yes"]),
    );
    expectNothingLate(run(["state", "rollback", "--from", dest, "--apply", "--yes"]));
  });
});
