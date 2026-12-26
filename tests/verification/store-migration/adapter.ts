/**
 * The adapter between the store migration model and the real code
 * (`verification/store-migration/mapping.md`). Every operation a route
 * offers is called through the door of `core/store-migration`, as the
 * routes call it; the inner files imported below prepare a state no
 * operation leaves by itself (a held gate, a damaged backup) or read the
 * durable facts that are projected back into model values. The adapter
 * itself only builds the host record the production routes build and sets
 * up temporary machines.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";

import { defaultConfigPath } from "../../../src/core/config.ts";
import { resetFreezeMarkerCache } from "../../../src/core/store/freeze-gate.ts";
import { resetVaultIdentityPins } from "../../../src/core/brain/vault-identity.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import {
  isDeviceSwitched,
  MIGRATION_COHORT_KIND,
  MIGRATION_STREAM,
} from "../../../src/core/store/switch-facts.ts";
import { migratedMark } from "../../../src/core/store/lane-records.ts";
import {
  migrationDir,
  readMigrationState,
  ROLLBACK_JOURNAL_FILE,
  ROLLBACK_STATE_FILE,
  writeMigrationState,
} from "../../../src/core/store-migration/journal.ts";
import { readMigrationBackup } from "../../../src/core/store-migration/backup.ts";
import { processAlive } from "../../../src/core/runtime/process-alive.ts";
import { processStartIdentity } from "../../../src/core/runtime/process-identity.ts";
import { migrationCatalogue } from "../../../src/core/store-migration/catalogue.ts";
import {
  MigrationBackupError,
  takeMigrationBackups,
} from "../../../src/core/store-migration/backup.ts";
import { holdGateFor } from "../../../src/core/store-migration/quiesce.ts";
import {
  openStoreMigration,
  type MigrateStoreOutcome,
} from "../../../src/core/store-migration/index.ts";
import { migrationGatePath, readMigrationGate } from "../../../src/core/migration-gate.ts";
import { readRemovalMarker } from "../../../src/core/rules/gates/legacy-archive.ts";
import {
  readRemovalInProgress,
  REMOVAL_RUN_PREFIX,
} from "../../../src/core/store-migration/removal.ts";
import { legacyDevices } from "../../../src/core/store/switch-facts.ts";
import {
  cohortStatus,
  legacyEvidenceInput,
} from "../../../src/core/store-migration/cohort-status.ts";
import { cohortRecordsInFlight } from "../../../src/core/store-migration/cohort-in-flight.ts";
import { makeFleet, type Fleet, type Machine } from "../../core/store-migration/fixtures/fleet.ts";
import { setSilenceDays } from "../../core/store-migration/fixtures/silence.ts";
import { moveNeverHeld } from "../../helpers/held-partitions.ts";

import type { Trace, Json } from "./trace-files.ts";
import { MIGRATION_HOST, UNDO_OPERATIONS } from "../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

const migration = await openStoreMigration().groups(
  "gate",
  "removal",
  "rollback",
  "run",
  "transition",
);
export const { forceReleaseGate, MigrationGateBusyError } = migration;

type MigrationOptions = Parameters<typeof migration.migrateStore>[1];
type RollbackOptions = Parameters<typeof migration.rollback>[1];
type RemovalResult = ReturnType<typeof migration.removeLegacy>;
type TransitionInput = Parameters<typeof migration.runAutoTransition>[0];
type TransitionResult = ReturnType<typeof migration.runAutoTransition>;

const ENV_KEYS = [
  STORE_ROOT_ENV,
  "O2B_DEVICE_ID",
  "HOME",
  "XDG_STATE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "LOCALAPPDATA",
  "APPDATA",
  "OPEN_SECOND_BRAIN_CONFIG",
  "OPEN_SECOND_BRAIN_LOCK_WAIT_MS",
] as const;

export const FAST = { settleMs: 0 } as const;

/** The transition statuses of a run whose legacy files and partitions did not change. */
const SETTLED_TRANSITION_STATUSES: ReadonlyArray<TransitionResult["status"]> = [
  "idle",
  "no-legacy-devices",
];

export function migrationOptions(
  configPath: string,
  extra: Partial<MigrationOptions> = {},
): MigrationOptions {
  return {
    ...FAST,
    at: migrationSite(configPath),
    agent: "t",
    host: MIGRATION_HOST,
    ...extra,
  };
}

/** The migration of a machine that has not switched yet: any other answer is a fault of the setup. */
export function runMigrationEntry(
  vault: string,
  configPath: string,
  extra: Partial<MigrationOptions> = {},
): void {
  const { mode } = migrateStoreEntry(vault, configPath, extra);
  if (mode !== "migration") throw new Error(`the machine answered with a ${mode}, not a migration`);
}

export function migrateStoreEntry(
  vault: string,
  configPath: string,
  extra: Partial<MigrationOptions> = {},
): MigrateStoreOutcome {
  return migration.migrateStore(vault, migrationOptions(configPath, extra));
}

export function rollbackEntry(
  vault: string,
  configPath: string,
  extra: {
    readonly hooks?: RollbackOptions["hooks"];
    readonly spillAt?: number;
  } = {},
): ReturnType<typeof migration.rollback> {
  return migration.rollback(vault, {
    at: migrationSite(configPath),
    ...UNDO_OPERATIONS,
    agent: "t",
    ...(extra.hooks !== undefined ? { hooks: extra.hooks } : {}),
    ...(extra.spillAt !== undefined ? { spillAt: extra.spillAt } : {}),
  });
}

export function removeLegacyEntry(
  vault: string,
  configPath: string,
  extra: { readonly force?: boolean; readonly now?: Date } = {},
): RemovalResult {
  return migration.removeLegacy(vault, {
    at: migrationSite(configPath),
    ...UNDO_OPERATIONS,
    agent: "t",
    ...(extra.force === true ? { force: true } : {}),
    ...(extra.now !== undefined ? { now: extra.now } : {}),
  });
}

export function autoTransitionEntry(
  store: StoreHandle,
  vault: string | null,
  options: {
    readonly agent?: string;
    readonly vaultId?: string | null;
    readonly trigger?: TransitionInput["trigger"];
    readonly now?: () => number;
  } = {},
): TransitionResult {
  return migration.runAutoTransition({
    at: migrationSite(),
    store,
    vault,
    agent: options.agent ?? "t",
    vaultId: options.vaultId ?? null,
    trigger: options.trigger ?? "dream",
    preferenceText: MIGRATION_HOST.preferenceText,
    ...(options.now !== undefined ? { now: options.now } : {}),
  });
}

export interface Sandbox {
  readonly parent: string;
  readonly vault: string;
  readonly storeRoot: string;
  readonly configPath: string;
  readonly env: Readonly<Record<string, string>>;
  use(): void;
  store(): StoreHandle;
  records(): ReturnType<typeof readRecords>;
  write(rel: string, text: string): string;
  cleanup(): void;
}

function readRecords(root: string) {
  return (["shared", "private"] as const).flatMap((partition) =>
    readPartition(join(root, partition), { onUnreadable: () => {} }).flatMap((shard) =>
      shard.all.map((record) => ({ ...record, partition })),
    ),
  );
}

export function makeSandbox(
  prefix: string,
  options: { readonly withStore?: boolean; readonly device?: string } = {},
): Sandbox {
  const device = options.device ?? "dev-a";
  const saved = new Map<string, string | undefined>();
  for (const key of ENV_KEYS) saved.set(key, process.env[key]);
  const parent = mkdtempSync(join(tmpdir(), prefix));
  const vault = join(parent, "vault");
  mkdirSync(vault, { recursive: true });
  const storeRoot = join(parent, "store");
  const configPath = join(parent, "config.yaml");
  writeFileSync(
    configPath,
    `vault: ${JSON.stringify(vault)}\nagent_name: "t"\ndevice_id: ${JSON.stringify(device)}\n`,
  );
  const env: Record<string, string> = {
    [STORE_ROOT_ENV]: storeRoot,
    O2B_DEVICE_ID: device,
    HOME: join(parent, "home"),
    XDG_STATE_HOME: join(parent, "state"),
    XDG_CONFIG_HOME: join(parent, "config"),
    XDG_DATA_HOME: join(parent, "data"),
    LOCALAPPDATA: join(parent, "state"),
    APPDATA: join(parent, "data"),
    OPEN_SECOND_BRAIN_CONFIG: configPath,
  };
  const use = (): void => {
    Object.assign(process.env, env);
    resetFreezeMarkerCache();
    resetVaultIdentityPins();
    forgetMachineStateCache();
  };
  use();
  if (options.withStore !== false) initStore({ root: storeRoot });
  const write = (rel: string, text: string): string => {
    const path = join(vault, ...rel.split("/"));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    return path;
  };
  return {
    parent,
    vault,
    storeRoot,
    configPath,
    env,
    use,
    store: () => openStore({ root: storeRoot, device }),
    records: () => readRecords(storeRoot),
    write,
    cleanup: () => {
      for (const key of ENV_KEYS) {
        const value = saved.get(key);
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      resetFreezeMarkerCache();
      resetVaultIdentityPins();
      forgetMachineStateCache();
      rmSync(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

/** The error a hook throws to stop a migration between its record and journal row. */
export const CRASH_AFTER_RECORD = "crash between record and journal row";
/** The error a hook throws to stop a rollback after it replayed the late record. */
export const CRASH_AFTER_REPLAY = "crash after the replay";

/**
 * Run `call`, which a hook stops by throwing `crash`. Any other error is
 * rethrown, and a call the hook never stopped is refused, so a failing
 * migration cannot pass for the modelled crash.
 */
export function expectHookCrash(call: () => unknown, crash: string): void {
  try {
    call();
  } catch (error) {
    for (let cause: unknown = error; cause instanceof Error; cause = cause.cause) {
      if (cause.message === crash) return;
    }
    throw error;
  }
  throw new Error(`the call was expected to stop at the hook that throws "${crash}"`);
}

/** The `migrated` mark of a record the first machine imported, of an item no other machine has. */
export const FIRST_MACHINE_MARK = {
  key: "Brain/log/2026-10-31.dev-a.jsonl#1",
  sum: "0".repeat(64),
  part: 0,
  parts: 1,
  vault: null,
} as const;

export const TINY_LOG = "Brain/log/2026-11-05.dev-a.jsonl";

export function logRow(n: number, text = `row ${n}`): string {
  return (
    JSON.stringify({
      ts: `2026-11-05T10:0${n}:00Z`,
      kind: "note",
      payload: { text },
      prev: null,
      h: "0".repeat(64),
    }) + "\n"
  );
}

export function signalPage(id: string, extra = ""): string {
  return `---\nid: ${id}\ntopic: ${id}\nprinciple: ${id}\n${extra}---\nRaw.\n`;
}

export function countMigrated(root: string, keyPrefix?: string): number {
  let n = 0;
  for (const record of readRecords(root)) {
    const mark = migratedMark(record);
    if (mark === null) continue;
    if (keyPrefix === undefined || mark.key.startsWith(keyPrefix)) n += 1;
  }
  return n;
}

export function readAllText(root: string): string {
  if (!existsSync(root)) return "";
  let out = "";
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).toSorted()) {
      const path = join(dir, name);
      const stat = statSync(path);
      if (stat.isDirectory()) walk(path);
      else if (stat.isFile()) out += readFileSync(path, "utf8");
    }
  };
  walk(root);
  return out;
}

function countOccurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

function retire(machine: Machine, device: string): void {
  appendRecord(machine.store(), {
    partition: "shared",
    stream: "settings",
    kind: "device-retire",
    agent: "t",
    body: { authority: "human", device },
  });
}

/** One replay scenario: the observed durable state of the row after each real call. */
export interface TraceScenario {
  readonly initial: Readonly<Record<string, Json>>;
  step(action: string, choice: string): void;
  observe(): Readonly<Record<string, Json>>;
  cleanup(): void;
}

const sorted = (values: Iterable<string>): string[] => [...values].toSorted();
const sha256 = (bytes: Buffer | string): string => createHash("sha256").update(bytes).digest("hex");

function filesUnder(root: string): string[] {
  if (!existsSync(root)) return [];
  const out: string[] = [];
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    const stat = statSync(path);
    if (stat.isDirectory()) out.push(...filesUnder(path));
    else out.push(path);
  }
  return out.toSorted();
}

function processTokens(gate: ReturnType<typeof readMigrationGate>): {
  present: boolean;
  pid: number;
  alive: boolean;
  gateStart: string;
  procStart: string;
  holderStart: string;
} {
  if (gate === null) {
    return { present: false, pid: 0, alive: false, gateStart: "", procStart: "", holderStart: "" };
  }
  const alive = processAlive(gate.pid);
  const identity = alive ? processStartIdentity(gate.pid) : null;
  const recorded = gate.started ?? "";
  const gateStart = recorded === "" ? "" : "start-1";
  const matches = recorded !== "" && identity === recorded;
  return {
    present: true,
    pid: 1,
    alive,
    gateStart,
    procStart: alive ? (matches ? gateStart : "other-process") : "",
    holderStart: recorded === "" ? "" : gateStart,
  };
}

/** Rewrite the held gate file for a modelled process crash without a code seam. */
function crashGate(choice: string): void {
  const gate = readMigrationGate();
  if (gate === null) throw new Error("no gate to crash");
  const started = gate.started;
  if (choice === "dies") {
    writeFileSync(migrationGatePath(), JSON.stringify({ ...gate, pid: 99_999_999 }));
    return;
  }
  if (choice === "reused") {
    writeFileSync(
      migrationGatePath(),
      JSON.stringify({
        ...gate,
        pid: process.pid,
        ...(started === undefined ? {} : { started: `${started}-reused` }),
      }),
    );
    return;
  }
  throw new Error(`unknown crash choice ${choice}`);
}

function journalRowsOf(
  root: string,
): Array<{ key: string; ids: ReadonlyArray<string>; sums: ReadonlyArray<string> }> {
  const path = join(migrationDir(openStore({ root, device: "dev-a" })), "journal.jsonl");
  try {
    return readFileSync(path, "utf8")
      .split("\n")
      .filter((l) => l.trim() !== "")
      .map((l) => JSON.parse(l) as { key: string; ids: string[]; sums: string[] });
  } catch {
    return [];
  }
}

function rollbackJournalDone(root: string, device: string): boolean {
  const dir = migrationDir(openStore({ root, device }));
  try {
    return rollbackJournalLines(dir).some((l) => !l.startsWith("start "));
  } catch {
    return false;
  }
}

/** Whether `id` is journaled as written back, whatever else ran before it. */
function rollbackJournalHas(root: string, device: string, id: string): boolean {
  const dir = migrationDir(openStore({ root, device }));
  try {
    return rollbackJournalLines(dir).includes(id);
  } catch {
    return false;
  }
}

function rollbackJournalLines(dir: string): string[] {
  return readFileSync(join(dir, ROLLBACK_JOURNAL_FILE), "utf8").split("\n").filter(Boolean);
}

/** The errors a move onto a blocked destination raises, by platform. */
const MOVE_REFUSED_CODES: ReadonlyArray<string> = ["EEXIST", "ENOTDIR"];

/** Where a removal keeps what it replaces in `archive`. */
export const replacedOf = (archive: string): string => `${archive}.replaced`;

/**
 * A collision that stops the move of `Brain`: a file has its place in the
 * archive, and a second one the folder the first would be kept in. The
 * taken place alone stops nothing: the move sets the file aside.
 */
export function blockDestination(archive: string, text: string): void {
  mkdirSync(archive, { recursive: true });
  writeFileSync(join(archive, "Brain"), text);
  writeFileSync(replacedOf(archive), text);
}

function countRowsInLog(vault: string, needle: string): number {
  return countOccurrences(readAllText(join(vault, "Brain", "log")), needle);
}

function privatePageCount(vault: string): number {
  return existsSync(join(vault, "Brain", "inbox", "2026-11-08-secret.md")) ? 1 : 0;
}

function archivedRoots(vault: string, archive: string, roots: ReadonlyArray<string>): string[] {
  if (!existsSync(archive)) return [];
  return readdirSync(archive)
    .filter((name) => roots.includes(name) && statSync(join(archive, name)).isDirectory())
    .toSorted();
}

function readIncremental(
  root: string,
  vault: string,
): Record<string, { lines: number; sha: string }> | null {
  const store = openStore({ root, device: "dev-a" });
  const path = join(migrationDir(store), "incremental-reads.json");
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as {
      vault?: string;
      files?: Record<string, { lines: number; sha: string }>;
    };
    if (parsed.vault !== vault || parsed.files === undefined) return null;
    return parsed.files;
  } catch {
    return null;
  }
}

function sandboxScenario(row: string, initial: string): TraceScenario {
  let sandbox: Sandbox | null = null;
  let fleet: Fleet | null = null;
  let context: Record<string, unknown> = {};

  const setup = (): void => {
    switch (row) {
      case "gateHeld":
        {
          const b = makeSandbox("o2b-sm-gate-", { withStore: false });
          sandbox = b;
          if (initial === "dead") {
            mkdirSync(dirname(migrationGatePath()), { recursive: true });
            writeFileSync(
              migrationGatePath(),
              JSON.stringify({
                vault: b.vault,
                run_id: "migrate-dead",
                since: "",
                pid: 99_999_999,
              }),
            );
          } else {
            holdGateFor(b.vault, migrationSite(), "migrate-live");
          }
          context = { lastAttemptRunning: false, refused: false, released: false };
        }
        break;
      case "oneRunnerPerVault":
        {
          const b = makeSandbox("o2b-sm-runner-", { withStore: false });
          sandbox = b;
          holdGateFor(b.vault, migrationSite(), "migrate-first");
          if (initial === "dead") crashGate("dies");
          context = { firstWasRunning: false, refused: false };
        }
        break;
      case "backupBeforeImport":
        {
          const b = makeSandbox("o2b-sm-backup-");
          sandbox = b;
          b.write(".open-second-brain/secrets/keyfile", "secret-bytes");
          b.write(".open-second-brain/secrets/other-key", "other-secret");
          b.write(
            "Brain/vault-id.json",
            `${JSON.stringify({ schema_version: 1, vault_id: "v".repeat(32), created_at: "2026-11-05T00:00:00Z" })}\n`,
          );
          b.write("Brain/inbox/2026-11-05-tabs.md", signalPage("sig-tabs"));
          context = { testRestored: false, verified: false, refused: false, tampered: false };
        }
        break;
      case "importOnce":
        {
          const b = makeSandbox("o2b-sm-import-");
          sandbox = b;
          b.write(TINY_LOG, logRow(1) + logRow(1));
          if (initial === "busy") {
            const now = new Date().toISOString();
            writeMigrationState(migrationDir(b.store()), {
              run_id: "migrate-busy",
              phase: "in-progress",
              started_at: now,
              updated_at: now,
              backed_up: false,
            });
            holdGateFor(b.vault, migrationSite(), "migrate-other");
          }
          context = { secondRefused: false };
        }
        break;
      case "laterMachineWaitsForCut":
        {
          const b = makeSandbox("o2b-sm-later-", { device: "dev-b" });
          sandbox = b;
          b.write(TINY_LOG, logRow(1));
          const writer = openStore({ root: b.storeRoot, device: "dev-a" });
          const record = appendRecord(writer, {
            partition: "shared",
            stream: "events",
            kind: "note",
            agent: "t",
            body: {
              text: "first-machine-record",
              // The mark of a migration whose completion has not arrived.
              ...(initial === "unfinished" ? { migrated: FIRST_MACHINE_MARK } : {}),
            },
          });
          const eventPath = join(b.storeRoot, "shared", ...record.rel.split("/"));
          let savedShard: string | null = null;
          if (initial === "missing") {
            savedShard = readFileSync(eventPath, "utf8");
            rmSync(eventPath, { force: true });
          }
          const complete = (): void => {
            appendRecord(writer, {
              partition: "shared",
              stream: MIGRATION_STREAM,
              kind: "migration-done",
              agent: "t",
              body: {
                authority: "human",
                vault_id: null,
                device: "dev-a",
                cuts: {
                  shared: {
                    cut: [{ shard: record.rel, count: 2, last: record.record.id }],
                    cut_hash: "hash",
                  },
                },
                imported: 1,
              },
            });
          };
          if (initial !== "unfinished") complete();
          context = { mode: null, eventPath, savedShard, lastId: record.record.id, complete };
        }
        break;
      case "removalAfterVerifiedCopy":
        {
          const b = makeSandbox("o2b-sm-gap-");
          sandbox = b;
          b.write("Brain/inbox/2026-11-05-gap.md", signalPage("sig-gap"));
          b.write("Brain/inbox/2026-11-05-gap2.md", signalPage("sig-gap2"));
          context = { removeCalled: false, refused: false };
        }
        break;
      case "removalWaitsForCohort":
        {
          const f = makeFleet(["dev-a"]);
          fleet = f;
          const a = f.machine("dev-a");
          a.use();
          runMigrationEntry(a.vault, defaultConfigPath());
          setSilenceDays(a, 0);
          const seen: string[] = [];
          const pendingDevices = (): string[] => legacyDevices(a.store(), seen);
          const initialPending = pendingDevices();
          if (initial === "one" && initialPending.length > 0) {
            retire(a, initialPending[0]!);
          } else if (initial === "none") {
            for (const device of initialPending) retire(a, device);
          }
          context = { seen, result: undefined, peers: 0, attemptPending: false };
        }
        break;
      case "nothingLeavesUnkept":
        {
          const f = makeFleet(["dev-a"]);
          fleet = f;
          const a = f.machine("dev-a");
          a.use();
          runMigrationEntry(a.vault, defaultConfigPath());
          retire(a, "dev-b");
          retire(a, "dev-c");
          if (initial === "one") {
            rmSync(join(a.vault, ".open-second-brain"), { recursive: true, force: true });
          }
          const roots = ["Brain", ".open-second-brain"].filter((r) => existsSync(join(a.vault, r)));
          context = { roots, removalAt: new Date("2026-11-08T10:00:00.000Z") };
        }
        break;
      case "lateLinesBeforeRemoval":
        {
          const f = makeFleet(["dev-a"]);
          fleet = f;
          const a = f.machine("dev-a");
          a.use();
          runMigrationEntry(a.vault, defaultConfigPath());
          retire(a, "dev-b");
          retire(a, "dev-c");
          if (initial !== "allPartitions") {
            const aside = join(f.parent, "private-aside");
            moveNeverHeld(a.storeRoot, aside);
          }
          context = { result: undefined };
        }
        break;
      case "lateLinesOnce":
        {
          const b = makeSandbox("o2b-sm-late-");
          sandbox = b;
          b.write(TINY_LOG, logRow(1));
          context = { initialRow: logRow(1) };
        }
        break;
      case "rollbackOnce":
        {
          const b = makeSandbox("o2b-sm-rb-once-");
          sandbox = b;
          b.write(TINY_LOG, logRow(1));
          runMigrationEntry(b.vault, b.configPath);
          if (initial === "busy") holdGateFor(b.vault, migrationSite(), "migrate-busy");
          context = {
            row1Baseline: countRowsInLog(b.vault, "row 1"),
            refused: false,
          };
        }
        break;
      case "rollbackRestoresWhole":
        {
          const b = makeSandbox("o2b-sm-rb-whole-");
          sandbox = b;
          b.write(TINY_LOG, logRow(1));
          runMigrationEntry(b.vault, b.configPath);
          const late = appendRecord(
            b.store(),
            {
              partition: "shared",
              stream: "log",
              kind: "log-event",
              agent: "t",
              body: {
                timestamp: new Date(Date.now() + 60_000).toISOString(),
                event_type: "note",
                body: { text: "replayed-late-line" },
              },
            },
            { now: () => Date.now() + 60_000 },
          );
          context = { lateId: late.record.id };
        }
        break;
      default:
        throw new Error(`no scenario for ${row}`);
    }
  };

  // The initial state is observed after the setup, like every later state.
  // A setup that throws removes what it made, so no later test meets its
  // sandbox environment or a gate it left held.
  const removeMade = (): void => {
    sandbox?.cleanup();
    sandbox = null;
    fleet?.cleanup();
    fleet = null;
  };
  try {
    setup();
  } catch (error) {
    removeMade();
    throw error;
  }
  const replay = {
    step(action: string, choice: string): void {
      switch (row) {
        case "gateHeld": {
          if (action === "crash") {
            crashGate(choice);
            return;
          }
          if (action !== "attempt" || choice !== "forceRelease") {
            throw new Error(`unexpected action ${action} ${choice}`);
          }
          const gate = readMigrationGate();
          const p = processTokens(gate);
          const running =
            p.present &&
            p.alive &&
            (gate?.started ?? "") !== "" &&
            processStartIdentity(gate!.pid) === gate!.started;
          context["lastAttemptRunning"] = running;
          try {
            const result = forceReleaseGate(migrationSite());
            context["refused"] = false;
            context["released"] = result.kind !== "none";
          } catch (error) {
            if (!(error instanceof MigrationGateBusyError)) throw error;
            context["refused"] = true;
            context["released"] = false;
          }
          return;
        }
        case "oneRunnerPerVault": {
          if (action === "crash") {
            crashGate(choice);
            return;
          }
          if (action !== "attempt") throw new Error(`unexpected action ${action} ${choice}`);
          const b = sandbox!;
          b.use();
          const gate = readMigrationGate();
          const p = processTokens(gate);
          const kind =
            gate === null
              ? "none"
              : gate.run_id.startsWith("migrate")
                ? "migrate"
                : gate.run_id.startsWith("rollback")
                  ? "rollback"
                  : "removeLegacy";
          const mayRun =
            p.present && p.alive && (p.gateStart === "" || p.procStart === p.gateStart);
          context["firstWasRunning"] = kind === "migrate" && mayRun;
          try {
            if (choice === "rollback") {
              holdGateFor(b.vault, migrationSite(), "rollback-second");
            } else {
              holdGateFor(b.vault, migrationSite(), "remove-legacy-second", {
                takeOver: (held) => held.startsWith(REMOVAL_RUN_PREFIX),
              });
            }
            context["refused"] = false;
          } catch (error) {
            if (!(error instanceof MigrationGateBusyError)) throw error;
            context["refused"] = true;
          }
          return;
        }
        case "backupBeforeImport": {
          const b = sandbox!;
          b.use();
          if (action === "deliver" && choice === "tamper") {
            // The modelled corruption happens inside the backup call, between
            // its copy and its test restore; the kept trace uses the clean side.
            throw new Error("a backup tamper has no separate durable step");
          }
          if (action === "attempt" && choice === "verifyBackup") {
            const store = b.store();
            const dir = migrationDir(store);
            mkdirSync(dir, { recursive: true });
            try {
              takeMigrationBackups(b.vault, migrationCatalogue(b.vault), dir, null, MIGRATION_HOST);
              context["verified"] = true;
              context["refused"] = false;
            } catch (error) {
              if (!(error instanceof MigrationBackupError)) throw error;
              context["verified"] = false;
              context["refused"] = true;
            }
            return;
          }
          if (action === "attempt" && choice === "importRecords") {
            const outcome = migrateStoreEntry(b.vault, b.configPath);
            if (outcome.mode !== "migration") throw new Error(`unexpected mode ${outcome.mode}`);
            return;
          }
          throw new Error(`unexpected action ${action} ${choice}`);
        }
        case "importOnce": {
          const b = sandbox!;
          b.use();
          if (action === "crash") {
            crashGate(choice);
            return;
          }
          if (action === "attempt" && choice === "runCrashA") {
            expectHookCrash(
              () =>
                runMigrationEntry(b.vault, b.configPath, {
                  importBatchItems: 1,
                  hooks: {
                    afterItemAppended: (n) => {
                      if (n >= 1) throw new Error(CRASH_AFTER_RECORD);
                    },
                  },
                }),
              CRASH_AFTER_RECORD,
            );
            return;
          }
          if (action === "attempt" && choice === "runCrashB") {
            expectHookCrash(
              () =>
                runMigrationEntry(b.vault, b.configPath, {
                  hooks: {
                    afterItemAppended: (n) => {
                      if (n >= 2) throw new Error(CRASH_AFTER_RECORD);
                    },
                  },
                }),
              CRASH_AFTER_RECORD,
            );
            return;
          }
          if (action === "attempt" && choice === "runClean") {
            runMigrationEntry(b.vault, b.configPath);
            return;
          }
          if (action === "attempt" && choice === "secondRun") {
            try {
              const outcome = migrateStoreEntry(b.vault, b.configPath, { resume: true });
              throw new Error(`the second runner was not refused (mode ${outcome.mode})`);
            } catch (error) {
              if (!(error instanceof MigrationGateBusyError)) throw error;
              context["secondRefused"] = true;
            }
            return;
          }
          if (action === "resume") {
            const outcome = migrateStoreEntry(b.vault, b.configPath, { resume: true });
            if (outcome.mode !== "migration") throw new Error(`unexpected mode ${outcome.mode}`);
            return;
          }
          throw new Error(`unexpected action ${action} ${choice}`);
        }
        case "laterMachineWaitsForCut": {
          const b = sandbox!;
          b.use();
          if (action === "attempt" && choice === "laterMigrate") {
            const outcome = migrateStoreEntry(b.vault, b.configPath);
            context["mode"] = outcome.mode;
            return;
          }
          if (action === "deliver") {
            // A repeat delivery writes the same shard bytes again.
            if (choice === "duplicate") {
              const saved = context["savedShard"];
              const target = String(context["eventPath"]);
              if (typeof saved === "string" && existsSync(target)) writeFileSync(target, saved);
              return;
            }
            if (choice === "last") {
              const saved = context["savedShard"];
              if (typeof saved === "string") {
                writeFileSync(String(context["eventPath"]), saved);
              }
              return;
            }
            if (choice === "completion") {
              (context["complete"] as () => void)();
              return;
            }
            if (choice !== "other") throw new Error(`unexpected deliver choice ${choice}`);
            const writer = openStore({ root: b.storeRoot, device: "dev-a" });
            appendRecord(writer, {
              partition: "shared",
              stream: "events",
              kind: "note",
              agent: "t",
              body: { text: "late-shard-record" },
            });
            return;
          }
          throw new Error(`unexpected action ${action} ${choice}`);
        }
        case "removalAfterVerifiedCopy": {
          const b = sandbox!;
          b.use();
          if (action === "attempt" && choice === "importRecords") {
            const interrupted = "the migration was interrupted before verification";
            try {
              migrateStoreEntry(b.vault, b.configPath, {
                hooks: {
                  beforeVerify: () => {
                    throw new Error(interrupted);
                  },
                },
              });
              throw new Error("the migration was expected to stop before verification");
            } catch (error) {
              if (!(error instanceof Error) || error.message !== interrupted) throw error;
            }
            return;
          }
          if (action === "deliver" && choice === "loseShard") {
            const events = join(b.storeRoot, "shared", "events");
            for (const file of filesUnder(events)) {
              if (file.endsWith(".jsonl")) writeFileSync(file, "");
            }
            return;
          }
          if (action === "attempt" && choice === "verifyImport") {
            const result = migrateStoreEntry(b.vault, b.configPath, { resume: true });
            if (result.mode !== "migration") throw new Error(`unexpected mode ${result.mode}`);
            context["refused"] = !result.ok && result.gaps.length > 0;
            return;
          }
          if (action === "attempt" && choice === "remove") {
            const result = removeLegacyEntry(b.vault, b.configPath);
            context["removeCalled"] = true;
            context["refused"] = !result.removed;
            return;
          }
          throw new Error(`unexpected action ${action} ${choice}`);
        }
        case "removalWaitsForCohort": {
          const a = fleet!.machine("dev-a");
          a.use();
          const seen = context["seen"] as string[];
          if (action === "deliver") {
            if (choice === "switchOne" || choice === "retireOne") {
              const pending = legacyDevices(a.store(), seen);
              const device = pending[0];
              if (device === undefined) throw new Error(`no pending device for ${choice}`);
              if (choice === "retireOne") {
                retire(a, device);
              } else {
                appendRecord(a.store(), {
                  partition: "shared",
                  stream: MIGRATION_STREAM,
                  kind: "device-switched",
                  agent: "t",
                  body: { authority: "human", vault_id: null, device },
                });
              }
            } else if (choice === "lateOne") {
              const peers = Number(context["peers"] ?? 0) + 1;
              const device = `dev-late-${peers}`;
              context["peers"] = peers;
              seen.push(device);
              a.write(
                `Brain/log/2026-11-05.${device}.jsonl`,
                JSON.stringify({
                  ts: "2026-11-05T10:00:00Z",
                  kind: "note",
                  payload: { text: `late ${device}` },
                  prev: null,
                  h: "0".repeat(64),
                }) + "\n",
              );
            } else {
              throw new Error(`unexpected action ${action} ${choice}`);
            }
            return;
          }
          if (action !== "attempt") throw new Error(`unexpected action ${action} ${choice}`);
          context["attemptPending"] = legacyDevices(a.store(), seen).length > 0;
          const result = removeLegacyEntry(a.vault, defaultConfigPath(), {
            force: choice === "removeForced",
          });
          context["result"] = result;
          return;
        }
        case "nothingLeavesUnkept": {
          const a = fleet!.machine("dev-a");
          a.use();
          const roots = context["roots"] as string[];
          const at = context["removalAt"] as Date;
          const archive = join(
            a.store().deviceStateDir,
            "legacy-archive",
            at.toISOString().replace(/[:.]/g, "-"),
          );
          if (action === "deliver" && choice === "collide") {
            blockDestination(archive, "destination-exists");
            return;
          }
          if (action === "deliver" && choice === "clear") {
            rmSync(join(archive, "Brain"), { force: true });
            rmSync(replacedOf(archive), { force: true });
            return;
          }
          if (action === "attempt" && choice === "remove") {
            try {
              removeLegacyEntry(a.vault, defaultConfigPath(), { now: at });
              throw new Error("the removal was expected to stop at the collision");
            } catch (error) {
              const code = (error as NodeJS.ErrnoException | null)?.code;
              if (
                code === undefined ||
                !MOVE_REFUSED_CODES.includes(code) ||
                (error as { message?: string }).message ===
                  "the removal was expected to stop at the collision"
              ) {
                throw error;
              }
            }
            return;
          }
          if (action === "attempt" && choice === "resume") {
            const result = removeLegacyEntry(a.vault, defaultConfigPath(), { now: at });
            if (!result.removed) throw new Error("the resumed removal did not finish");
            return;
          }
          throw new Error(`unexpected action ${action} ${choice} roots ${roots.join(",")}`);
        }
        case "lateLinesBeforeRemoval": {
          const a = fleet!.machine("dev-a");
          a.use();
          if (action === "deliver" && choice === "privatePage") {
            a.write(
              "Brain/inbox/2026-11-08-secret.md",
              "---\nid: sig-secret\ntopic: secret\nprinciple: secret\nvisibility: private\n---\nRaw.\n",
            );
            return;
          }
          if (action === "attempt" && choice === "remove") {
            const result = removeLegacyEntry(a.vault, defaultConfigPath());
            context["result"] = result;
            return;
          }
          throw new Error(`unexpected action ${action} ${choice}`);
        }
        case "lateLinesOnce": {
          const b = sandbox!;
          b.use();
          const path = join(b.vault, ...TINY_LOG.split("/"));
          if (action === "attempt" && choice === "firstImport") {
            const outcome = migrateStoreEntry(b.vault, b.configPath);
            if (outcome.mode !== "migration" || !outcome.ok) throw new Error("first import failed");
            return;
          }
          if (action === "deliver" && choice === "editAppend") {
            writeFileSync(path, logRow(1, "edited") + logRow(2));
            return;
          }
          if (action === "deliver" && choice === "append") {
            const existing = readFileSync(path, "utf8").trimEnd().split("\n");
            if (existing.length < 2) writeFileSync(path, existing.join("\n") + "\n" + logRow(2));
            return;
          }
          if (action === "deliver" && choice === "edit") {
            const existing = readFileSync(path, "utf8").trimEnd().split("\n");
            writeFileSync(
              path,
              [logRow(1, "edited"), ...(existing.length > 1 ? [logRow(2)] : [])].join(""),
            );
            return;
          }
          if (action === "attempt" && choice === "lateImport") {
            const result = autoTransitionEntry(b.store(), b.vault, {
              agent: "t",
              vaultId: null,
              trigger: "dream",
              now: () => Date.now(),
            });
            if (
              result.status !== "imported" &&
              !SETTLED_TRANSITION_STATUSES.includes(result.status)
            ) {
              throw new Error(`unexpected transition status ${result.status}`);
            }
            return;
          }
          throw new Error(`unexpected action ${action} ${choice}`);
        }
        case "rollbackOnce": {
          const b = sandbox!;
          b.use();
          if (action === "crash") {
            crashGate(choice);
            return;
          }
          if (action === "deliver" && choice === "late") {
            appendRecord(
              b.store(),
              {
                partition: "shared",
                stream: "log",
                kind: "log-event",
                agent: "t",
                body: {
                  timestamp: new Date(Date.now() + 60_000).toISOString(),
                  event_type: "note",
                  body: { text: "late-after-switch" },
                },
              },
              { now: () => Date.now() + 60_000 },
            );
            return;
          }
          if (action === "deliver" && choice === "lateAgain") {
            // A second delivery of the same record has no durable step of its
            // own: the model reaches it, the kept trace does not drive it.
            throw new Error("a second delivery of the late record has no separate durable step");
          }
          if (action === "attempt" && choice === "rollback") {
            try {
              rollbackEntry(b.vault, b.configPath);
              context["refused"] = false;
            } catch (error) {
              if (!(error instanceof MigrationGateBusyError)) throw error;
              context["refused"] = true;
            }
            return;
          }
          throw new Error(`unexpected action ${action} ${choice}`);
        }
        case "rollbackRestoresWhole": {
          const b = sandbox!;
          b.use();
          if (action === "attempt" && choice === "rollbackCrashAfterReplay") {
            expectHookCrash(
              () =>
                rollbackEntry(b.vault, b.configPath, {
                  hooks: {
                    afterReplayed: () => {
                      // After the late record is journaled, whatever ran before it.
                      if (rollbackJournalHas(b.storeRoot, "dev-a", String(context["lateId"]))) {
                        throw new Error(CRASH_AFTER_REPLAY);
                      }
                    },
                  },
                }),
              CRASH_AFTER_REPLAY,
            );
            return;
          }
          if (action === "attempt" && choice === "rollbackClean") {
            rollbackEntry(b.vault, b.configPath);
            return;
          }
          if (action === "resume") {
            rollbackEntry(b.vault, b.configPath);
            return;
          }
          throw new Error(`unexpected action ${action} ${choice}`);
        }
        default:
          throw new Error(`no scenario for ${row}`);
      }
    },
    observe(): Readonly<Record<string, Json>> {
      switch (row) {
        case "gateHeld": {
          const p = processTokens(readMigrationGate());
          return {
            gatePresent: p.present,
            holderPid: p.pid,
            holderStart: p.holderStart,
            procAlive: p.alive,
            procStart: p.procStart,
            lastAttemptRunning: context["lastAttemptRunning"] === true,
            lastAttemptRefused: context["refused"] === true,
            lastAttemptReleased: context["released"] === true,
          };
        }
        case "oneRunnerPerVault": {
          const gate = readMigrationGate();
          const p = processTokens(gate);
          const kind =
            gate === null
              ? "none"
              : gate.run_id.startsWith("migrate")
                ? "migrate"
                : gate.run_id.startsWith("rollback")
                  ? "rollback"
                  : "removeLegacy";
          const secondStarted = kind === "rollback" || kind === "removeLegacy";
          return {
            gatePresent: p.present,
            gateKind: kind,
            gateStart: p.gateStart,
            holderAlive: p.alive,
            holderStart: p.procStart,
            firstWasRunning: context["firstWasRunning"] === true,
            secondStarted,
            refused: context["refused"] === true,
          };
        }
        case "backupBeforeImport": {
          const b = sandbox!;
          const store = b.store();
          const root = join(migrationDir(store), "backup");
          const relativeToVault = (path: string): string =>
            path
              .slice(b.vault.length + 1)
              .split("\\")
              .join("/");
          const sourcePaths = existsSync(join(b.vault, ".open-second-brain", "secrets"))
            ? filesUnder(join(b.vault, ".open-second-brain", "secrets"))
                .map(relativeToVault)
                .concat(
                  existsSync(join(b.vault, "Brain", "vault-id.json"))
                    ? ["Brain/vault-id.json"]
                    : [],
                )
                .toSorted()
            : [];
          const emptyMap = (value: string): Record<string, string> => ({
            s1: value,
            s2: value,
            s3: value,
          });
          const sources: Record<string, string> = emptyMap("");
          const copies: Record<string, string> = emptyMap("");
          const manifestMap: Record<string, string> = emptyMap("");
          sourcePaths.slice(0, 3).forEach((_, index) => {
            sources[`s${index + 1}`] = `v${index + 1}`;
          });
          let surfaces = sourcePaths.length;
          let backupTaken = false;
          try {
            const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8")) as {
              files: Array<{ path: string; sha256: string }>;
            };
            const rows = manifest.files.toSorted((x, y) => x.path.localeCompare(y.path));
            surfaces = rows.length;
            backupTaken = true;
            rows.slice(0, 3).forEach((row, index) => {
              const key = `s${index + 1}`;
              const source = join(b.vault, ...row.path.split("/"));
              const sourceHash = existsSync(source) ? sha256(readFileSync(source)) : "";
              manifestMap[key] = sourceHash === row.sha256 ? `h${index + 1}` : "hx";
              const file = join(root, "files", ...row.path.split("/"));
              const intact = existsSync(file) && sha256(readFileSync(file)) === row.sha256;
              copies[key] = intact ? `v${index + 1}` : "tampered";
            });
          } catch {
            // no manifest yet
          }
          // The line that says the import begins is no part of the tree the model holds.
          const begun = b
            .records()
            .filter((r) => r.body["event_type"] === "store-migration-import").length;
          const records = countMigrated(b.storeRoot) - begun;
          return {
            surfaces,
            sources,
            copies,
            manifest: manifestMap,
            backupTaken,
            testRestored: backupTaken,
            verified: context["verified"] === true,
            refused: context["refused"] === true,
            imported: records > 0,
            records,
          };
        }
        case "importOnce": {
          const b = sandbox!;
          const recordsA = countMigrated(b.storeRoot, `${TINY_LOG}#1`);
          const recordsB = countMigrated(b.storeRoot, `${TINY_LOG}#2`);
          const rows = journalRowsOf(b.storeRoot);
          const journalA = rows.filter((r) => r.key === `${TINY_LOG}#1`).length;
          const journalB = rows.filter((r) => r.key === `${TINY_LOG}#2`).length;
          const state = readMigrationState(migrationDir(b.store()));
          const phase =
            state.kind === "state"
              ? state.state.phase
              : state.kind === "absent"
                ? "idle"
                : "in-progress";
          const p = processTokens(readMigrationGate());
          return {
            recordsA,
            recordsB,
            journalA,
            journalB,
            phase,
            gatePresent: p.present,
            gateAlive: p.alive,
            gateStart: p.gateStart,
            procStart: p.procStart,
            secondRefused: context["secondRefused"] === true,
          };
        }
        case "laterMachineWaitsForCut": {
          const b = sandbox!;
          const rows = b.records();
          const done = rows.find((r) => r.kind === "migration-done");
          let cutCount = 0;
          let cutLastId = "";
          if (done !== undefined) {
            const cuts = done.body["cuts"] as Record<
              string,
              { cut: Array<{ count: number; last: string }> }
            >;
            const entry = cuts["shared"]?.cut[0];
            cutCount = entry?.count ?? 0;
            cutLastId = entry?.last ?? "";
          }
          const shard = new Set<string>();
          for (const record of rows) {
            if (record.id === context["lastId"]) shard.add("last");
            else if (record.kind === "note") shard.add("other");
          }
          return {
            marks: rows.some((r) => r.device === "dev-a" && r.body["migrated"] !== undefined),
            completion: done !== undefined,
            cutCount,
            cutLast: cutLastId === "" ? "" : "last",
            shard: sorted(shard),
            waiting: context["mode"] === "waiting",
            laterWrote: countMigrated(b.storeRoot, TINY_LOG),
            switched: isDeviceSwitched(b.store(), "dev-b"),
          };
        }
        case "removalAfterVerifiedCopy": {
          const b = sandbox!;
          const rows = journalRowsOf(b.storeRoot);
          const storeIds = new Set(b.records().map((r) => r.id));
          const journaled = rows.filter((r) => r.key.startsWith("Brain/inbox/")).length;
          const stored = rows.filter(
            (r) => r.key.startsWith("Brain/inbox/") && r.ids.every((id) => storeIds.has(id)),
          ).length;
          const migration = readMigrationState(migrationDir(b.store()));
          return {
            legacyItems: filesUnder(join(b.vault, "Brain", "inbox")).length,
            journaled,
            stored,
            migrated: migration.kind !== "absent",
            switched: isDeviceSwitched(b.store(), "dev-a"),
            refused: context["refused"] === true,
            removeTried: context["removeCalled"] === true,
            removed: !existsSync(join(b.vault, "Brain")),
          };
        }
        case "removalWaitsForCohort": {
          const a = fleet!.machine("dev-a");
          const seen = context["seen"] as string[];
          const result = context["result"] as RemovalResult | undefined;
          const store = a.store();
          const cohort = cohortStatus(store, {
            legacy: legacyDevices(store, seen),
            ...legacyEvidenceInput(a.vault),
            now: new Date(),
          });
          const stateOf = (...states: ReadonlyArray<string>): string[] =>
            cohort.devices
              .filter((d) => states.includes(d.state))
              .map((d) => d.device)
              .toSorted();
          return {
            cohort: cohort.devices.map((d) => d.device).toSorted(),
            switched: stateOf("switched"),
            retired: stateOf("retired", "silent"),
            inFlight: cohortRecordsInFlight(a.vault, store, "dev-a").devices.toSorted(),
            forced:
              result !== undefined && "removed" in result && result.removed ? result.forced : false,
            removed: result?.removed === true,
            refused: result !== undefined && !result.removed,
            attemptPending: context["attemptPending"] === true,
          };
        }
        case "nothingLeavesUnkept": {
          const a = fleet!.machine("dev-a");
          const roots = context["roots"] as string[];
          const at = context["removalAt"] as Date;
          const archive = join(
            a.store().deviceStateDir,
            "legacy-archive",
            at.toISOString().replace(/[:.]/g, "-"),
          );
          const vaultRoots = roots.filter((r) => existsSync(join(a.vault, r)));
          const blocked = existsSync(replacedOf(archive)) ? "Brain" : "none";
          const archiveRoots = archivedRoots(a.vault, archive, roots).filter(
            (root) => !(root === "Brain" && blocked === "Brain"),
          );
          const journal = readRemovalInProgress(a.store()) !== null;
          const marker = readRemovalMarker(a.store(), a.vault) !== null;
          return {
            allRoots: sorted(roots),
            vaultRoots: sorted(vaultRoots),
            archiveRoots: sorted(archiveRoots),
            blocked,
            journal,
            marker,
            interrupted: journal && vaultRoots.length > 0 && !marker,
          };
        }
        case "lateLinesBeforeRemoval": {
          const a = fleet!.machine("dev-a");
          const result = context["result"] as RemovalResult | undefined;
          const refused = result !== undefined && !result.removed && result.reason === "held-back";
          const archiveRoot = join(a.store().deviceStateDir, "legacy-archive");
          const archivePaths = existsSync(archiveRoot) ? filesUnder(archiveRoot) : [];
          const secretPage = join("Brain", "inbox", "2026-11-08-secret.md");
          const archivePages = archivePaths.filter((path) => path.endsWith(secretPage)).length;
          const archived =
            existsSync(archiveRoot) &&
            readdirSync(archiveRoot).some((entry) => existsSync(join(archiveRoot, entry, "Brain")));
          return {
            hasPrivate: existsSync(join(a.storeRoot, "private")),
            vaultPages: privatePageCount(a.vault),
            archivePages,
            journal: readRemovalInProgress(a.store()) !== null,
            vaultIntact: existsSync(join(a.vault, "Brain")),
            archived,
            marker: readRemovalMarker(a.store(), a.vault) !== null,
            refused,
          };
        }
        case "lateLinesOnce": {
          const b = sandbox!;
          const path = join(b.vault, ...TINY_LOG.split("/"));
          const lines = readFileSync(path, "utf8").trimEnd().split("\n");
          const first = lines[0] ?? "";
          const line1 = first === String(context["initialRow"]).trimEnd() ? "v1" : "v2";
          const hasLine2 = lines.length > 1;
          const migrated = b.records().flatMap((record) => {
            const mark = migratedMark(record);
            if (mark === null || !mark.key.startsWith(TINY_LOG)) return [];
            return [{ key: mark.key, text: JSON.stringify(record.body) }];
          });
          const importedV1 = migrated.filter(
            (r) => r.key === `${TINY_LOG}#1` && r.text.includes("row 1"),
          ).length;
          const importedV2 = migrated.filter(
            (r) => r.key === `${TINY_LOG}#1` && r.text.includes("edited"),
          ).length;
          const imported2 = migrated.filter((r) => r.key === `${TINY_LOG}#2`).length;
          const files = readIncremental(b.storeRoot, b.vault);
          if (files === null) {
            return {
              line1,
              hasLine2,
              importedV1,
              importedV2,
              imported2,
              hasWatermark: false,
              knownLine1: "",
              knownLines: 0,
            };
          }
          const entry = Object.entries(files).find(([key]) =>
            key.split("\\").join("/").endsWith(TINY_LOG),
          )?.[1];
          if (entry === undefined) {
            return {
              line1,
              hasLine2,
              importedV1,
              importedV2,
              imported2,
              hasWatermark: false,
              knownLine1: "",
              knownLines: 0,
            };
          }
          const initialHash = sha256(String(context["initialRow"]));
          const currentBytes = readFileSync(path);
          const complete = currentBytes.subarray(0, currentBytes.lastIndexOf(0x0a) + 1);
          const knownLine1 =
            entry.lines === lines.length && entry.sha === sha256(complete)
              ? line1
              : entry.sha === initialHash
                ? "v1"
                : "other";
          return {
            line1,
            hasLine2,
            importedV1,
            importedV2,
            imported2,
            hasWatermark: true,
            knownLine1,
            knownLines: entry.lines,
          };
        }
        case "rollbackOnce": {
          const b = sandbox!;
          const records = b.records();
          const store = new Set<string>();
          if (records.some((r) => migratedMark(r)?.key?.startsWith(TINY_LOG))) store.add("r1");
          if (
            records.some(
              (r) => r.kind === "log-event" && JSON.stringify(r.body).includes("late-after-switch"),
            )
          ) {
            store.add("r2");
          }
          const backup = readMigrationBackup(migrationDir(b.store()));
          const snapshot = backup?.snapshot !== null && backup !== null ? ["r1"] : [];
          const writesR1 = Math.max(
            0,
            countRowsInLog(b.vault, "row 1") - Number(context["row1Baseline"] ?? 0),
          );
          const writesR2 = countRowsInLog(b.vault, "late-after-switch");
          const state = readMigrationState(migrationDir(b.store()));
          const rolledBack = state.kind === "state" && state.state.phase === "rolled-back";
          const p = processTokens(readMigrationGate());
          return {
            store: sorted(store),
            snapshot,
            writesR1,
            writesR2,
            switched: isDeviceSwitched(b.store(), "dev-a"),
            rolledBack,
            gatePresent: p.present,
            gateAlive: p.alive,
            gateStart: p.gateStart,
            procStart: p.procStart,
            refused: context["refused"] === true,
          };
        }
        case "rollbackRestoresWhole": {
          const b = sandbox!;
          const records = b.records();
          const lateInStore = records.some(
            (r) => r.kind === "log-event" && JSON.stringify(r.body).includes("replayed-late-line"),
          );
          const dir = migrationDir(b.store());
          const restoredState = existsSync(join(dir, ROLLBACK_STATE_FILE));
          const journalDone = rollbackJournalDone(b.storeRoot, "dev-a");
          return {
            switched: isDeviceSwitched(b.store(), "dev-a"),
            lateInStore,
            recordPresent: countRowsInLog(b.vault, "replayed-late-line") > 0,
            snapshotPresent: countRowsInLog(b.vault, "row 1") > 0,
            restoredState,
            journalDone,
          };
        }
        default:
          throw new Error(`no scenario for ${row}`);
      }
    },
    cleanup: removeMade,
  };
  return { ...replay, initial: replay.observe() as Readonly<Record<string, Json>> };
}

export function scenarioFor(trace: Trace): TraceScenario {
  return sandboxScenario(trace.row, trace.initial);
}

/** The host record the command line builds, exported for tests that inspect it. */
export const productionHost = MIGRATION_HOST;

/** Re-exported for property tests that build a synthetic switched store. */
export { appendRecord, initStore, isDeviceSwitched, MIGRATION_COHORT_KIND, MIGRATION_STREAM };
