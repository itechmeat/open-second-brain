/**
 * The traced load of every command the store migration owns, each run to
 * the outcome its row names. A form loads its own group and the files that
 * group holds: the way back and the removal load neither the import nor its
 * plan, and the plan loads no operation that writes. Each figure is measured and pinned; `base` is the figure
 * before the migration was opened through its door.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";

import { machineOnOldDefault } from "../core/store/fixtures/old-default-store.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { migrationSandbox, type MigrationSandbox } from "../helpers/migration-sandbox.ts";
import { traceCliRoute, type RouteTrace } from "../helpers/route-load-trace.ts";

setDefaultTimeout(2 * CLI_SPAWN_BUDGET_MS);

const MODULE = "src/core/store-migration/";
/** The import of a migration, its plan and the way back: what one form must not load for another. */
const OPERATIONS = ["dry-run.ts", "migrate.ts", "removal.ts", "rollback.ts"];

interface Pin {
  readonly pin: number;
  readonly base: number;
  /** Which files of `OPERATIONS` the command loads. */
  readonly operations: ReadonlyArray<string>;
}

const PINS: Readonly<Record<string, Pin>> = {
  "migrate-store --dry-run": { pin: 442, base: 720, operations: ["dry-run.ts"] },
  "migrate-store": { pin: 572, base: 713, operations: ["dry-run.ts", "migrate.ts"] },
  "migrate-store --resume": { pin: 572, base: 713, operations: ["dry-run.ts", "migrate.ts"] },
  "migrate-store --rollback": { pin: 465, base: 713, operations: ["removal.ts", "rollback.ts"] },
  "migrate-store --remove-legacy": { pin: 460, base: 713, operations: ["removal.ts"] },
  "migrate-store --force-release-gate": { pin: 400, base: 713, operations: [] },
  "migrate-store --auto": {
    pin: 680,
    base: 713,
    operations: ["dry-run.ts", "migrate.ts", "removal.ts"],
  },
  "migrate-store --auto-remove-legacy": {
    pin: 569,
    base: 713,
    operations: ["dry-run.ts", "migrate.ts", "removal.ts"],
  },
  "store move-into-vault --dry-run": { pin: 313, base: 529, operations: [] },
  "store move-into-vault": { pin: 313, base: 529, operations: [] },
  "state migrate": { pin: 230, base: 300, operations: [] },
  "state migrate --apply": { pin: 285, base: 300, operations: [] },
  "state rollback --apply": { pin: 279, base: 300, operations: [] },
};

let box: MigrationSandbox;
const held = new Set<string>();

beforeEach(() => {
  box = migrationSandbox("o2b-migrate-routes-");
});
afterEach(() => box.restore());

/** The environment of this process, which names the machine of the case. */
function here(): Record<string, string> {
  return Object.fromEntries(
    Object.keys(box.env).flatMap((key) => {
      const value = process.env[key];
      return value === undefined ? [] : [[key, value]];
    }),
  );
}

function hold(name: string, args: ReadonlyArray<string>, cwd: string = box.parent): RouteTrace {
  const trace = traceCliRoute(args, here(), cwd, new Date().toISOString());
  const { pin, base, operations } = PINS[name]!;
  held.add(name);
  console.log(`${name} loads ${trace.files.length} src files (before ${base})`);
  expect({ name, exitCode: trace.exitCode, stderr: trace.stderr }).toEqual({
    name,
    exitCode: 0,
    stderr: trace.stderr,
  });
  expect(trace.files).toContain(`${MODULE}open.ts`);
  expect(OPERATIONS.filter((file) => trace.files.includes(MODULE + file))).toEqual([...operations]);
  expect(trace.files.length).toBeLessThanOrEqual(pin);
  expect(pin).toBeLessThanOrEqual(base);
  return trace;
}

const migrateStore = (...form: string[]) =>
  hold(["migrate-store", ...form.slice(0, 1)].join(" "), [
    "brain",
    "migrate-store",
    ...form,
    "--vault",
    box.vault,
  ]);

describe("the commands of the store migration", () => {
  test("the plan, the migration, its repetition and the removal", () => {
    migrateStore("--dry-run");
    box.createStore();
    migrateStore();
    migrateStore("--resume");
    migrateStore("--remove-legacy", "--force");
  });

  test("the rollback", () => {
    box.createStore();
    migrateStore();
    migrateStore("--rollback");
  });

  test("the release of the gate", () => {
    hold("migrate-store --force-release-gate", ["brain", "migrate-store", "--force-release-gate"]);
  });

  test("the automatic migration", () => {
    const trace = migrateStore("--auto", box.claimWorker());
    expect(trace.stderr).toContain("outcome applied");
  });

  test("the automatic removal", () => {
    box.createStore();
    migrateStore();
    migrateStore("--auto-remove-legacy");
  });

  test("the move of the store into the vault", () => {
    const machine = machineOnOldDefault();
    try {
      machine.a.use();
      const command = ["store", "move-into-vault"];
      hold("store move-into-vault --dry-run", [...command, "--dry-run"], machine.a.home);
      hold("store move-into-vault", command, machine.a.home);
    } finally {
      machine.fleet.cleanup();
    }
  });

  test("the move of the state out of the vault and back", () => {
    box.seedVaultState();
    const dest = join(box.parent, "moved");
    const there = ["state", "migrate", "--vault", box.vault, "--to", dest];
    hold("state migrate", there);
    hold("state migrate --apply", [...there, "--apply", "--yes"]);
    hold("state rollback --apply", ["state", "rollback", "--from", dest, "--apply", "--yes"]);
  });

  test("every pinned command was run", () => {
    expect([...held].toSorted()).toEqual(Object.keys(PINS).toSorted());
  });
});
