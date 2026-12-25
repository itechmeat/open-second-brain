/**
 * The line a migration writes in the log of the vault right before its first
 * record, and what a machine makes of a log without it: a release that never
 * wrote it leaves open whether its run imported.
 */
import { afterEach, beforeEach, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { appendFileSync, cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import * as brainLog from "../../../src/core/brain/log.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { runAutoStoreMigration } from "./fixtures/auto-worker.ts";
import { migrateStore } from "./fixtures/outcome.ts";
import { isOwnLine } from "./fixtures/own-lines.ts";
import { makeVaultFleet, type VaultFleet, type VaultMachine } from "./fixtures/vault-fleet.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

interface LogRow {
  kind: string;
  payload: Record<string, unknown>;
}

let fleet: VaultFleet;
let a: VaultMachine;
let b: VaultMachine;

const both = () => {
  fleet.syncVault("dev-a", "dev-b");
  fleet.syncVault("dev-b", "dev-a");
};

beforeEach(() => {
  fleet = makeVaultFleet(["dev-a", "dev-b"]);
  a = fleet.machine("dev-a");
  b = fleet.machine("dev-b");
  a.use();
  initStore({ root: a.root() });
  both();
});
afterEach(() => fleet.cleanup());

/** The newest log shard of `m`, which its migration appends to. */
const ownShard = (m: VaultMachine): string => {
  const dir = join(m.vault, "Brain", "log");
  const names = readdirSync(dir).filter((name) => name.endsWith(`.${m.name}.jsonl`));
  return join(dir, names.toSorted().at(-1)!);
};
const rowsOf = (path: string): LogRow[] =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as LogRow);
const kindsOf = (m: VaultMachine): string[] =>
  rowsOf(ownShard(m))
    .map((row) => row.kind)
    .filter((kind) => kind === "snapshot" || kind === "store-migration-import");

/** The items `m` holds, each as often as it was imported. */
const items = (m: VaultMachine): string[] =>
  m
    .records()
    .filter((r) => r.body["migrated"] !== undefined && !isOwnLine(r))
    .map((r) => {
      const { key, sum, part } = r.body["migrated"] as Record<"key" | "sum" | "part", unknown>;
      return `${String(key)} ${String(sum)} ${String(part ?? 0)}`;
    });
const expectNothingTwice = (m: VaultMachine): void => {
  m.use();
  const all = items(m);
  expect(all.length).toBeGreaterThan(0);
  expect(new Set(all).size).toBe(all.length);
};

const run = (m: VaultMachine, options: object = {}) => {
  m.use();
  return migrateStore(m.vault, { settleMs: 0, ...options });
};
const stopAt = (m: VaultMachine, at: string): void => {
  const atStep = (step: string): void => {
    if (step === at) throw new Error("stopped");
  };
  expect(() => run(m, { hooks: { atStep } })).toThrow("stopped");
};

const o2b = (m: VaultMachine, ...args: string[]) => {
  m.use();
  return runCli(args, { env: { OPEN_SECOND_BRAIN_CONFIG: defaultConfigPath() } });
};

/** Leave the log of `m` as release 2.6.4 would have written it. */
const asEarlierRelease = (m: VaultMachine): void => {
  const path = ownShard(m);
  const rows = rowsOf(path).filter((row) => row.kind !== "store-migration-import");
  for (const row of rows) if (row.kind === "snapshot") delete row.payload["import_event"];
  writeFileSync(path, rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
};

test("the line is written once, before the first record of the import", () => {
  const seen: Array<{ readonly lines: string[]; readonly records: number }> = [];
  const afterItemVisited = (): void => {
    if (seen.length === 0) seen.push({ lines: kindsOf(a), records: items(a).length });
  };
  expect(() =>
    run(a, {
      hooks: {
        afterItemVisited,
        beforeVerify: () => {
          throw new Error("stopped");
        },
      },
    }),
  ).toThrow("stopped");
  expect(seen).toEqual([{ lines: ["snapshot", "store-migration-import"], records: 0 }]);
  expect(kindsOf(a)).toEqual(["snapshot", "store-migration-import"]);

  expect(run(a, { resume: true }).ok).toBe(true);
  expect(kindsOf(a)).toEqual(["snapshot", "store-migration-import"]);

  const [snapshot, begun] = rowsOf(ownShard(a)).filter((row) =>
    ["snapshot", "store-migration-import"].includes(row.kind),
  );
  expect(snapshot!.payload["import_event"]).toBe("store-migration-import");
  expect(begun!.payload["snapshot"]).toBe(snapshot!.payload["run_id"]);
  // Ids this machine made and nothing of a page: a reader on another machine is shown the line.
  const { agent: _agent, origin_channel: _channel, ...told } = begun!.payload;
  expect(told).toEqual({
    run_id: expect.stringMatching(/^migrate-\d{8}T\d{9}Z$/u),
    snapshot: snapshot!.payload["run_id"],
  });
  expect(told["snapshot"]).toMatch(/^[\w-]+$/u);
});

test("a line that cannot be written stops the run before it imports", () => {
  let failing: { mockRestore(): void } | null = null;
  const afterBackup = (): void => {
    failing = spyOn(brainLog, "appendLogEvent").mockImplementation(() => {
      throw new Error("EIO: the log cannot be written");
    });
  };
  try {
    expect(() => run(a, { hooks: { afterBackup } })).toThrow(
      /^the log in .*cannot be written \(EIO.*run the migration again once it can be$/u,
    );
  } finally {
    failing!.mockRestore();
  }
  expect(kindsOf(a)).toEqual(["snapshot"]);
  expect(items(a)).toEqual([]);

  expect(run(a).ok).toBe(true);
  expectNothingTwice(a);
});

test("a finished run of an earlier release, its log here and its store late, is waited for", () => {
  stopAt(b, "backed-up");
  asEarlierRelease(b);
  expect(run(a).ok).toBe(true);
  asEarlierRelease(a);
  fleet.syncVault("dev-a", "dev-b", { skip: (rel) => rel.startsWith(".open-second-brain-store/") });

  expect(run(b, { resume: true }).mode).toBe("waiting");
  both();
  expect(run(b, { resume: true }).ok).toBe(true);
  expectNothingTwice(b);
});

test("two stopped runs of an earlier release wait, and the way out they name ends it", async () => {
  stopAt(a, "backed-up");
  stopAt(b, "backed-up");
  asEarlierRelease(a);
  asEarlierRelease(b);
  both();
  expect(run(b, { resume: true }).mode).toBe("waiting");
  const waiting = await o2b(a, "brain", "migrate-store", "--resume", "--vault", a.vault);
  expect(waiting.returncode).toBe(1);
  expect(`${waiting.stdout}${waiting.stderr}`).toContain("on one of the two machines only");

  const retired = await o2b(a, "store", "device", "retire", "dev-b", "--force");
  expect([retired.returncode, retired.stderr]).toEqual([0, ""]);
  expect(run(a, { resume: true }).ok).toBe(true);
  both();
  expect(run(b, { resume: true }).ok).toBe(true);
  expectNothingTwice(b);
});

test("of an earlier release and this one the run whose log leaves it open goes first", () => {
  stopAt(a, "backed-up");
  stopAt(b, "backed-up");
  asEarlierRelease(b);
  both();
  expect(run(a, { resume: true }).mode).toBe("waiting");
  expect(run(b, { resume: true }).ok).toBe(true);
  both();
  expect(run(a, { resume: true }).ok).toBe(true);
  expectNothingTwice(a);
});

/** Set dev-a up again under its name: the vault as dev-b holds it, without the shards of the store. */
const setUpAgain = (): void => {
  rmSync(a.stateHome, { recursive: true });
  rmSync(a.vault, { recursive: true });
  const rel = (path: string): string => path.slice(b.vault.length + 1);
  cpSync(b.vault, a.vault, {
    recursive: true,
    preserveTimestamps: true,
    filter: (from) =>
      !(rel(from).startsWith(".open-second-brain-store") && from.endsWith(".jsonl")),
  });
};

test.each([
  ["by the command", () => run(a, { resume: true }).mode],
  [
    "by itself",
    () => {
      a.use();
      return runAutoStoreMigration(a.vault, { settleMs: 0, configPath: defaultConfigPath() })
        .outcome;
    },
  ],
])("a machine set up again waits for its records, migrated %s", (_label, migrate) => {
  expect(run(a).ok).toBe(true);
  both();
  expect(run(b).ok).toBe(true);
  both();
  setUpAgain();

  expect(migrate()).toBe("waiting");
  a.use();
  expect(items(a)).toEqual([]);
  // Sync brings its own shards back too, which `syncVault` leaves to their writer.
  cpSync(b.vault, a.vault, { recursive: true, preserveTimestamps: true });
  expect(run(a, { resume: true }).ok).toBe(true);
  both();
  expectNothingTwice(b);
});

/** Stop `m` where its import line, written at `ts`, is in the log and none of its records is here. */
const stopAtTheLine = (m: VaultMachine, ts: string): void => {
  stopAt(m, "backed-up");
  const row = { ts, kind: "store-migration-import", payload: { run_id: "r", snapshot: "s" } };
  appendFileSync(ownShard(m), `${JSON.stringify(row)}\n`);
};

test("a run stopped before its first record keeps its place while it is on record", () => {
  stopAtTheLine(a, "2026-11-20T10:00:00Z");
  stopAtTheLine(b, "2026-11-20T11:00:00Z");
  both();
  expect(run(b, { resume: true }).mode).toBe("waiting");
  expect(run(a, { resume: true }).ok).toBe(true);
  both();
  expect(run(b, { resume: true }).ok).toBe(true);
  expectNothingTwice(b);
});

test("a machine that lost its run goes ahead of one that only took its snapshot", () => {
  stopAt(b, "backed-up");
  stopAtTheLine(a, "2026-11-20T10:00:00Z");
  rmSync(a.stateHome, { recursive: true });
  both();
  expect(run(b, { resume: true }).mode).toBe("waiting");
  expect(run(a, { resume: true }).ok).toBe(true);
  both();
  expect(run(b, { resume: true }).ok).toBe(true);
  expectNothingTwice(b);
});

test("two that began to import, the older without its run: retiring on one of them is the way out", async () => {
  stopAtTheLine(a, "2026-11-20T10:00:00Z");
  stopAtTheLine(b, "2026-11-20T11:00:00Z");
  rmSync(a.stateHome, { recursive: true });
  both();
  expect(run(a, { resume: true }).mode).toBe("waiting");
  expect(run(b, { resume: true }).mode).toBe("waiting");

  expect((await o2b(b, "store", "device", "retire", "dev-a", "--force")).returncode).toBe(0);
  expect(run(b, { resume: true }).ok).toBe(true);
  expect(run(a, { resume: true }).mode).toBe("waiting");
  both();
  expect(run(a, { resume: true }).ok).toBe(true);
  both();
  expectNothingTwice(b);
});
