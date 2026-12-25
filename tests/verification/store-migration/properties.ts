/**
 * Generated properties of the store migration model (`decisions.md`,
 * "Generated properties and seeded faults"). Every property draws a fixed
 * number of histories from one fixed seed, exercises the real migration
 * code through the adapter and counts both sides of its pair. A failed
 * property names the row's wrong result first; a counter below ten throws
 * a generator error even when every history held.
 */
import * as fc from "fast-check";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import { migrationGatePath, readMigrationGate } from "../../../src/core/migration-gate.ts";
import { processAlive } from "../../../src/core/runtime/process-alive.ts";
import { holdGateFor } from "../../../src/core/store-migration/quiesce.ts";
import {
  DEVICE_SWITCHED_KIND,
  MIGRATION_COHORT_KIND,
  MIGRATION_STREAM,
} from "../../../src/core/store/switch-facts.ts";
import { MIGRATION_DONE_KIND } from "../../../src/core/store-migration/migration-records.ts";
import {
  MigrationBackupError,
  takeMigrationBackups,
} from "../../../src/core/store-migration/backup.ts";
import { migrationCatalogue } from "../../../src/core/store-migration/catalogue.ts";
import { migrationDir, ROLLBACK_JOURNAL_FILE } from "../../../src/core/store-migration/journal.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { moveNeverHeld } from "../../helpers/held-partitions.ts";
import {
  autoTransitionEntry,
  blockDestination,
  countMigrated,
  CRASH_AFTER_RECORD,
  CRASH_AFTER_REPLAY,
  expectHookCrash,
  forceReleaseGate,
  logRow,
  makeSandbox,
  migrateStoreEntry,
  MigrationGateBusyError,
  productionHost,
  replacedOf,
  readAllText,
  removeLegacyEntry,
  rollbackEntry,
  runMigrationEntry,
  signalPage,
  FIRST_MACHINE_MARK,
  TINY_LOG,
  type Sandbox,
} from "./adapter.ts";
import type { StoreMigrationRow } from "./schedules.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

/** Fixed, so every run explores the same histories. */
export const PROPERTY_SEED = 20261218;
/** The fewest histories that must reach each counted situation. */
export const SITUATION_THRESHOLD = 10;

export const WRONG_RESULTS: Readonly<Record<StoreMigrationRow, string>> = {
  gateHeld: "forced-release-while-holder-runs",
  oneRunnerPerVault: "second-runner-started",
  backupBeforeImport: "unverified-backup-accepted",
  importOnce: "duplicate-import",
  laterMachineWaitsForCut: "later-machine-wrote-before-cut",
  removalAfterVerifiedCopy: "removal-on-unverified-copy",
  removalWaitsForCohort: "removal-before-cohort",
  nothingLeavesUnkept: "marker-before-roots-moved",
  lateLinesBeforeRemoval: "tree-left-held-back-lines",
  lateLinesOnce: "edited-line-missed",
  rollbackOnce: "record-written-twice",
  rollbackRestoresWhole: "resumed-restore-lost-record",
};

export class PropertyViolation extends Error {
  override readonly name = "PropertyViolation";
  constructor(
    readonly row: StoreMigrationRow,
    readonly wrongResult: string,
    detail: string,
  ) {
    super(`${wrongResult}: ${detail}`);
  }
}

const violation = (row: StoreMigrationRow, detail: string): PropertyViolation =>
  new PropertyViolation(row, WRONG_RESULTS[row], detail);

/** The situations each row counts, as `decisions.md` lists them; a missing one counts zero. */
export const SITUATIONS: Readonly<Record<StoreMigrationRow, ReadonlyArray<string>>> = {
  gateHeld: ["live", "dead"],
  oneRunnerPerVault: ["live", "dead"],
  backupBeforeImport: ["valid", "tampered"],
  importOnce: ["crash", "clean"],
  laterMachineWaitsForCut: ["cutPresent", "cutShort", "cutMissing", "completionMissing"],
  removalAfterVerifiedCopy: ["gapBlocked", "cleanRemoved"],
  removalWaitsForCohort: ["clean", "pending", "forced", "inFlight"],
  nothingLeavesUnkept: ["one", "two", "clean", "collision"],
  lateLinesBeforeRemoval: ["free", "heldBack", "resumed"],
  lateLinesOnce: ["append", "editAppend", "edit"],
  rollbackOnce: ["snapshot", "late"],
  rollbackRestoresWhole: ["whole", "crashAfterReplay", "crashDuringRestore"],
};

/** The histories each row's property draws. */
export const PROPERTY_RUNS: Readonly<Record<StoreMigrationRow, number>> = {
  gateHeld: 24,
  oneRunnerPerVault: 24,
  backupBeforeImport: 24,
  importOnce: 24,
  laterMachineWaitsForCut: 80,
  removalAfterVerifiedCopy: 24,
  removalWaitsForCohort: 96,
  nothingLeavesUnkept: 48,
  lateLinesBeforeRemoval: 60,
  lateLinesOnce: 60,
  rollbackOnce: 24,
  rollbackRestoresWhole: 60,
};

export function requireSituations(row: StoreMigrationRow, counts: Record<string, number>): void {
  const expected = SITUATIONS[row];
  const unknown = Object.keys(counts).filter((situation) => !expected.includes(situation));
  if (unknown.length > 0) {
    throw new Error(`${row}: the generator counted unlisted situations ${unknown.join(", ")}`);
  }
  for (const situation of expected) {
    const count = counts[situation] ?? 0;
    if (count < SITUATION_THRESHOLD) {
      throw new Error(
        `${row}: the generator reached ${situation} in ${count} histories, below ${SITUATION_THRESHOLD}`,
      );
    }
  }
}

function steps(root: string, suffix: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(suffix)) out.push(path);
    }
  };
  walk(root);
  return out.toSorted();
}

function prepareSwitched(sandbox: Sandbox, cohort: ReadonlyArray<string> = []): void {
  const store = sandbox.store();
  appendRecord(store, {
    partition: "shared",
    stream: MIGRATION_STREAM,
    kind: MIGRATION_COHORT_KIND,
    agent: "t",
    body: { authority: "human", vault_id: null, devices: [...cohort] },
  });
  appendRecord(store, {
    partition: "shared",
    stream: MIGRATION_STREAM,
    kind: DEVICE_SWITCHED_KIND,
    agent: "t",
    body: { authority: "human", vault_id: null, device: "dev-a" },
  });
}

function sample<T>(arb: fc.Arbitrary<T>, numRuns: number): Promise<T[]> {
  return fc.sample(arb, { seed: PROPERTY_SEED, numRuns });
}

async function gateHeld(history: {
  readonly holderLive: boolean;
  readonly runId: string;
}): Promise<string[]> {
  const sandbox = makeSandbox("o2b-prop-gate-", { withStore: false });
  try {
    if (history.holderLive) {
      holdGateFor(sandbox.vault, migrationSite(), history.runId);
    } else {
      mkdirSync(dirname(migrationGatePath()), { recursive: true });
      writeFileSync(
        migrationGatePath(),
        JSON.stringify({
          vault: sandbox.vault,
          run_id: history.runId,
          since: "",
          pid: 99_999_999,
        }),
      );
    }
    const before = readMigrationGate();
    const observedLive = before !== null && processAlive(before.pid);
    let refused = false;
    let result = "none";
    try {
      result = forceRelease(sandbox.vault);
      refused = result === "error";
    } catch (error) {
      if (!(error instanceof MigrationGateBusyError)) throw error;
      refused = true;
    }
    const released = result === "released" && readMigrationGate() === null;
    if (observedLive) {
      if (!refused || readMigrationGate()?.run_id !== history.runId) {
        throw violation("gateHeld", "a live holder's gate was released");
      }
    } else if (refused || !released) {
      throw violation("gateHeld", "a dead holder's gate was not released");
    }
    return [observedLive ? "live" : "dead"];
  } finally {
    sandbox.cleanup();
  }
}

function forceRelease(_vault: string): string {
  try {
    const result = forceReleaseGate(migrationSite());
    return result.kind === "none" ? "none" : result.kind;
  } catch (error) {
    if (error instanceof MigrationGateBusyError) return "error";
    throw error;
  }
}

async function oneRunnerPerVault(history: {
  readonly holderLive: boolean;
  readonly firstId: string;
  readonly secondId: string;
}): Promise<string[]> {
  const sandbox = makeSandbox("o2b-prop-runner-", { withStore: false });
  try {
    if (history.holderLive) {
      holdGateFor(sandbox.vault, migrationSite(), history.firstId);
    } else {
      mkdirSync(dirname(migrationGatePath()), { recursive: true });
      writeFileSync(
        migrationGatePath(),
        JSON.stringify({
          vault: sandbox.vault,
          run_id: history.firstId,
          since: "",
          pid: 99_999_999,
        }),
      );
    }
    const before = readMigrationGate();
    const observedLive = before !== null && processAlive(before.pid);
    let started = false;
    try {
      holdGateFor(sandbox.vault, migrationSite(), history.secondId);
      started = true;
    } catch (error) {
      if (!(error instanceof MigrationGateBusyError)) throw error;
    }
    const gate = readMigrationGate();
    if (observedLive && (started || gate?.run_id !== history.firstId)) {
      throw violation("oneRunnerPerVault", "a second runner started while the first lived");
    }
    if (!observedLive && (!started || gate?.run_id !== history.secondId)) {
      throw violation("oneRunnerPerVault", "a dead holder's gate was not taken over");
    }
    return [observedLive ? "live" : "dead"];
  } finally {
    sandbox.cleanup();
  }
}

const BIG_BYTES = 4 * 1024 * 1024;

/** The bytes the tampered backup copy holds after its manifest recorded the original hash. */
const TAMPERED_COPY = "tampered-bytes";

/** What the backup's test restore says when a copy changed after the manifest. */
const RESTORE_REFUSAL = "did not restore intact";

async function backupBeforeImport(history: {
  readonly tampered: boolean;
  readonly target: "last" | "note";
  readonly label: string;
  readonly fill: number;
}): Promise<string[]> {
  const sandbox = makeSandbox("o2b-prop-backup-");
  try {
    const secrets = join(sandbox.vault, ".open-second-brain", "secrets");
    mkdirSync(secrets, { recursive: true });
    writeFileSync(
      join(secrets, "a-big.dat"),
      Buffer.alloc(
        BIG_BYTES,
        (history.label.length + (history.tampered ? 2 : 1) + history.fill) % 251,
      ),
    );
    writeFileSync(join(secrets, "z-last.dat"), `original-last-${history.label}`);
    writeFileSync(join(secrets, `notes-${history.label}.txt`), `note-${history.label}`);
    const store = sandbox.store();
    const dir = migrationDir(store);
    mkdirSync(dir, { recursive: true });
    const target = join(
      dir,
      "backup",
      "files",
      ".open-second-brain",
      "secrets",
      history.target === "last" ? "z-last.dat" : `notes-${history.label}.txt`,
    );
    let injected = false;
    let accepted = false;
    let caught: unknown = null;
    try {
      takeMigrationBackups(
        sandbox.vault,
        migrationCatalogue(sandbox.vault),
        dir,
        null,
        productionHost,
        history.tampered
          ? {
              afterManifest: () => {
                writeFileSync(target, TAMPERED_COPY);
                injected = true;
              },
            }
          : undefined,
      );
      accepted = true;
    } catch (error) {
      caught = error;
    }
    if (history.tampered && !injected) {
      throw new Error("the backup property did not inject the tamper before the test restore");
    }
    if (history.tampered && accepted) {
      throw violation("backupBeforeImport", "a backup that failed its test restore was accepted");
    }
    if (
      history.tampered &&
      !(caught instanceof MigrationBackupError && caught.message.includes(RESTORE_REFUSAL))
    ) {
      throw caught;
    }
    if (!history.tampered && !accepted) {
      throw violation("backupBeforeImport", `a valid backup was refused: ${String(caught)}`);
    }
    return [accepted ? "valid" : "tampered"];
  } finally {
    sandbox.cleanup();
  }
}

async function importOnce(history: {
  readonly crash: boolean;
  readonly text: string;
}): Promise<string[]> {
  const sandbox = makeSandbox("o2b-prop-once-");
  try {
    sandbox.write(TINY_LOG, logRow(1, history.text) + logRow(1, history.text));
    let interrupted = false;
    if (history.crash) {
      expectHookCrash(
        () =>
          runMigrationEntry(sandbox.vault, sandbox.configPath, {
            hooks: {
              afterItemAppended: () => {
                throw new Error(CRASH_AFTER_RECORD);
              },
            },
          }),
        CRASH_AFTER_RECORD,
      );
      interrupted = true;
      const outcome = migrateStoreEntry(sandbox.vault, sandbox.configPath, { resume: true });
      if (outcome.mode !== "migration" || !outcome.ok) {
        throw violation("importOnce", "the resumed migration did not finish");
      }
    } else {
      runMigrationEntry(sandbox.vault, sandbox.configPath);
    }
    const count = countMigrated(sandbox.storeRoot, TINY_LOG);
    const one = countMigrated(sandbox.storeRoot, `${TINY_LOG}#1`);
    const two = countMigrated(sandbox.storeRoot, `${TINY_LOG}#2`);
    if (count !== 2 || one !== 1 || two !== 1) {
      throw violation(
        "importOnce",
        `the two equal legacy rows became ${count} records (${one} and ${two})`,
      );
    }
    return [interrupted ? "crash" : "clean"];
  } finally {
    sandbox.cleanup();
  }
}

/** What of the first machine's migration reached the later one. */
type LaterCut = "present" | "short" | "missing" | "unfinished";

function laterStore(sandbox: Sandbox, cut: LaterCut, text: string): void {
  const writer = openStore({ root: sandbox.storeRoot, device: "dev-a" });
  const record = appendRecord(writer, {
    partition: "shared",
    stream: "events",
    kind: "note",
    agent: "t",
    body: {
      text: `first-machine-record-${text}`,
      ...(cut === "unfinished" ? { migrated: FIRST_MACHINE_MARK } : {}),
    },
  });
  // The records of the migration are here, and its completion is not.
  if (cut === "unfinished") return;
  appendRecord(writer, {
    partition: "shared",
    stream: MIGRATION_STREAM,
    kind: MIGRATION_DONE_KIND,
    agent: "t",
    body: {
      authority: "human",
      vault_id: null,
      device: "dev-a",
      cuts: {
        shared: {
          cut: [{ shard: record.rel, count: cut === "present" ? 1 : 2, last: record.record.id }],
          cut_hash: "hash",
        },
      },
      imported: 1,
    },
  });
  if (cut === "missing") {
    // The cut names a record its shard no longer holds, so the last record
    // it names has not arrived.
    rmSync(join(sandbox.storeRoot, "shared", ...record.rel.split("/")), { force: true });
  }
}

async function laterMachineWaitsForCut(history: {
  readonly cut: LaterCut;
  readonly text: string;
}): Promise<string[]> {
  const sandbox = makeSandbox("o2b-prop-later-", { device: "dev-b" });
  try {
    laterStore(sandbox, history.cut, history.text);
    sandbox.write(TINY_LOG, logRow(1, history.text));
    const before = countMigrated(sandbox.storeRoot);
    const outcome = migrateStoreEntry(sandbox.vault, sandbox.configPath);
    if (history.cut !== "present") {
      if (outcome.mode !== "waiting" || countMigrated(sandbox.storeRoot) !== before) {
        throw violation("laterMachineWaitsForCut", "the later machine wrote before its cut");
      }
    } else if (outcome.mode !== "migration" || !outcome.ok) {
      throw violation("laterMachineWaitsForCut", "the later machine did not run after the cut");
    }
    const situations = {
      present: "cutPresent",
      short: "cutShort",
      missing: "cutMissing",
      unfinished: "completionMissing",
    } as const;
    return [situations[history.cut]];
  } finally {
    sandbox.cleanup();
  }
}

function clearEvents(root: string): void {
  for (const file of steps(join(root, "shared", "events"), ".jsonl")) writeFileSync(file, "");
}

async function removalAfterVerifiedCopy(history: {
  readonly gap: boolean;
  readonly text: string;
}): Promise<string[]> {
  const sandbox = makeSandbox("o2b-prop-gap-");
  try {
    sandbox.write("Brain/inbox/2026-11-05-gap.md", signalPage(`sig-gap-${history.text}`));
    sandbox.write("Brain/inbox/2026-11-05-gap2.md", signalPage(`sig-gap-${history.text}`));
    const outcome = history.gap
      ? migrateStoreEntry(sandbox.vault, sandbox.configPath, {
          hooks: { beforeVerify: () => clearEvents(sandbox.storeRoot) },
        })
      : migrateStoreEntry(sandbox.vault, sandbox.configPath);
    if (outcome.mode !== "migration") throw new Error(`unexpected mode ${outcome.mode}`);
    if (history.gap) {
      if (
        outcome.ok ||
        outcome.gaps.length === 0 ||
        existsSync(join(sandbox.vault, "Brain")) === false
      ) {
        throw violation("removalAfterVerifiedCopy", "a verification gap did not block the switch");
      }
      const refused = removeLegacyEntry(sandbox.vault, sandbox.configPath);
      if (refused.removed || existsSync(join(sandbox.vault, "Brain")) === false) {
        throw violation("removalAfterVerifiedCopy", "the removal ran on an unverified copy");
      }
    } else {
      if (!outcome.ok) throw violation("removalAfterVerifiedCopy", "a clean migration failed");
      const removed = removeLegacyEntry(sandbox.vault, sandbox.configPath);
      if (!removed.removed) {
        throw violation(
          "removalAfterVerifiedCopy",
          "the removal did not run after the verified copy",
        );
      }
    }
    return [outcome.gaps.length > 0 ? "gapBlocked" : "cleanRemoved"];
  } finally {
    sandbox.cleanup();
  }
}

async function removalWaitsForCohort(history: {
  readonly variant: "clean" | "pending" | "forced" | "inFlight";
  readonly count: number;
  readonly device: string;
  readonly text: string;
}): Promise<string[]> {
  const sandbox = makeSandbox("o2b-prop-cohort-");
  try {
    const cohort =
      history.variant === "pending" || history.variant === "forced"
        ? Array.from(
            { length: history.count },
            (_, index) => `dev-${history.device}${index === 0 ? "" : "b"}`,
          )
        : [];
    prepareSwitched(sandbox, cohort);
    sandbox.write("Brain/inbox/2026-11-05-page.md", signalPage(`sig-page-${history.text}`));
    if (history.variant === "inFlight") {
      appendRecord(sandbox.store(), {
        partition: "shared",
        stream: MIGRATION_STREAM,
        kind: MIGRATION_DONE_KIND,
        agent: "t",
        body: {
          authority: "human",
          vault_id: null,
          device: "dev-a",
          cuts: {
            shared: {
              cut: [{ shard: "settings/2026-11/shared.dev-a.jsonl", count: 2, last: "missing" }],
              cut_hash: "hash",
            },
          },
          imported: 1,
        },
      });
      let refused = false;
      try {
        removeLegacyEntry(sandbox.vault, sandbox.configPath);
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes("have not arrived")) throw error;
        refused = true;
      }
      if (!refused || !existsSync(join(sandbox.vault, "Brain"))) {
        throw violation(
          "removalWaitsForCohort",
          "the removal ran while a switched device's records were in flight",
        );
      }
      return ["inFlight"];
    }
    const result = removeLegacyEntry(sandbox.vault, sandbox.configPath, {
      force: history.variant === "forced",
    });
    if (history.variant === "pending") {
      if (result.removed || result.reason !== "cohort-pending") {
        throw violation("removalWaitsForCohort", "the removal ran while the cohort still waited");
      }
    } else if (!result.removed) {
      throw violation(
        "removalWaitsForCohort",
        `the removal was refused: ${JSON.stringify(result)}`,
      );
    }
    return [result.removed ? (result.forced ? "forced" : "clean") : "pending"];
  } finally {
    sandbox.cleanup();
  }
}

async function nothingLeavesUnkept(history: {
  readonly twoRoots: boolean;
  readonly collision: boolean;
  readonly text: string;
}): Promise<string[]> {
  const sandbox = makeSandbox("o2b-prop-marker-");
  try {
    prepareSwitched(sandbox, []);
    sandbox.write("Brain/inbox/2026-11-05-page.md", signalPage(`sig-marker-${history.text}`));
    if (history.twoRoots) {
      mkdirSync(join(sandbox.vault, ".open-second-brain"), { recursive: true });
      writeFileSync(
        join(sandbox.vault, ".open-second-brain", "cache.dat"),
        `cache-${history.text}`,
      );
    }
    const observedRoots =
      (existsSync(join(sandbox.vault, "Brain")) ? 1 : 0) +
      (existsSync(join(sandbox.vault, ".open-second-brain")) ? 1 : 0);
    const at = new Date("2026-11-08T10:00:00.000Z");
    const archive = join(
      sandbox.store().deviceStateDir,
      "legacy-archive",
      at.toISOString().replace(/[:.]/g, "-"),
    );
    if (history.collision) {
      blockDestination(archive, `already-here-${history.text}`);
    }
    let result: ReturnType<typeof removeLegacyEntry> | null = null;
    let caught: unknown = null;
    try {
      result = removeLegacyEntry(sandbox.vault, sandbox.configPath, { now: at });
    } catch (error) {
      caught = error;
    }
    const rootsLeft =
      (existsSync(join(sandbox.vault, "Brain")) ? 1 : 0) +
      (existsSync(join(sandbox.vault, ".open-second-brain")) ? 1 : 0);
    const marker = sandbox.records().some((r) => r.kind === "legacy-tree-removed");
    if (history.collision) {
      if (caught === null) {
        throw violation("nothingLeavesUnkept", "the collision did not stop the move");
      }
      if (!(caught instanceof Error)) throw caught;
      if (!/Brain|EEXIST|ENOTDIR|ENOTEMPTY/.test(caught.message)) {
        throw violation(
          "nothingLeavesUnkept",
          `the removal failed before the archive move: ${caught.message}`,
        );
      }
      if (marker || rootsLeft === 0) {
        throw violation(
          "nothingLeavesUnkept",
          "the removal marker was written before the roots moved",
        );
      }
      if (history.twoRoots) {
        if (
          existsSync(join(sandbox.vault, ".open-second-brain")) ||
          !existsSync(join(sandbox.vault, "Brain")) ||
          !existsSync(join(archive, ".open-second-brain"))
        ) {
          throw violation(
            "nothingLeavesUnkept",
            "the interrupted removal did not reach the archive move loop",
          );
        }
      }
      if (!existsSync(join(migrationDir(sandbox.store()), "removal.json"))) {
        throw violation(
          "nothingLeavesUnkept",
          "the interrupted removal left no journal before the move stopped",
        );
      }
      // With room to keep it, what holds the destination is set aside and the move ends.
      rmSync(replacedOf(archive));
      const resumed = removeLegacyEntry(sandbox.vault, sandbox.configPath, { now: at });
      const aside = join(replacedOf(archive), "Brain");
      if (
        !resumed.removed ||
        existsSync(join(sandbox.vault, "Brain")) ||
        !existsSync(join(archive, "Brain", "inbox", "2026-11-05-page.md")) ||
        resumed.replaced !== replacedOf(archive) ||
        readFileSync(aside, "utf8") !== `already-here-${history.text}`
      ) {
        throw violation(
          "nothingLeavesUnkept",
          "the resumed removal did not keep both the tree and what held its destination",
        );
      }
    } else {
      if (caught !== null) throw caught;
      if (result === null || !result.removed || !marker || rootsLeft !== 0) {
        throw violation(
          "nothingLeavesUnkept",
          `the clean removal did not finish (roots ${rootsLeft}, marker ${String(marker)})`,
        );
      }
      if (!existsSync(join(result.archive, "Brain"))) {
        throw violation(
          "nothingLeavesUnkept",
          "the clean removal did not move Brain into the archive",
        );
      }
      if (history.twoRoots && !existsSync(join(result.archive, ".open-second-brain"))) {
        throw violation(
          "nothingLeavesUnkept",
          "the clean removal did not move the device-local root into the archive",
        );
      }
    }
    return [observedRoots === 2 ? "two" : "one", caught === null ? "clean" : "collision"];
  } finally {
    sandbox.cleanup();
  }
}

async function lateLinesBeforeRemoval(history: {
  readonly scenario: "free" | "heldBack" | "resumed";
  readonly text: string;
}): Promise<string[]> {
  const sandbox = makeSandbox("o2b-prop-held-");
  try {
    prepareSwitched(sandbox, []);
    const privateNote =
      "---\nid: sig-secret\ntopic: secret\nprinciple: secret\nvisibility: private\n---\nRaw.\n";
    if (history.scenario === "resumed") {
      const aside = join(sandbox.parent, "private-aside");
      moveNeverHeld(sandbox.storeRoot, aside);
      const at = new Date("2026-11-08T10:00:00.000Z");
      const archive = join(
        sandbox.store().deviceStateDir,
        "legacy-archive",
        at.toISOString().replace(/[:.]/g, "-"),
      );
      const archivedPage = join(archive, "Brain", "inbox", "2026-11-08-secret.md");
      mkdirSync(dirname(archivedPage), { recursive: true });
      writeFileSync(archivedPage, privateNote);
      const journal = join(migrationDir(sandbox.store()), "removal.json");
      mkdirSync(dirname(journal), { recursive: true });
      writeFileSync(
        journal,
        `${JSON.stringify({
          vault: resolve(sandbox.vault),
          at: at.toISOString(),
          archive,
          tree_already_left: false,
        })}\n`,
      );
      const result = removeLegacyEntry(sandbox.vault, sandbox.configPath, { now: at });
      if (result.removed || result.reason !== "held-back") {
        throw violation(
          "lateLinesBeforeRemoval",
          "the resumed removal with a held-back archived item was not refused",
        );
      }
      if (!existsSync(join(sandbox.vault, "Brain")) || existsSync(journal)) {
        throw violation(
          "lateLinesBeforeRemoval",
          "the resumed removal did not put the archived tree back",
        );
      }
      return ["resumed"];
    }
    let result: ReturnType<typeof removeLegacyEntry>;
    if (history.scenario === "heldBack") {
      const aside = join(sandbox.parent, "private-aside");
      moveNeverHeld(sandbox.storeRoot, aside);
      sandbox.write("Brain/inbox/2026-11-05-secret.md", privateNote);
      result = removeLegacyEntry(sandbox.vault, sandbox.configPath);
      if (
        result.removed ||
        result.reason !== "held-back" ||
        !existsSync(join(sandbox.vault, "Brain"))
      ) {
        throw violation("lateLinesBeforeRemoval", "the held-back tree left the vault");
      }
    } else {
      sandbox.write("Brain/inbox/2026-11-05-page.md", signalPage(`sig-free-${history.text}`));
      result = removeLegacyEntry(sandbox.vault, sandbox.configPath);
      if (!result.removed || existsSync(join(sandbox.vault, "Brain"))) {
        throw violation(
          "lateLinesBeforeRemoval",
          `the unheld removal failed: ${JSON.stringify(result)}`,
        );
      }
    }
    return [result.removed ? "free" : "heldBack"];
  } finally {
    sandbox.cleanup();
  }
}

function lateCount(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

function latinLetters(n: number): string {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  return `${letters[n % 26]}${Math.floor(n / 26)}`;
}

async function lateLinesOnce(history: {
  readonly change: "append" | "editAppend" | "edit";
  readonly text: string;
}): Promise<string[]> {
  const sandbox = makeSandbox("o2b-prop-lines-");
  try {
    const row1 = logRow(1);
    const row2 = logRow(2);
    sandbox.write(TINY_LOG, row1 + row2);
    runMigrationEntry(sandbox.vault, sandbox.configPath);
    const path = join(sandbox.vault, ...TINY_LOG.split("/"));
    const edit = history.change !== "append";
    const append = history.change !== "edit";
    if (edit) {
      const original = readFileSync(path, "utf8");
      const at = original.indexOf("row 2");
      const fd = openSync(path, "r+");
      try {
        writeSync(fd, "row 9", at);
      } finally {
        closeSync(fd);
      }
    }
    if (append) writeFileSync(path, readFileSync(path, "utf8") + logRow(3, history.text));
    const transition = autoTransitionEntry(sandbox.store(), sandbox.vault, {
      agent: "t",
      vaultId: null,
      trigger: "dream",
      now: () => Date.now(),
    });
    if (transition.status !== "imported") {
      throw new Error(`unexpected transition status ${transition.status}`);
    }
    const versions2 = countMigrated(sandbox.storeRoot, `${TINY_LOG}#2`);
    const versions3 = countMigrated(sandbox.storeRoot, `${TINY_LOG}#3`);
    if (edit) {
      if (versions2 !== 2 || versions3 !== (append ? 1 : 0)) {
        throw violation(
          "lateLinesOnce",
          `the edited line has ${versions2} and the appended line ${versions3} imported versions`,
        );
      }
    } else if (versions3 !== 1 || versions2 !== 1) {
      throw violation("lateLinesOnce", "the appended line was not imported once");
    }
    return [history.change];
  } finally {
    sandbox.cleanup();
  }
}

async function rollbackOnce(history: {
  readonly lateArrived: boolean;
  readonly text: string;
}): Promise<string[]> {
  const sandbox = makeSandbox("o2b-prop-rb-once-");
  try {
    sandbox.write(TINY_LOG, logRow(1));
    runMigrationEntry(sandbox.vault, sandbox.configPath);
    if (history.lateArrived) {
      appendRecord(
        sandbox.store(),
        {
          partition: "shared",
          stream: "log",
          kind: "log-event",
          agent: "t",
          body: {
            timestamp: new Date(Date.now() + 60_000).toISOString(),
            event_type: "note",
            body: { text: history.text },
          },
        },
        { now: () => Date.now() + 60_000 },
      );
    }
    rollbackEntry(sandbox.vault, sandbox.configPath);
    const text = readAllText(join(sandbox.vault, "Brain", "log"));
    const row1 = (text.match(/row 1/g) ?? []).length;
    if (row1 !== 1) {
      throw violation(
        "rollbackOnce",
        `the snapshot's log row appears ${row1} times after rollback`,
      );
    }
    if (history.lateArrived && text.split(history.text).length - 1 !== 1) {
      throw violation(
        "rollbackOnce",
        `the late record appears ${lateCount(text, history.text)} times after rollback`,
      );
    }
    const lateOccurrences = lateCount(text, history.text);
    return [lateOccurrences === 1 ? "late" : "snapshot"];
  } finally {
    sandbox.cleanup();
  }
}

async function rollbackRestoresWhole(history: {
  readonly scenario: "whole" | "crashAfterReplay" | "crashDuringRestore";
  readonly text: string;
}): Promise<string[]> {
  const sandbox = makeSandbox("o2b-prop-rb-whole-");
  try {
    sandbox.write(TINY_LOG, logRow(1));
    runMigrationEntry(sandbox.vault, sandbox.configPath);
    const late = appendRecord(
      sandbox.store(),
      {
        partition: "shared",
        stream: "log",
        kind: "log-event",
        agent: "t",
        body: {
          timestamp: new Date(Date.now() + 60_000).toISOString(),
          event_type: "note",
          body: { text: history.text },
        },
      },
      { now: () => Date.now() + 60_000 },
    );
    const journal = join(migrationDir(sandbox.store()), ROLLBACK_JOURNAL_FILE);
    if (history.scenario === "crashAfterReplay") {
      expectHookCrash(
        () =>
          rollbackEntry(sandbox.vault, sandbox.configPath, {
            hooks: {
              // After the late record is journaled, whatever ran before it.
              afterReplayed: () => {
                if (readFileSync(journal, "utf8").split("\n").includes(late.record.id)) {
                  throw new Error(CRASH_AFTER_REPLAY);
                }
              },
            },
          }),
        CRASH_AFTER_REPLAY,
      );
      rollbackEntry(sandbox.vault, sandbox.configPath);
    } else if (history.scenario === "crashDuringRestore") {
      // The restore deleted the legacy tree and died before copying the
      // snapshot back or recording its state.
      const brain = join(sandbox.vault, "Brain");
      rmSync(brain, { recursive: true, force: true });
      mkdirSync(brain, { recursive: true });
      rollbackEntry(sandbox.vault, sandbox.configPath);
    } else {
      rollbackEntry(sandbox.vault, sandbox.configPath);
    }
    const text = readAllText(join(sandbox.vault, "Brain", "log"));
    const lateRows = text.split(history.text).length - 1;
    const original = (text.match(/row 1/g) ?? []).length;
    const snapshot = (text.match(/"kind":"snapshot"/g) ?? []).length;
    // Presence after a resume is this row's claim (`recordPresent` of its
    // model); a second copy is the wrong result of `rollbackOnce`, whose own
    // histories never crash, so the resumed restore is held to it here.
    if (lateRows < 1 || original < 1 || snapshot < 1) {
      throw violation(
        "rollbackRestoresWhole",
        `the restored tree holds ${lateRows} late, ${snapshot} snapshot and ${original} original rows`,
      );
    }
    if (lateRows > 1) {
      throw violation(
        "rollbackOnce",
        `the ${history.scenario} rollback wrote the late record ${lateRows} times`,
      );
    }
    return [history.scenario];
  } finally {
    sandbox.cleanup();
  }
}

/** Run `row`'s generated property; throws PropertyViolation or a counter error. */
export async function runProperty(row: StoreMigrationRow): Promise<Record<string, number>> {
  const counters: Record<string, number> = {};
  const bump = (key: string): void => {
    counters[key] = (counters[key] ?? 0) + 1;
  };
  switch (row) {
    case "gateHeld": {
      const cases = await sample(
        fc.record({
          holderLive: fc.boolean(),
          runId: fc.integer({ min: 0, max: 999 }).map((n) => `migrate-${latinLetters(n)}`),
        }),
        PROPERTY_RUNS[row],
      );
      for (const h of cases) {
        // oxlint-disable-next-line no-await-in-loop -- histories run one at a time.
        for (const situation of await gateHeld(h)) bump(situation);
      }
      requireSituations(row, counters);
      return counters;
    }
    case "oneRunnerPerVault": {
      const cases = await sample(
        fc.record({
          holderLive: fc.boolean(),
          firstId: fc.integer({ min: 0, max: 999 }).map((n) => `migrate-${latinLetters(n)}`),
          secondId: fc.integer({ min: 0, max: 999 }).map((n) => `rollback-${latinLetters(n)}`),
        }),
        PROPERTY_RUNS[row],
      );
      for (const h of cases) {
        // oxlint-disable-next-line no-await-in-loop -- histories run one at a time.
        for (const situation of await oneRunnerPerVault(h)) bump(situation);
      }
      requireSituations(row, counters);
      return counters;
    }
    case "backupBeforeImport": {
      const cases = await sample(
        fc.record({
          tampered: fc.boolean(),
          target: fc.boolean().map((last) => (last ? "last" : "note") as "last" | "note"),
          label: fc.integer({ min: 0, max: 999 }).map((n) => latinLetters(n)),
          fill: fc.integer({ min: 0, max: 250 }),
        }),
        PROPERTY_RUNS[row],
      );
      for (const h of cases) {
        // oxlint-disable-next-line no-await-in-loop -- histories run one at a time.
        for (const situation of await backupBeforeImport(h)) bump(situation);
      }
      requireSituations(row, counters);
      return counters;
    }
    case "importOnce": {
      const cases = await sample(
        fc.record({
          crash: fc.boolean(),
          text: fc.integer({ min: 0, max: 999 }).map((n) => `once-${latinLetters(n)}`),
        }),
        PROPERTY_RUNS[row],
      );
      for (const h of cases) {
        // oxlint-disable-next-line no-await-in-loop -- histories run one at a time.
        for (const situation of await importOnce(h)) bump(situation);
      }
      requireSituations(row, counters);
      return counters;
    }
    case "laterMachineWaitsForCut": {
      const cases = await sample(
        fc.record({
          cut: fc
            .integer({ min: 0, max: 3 })
            .map((n) => (["present", "short", "missing", "unfinished"] as const)[n]!),
          text: fc.integer({ min: 0, max: 999 }).map((n) => `later-${latinLetters(n)}`),
        }),
        PROPERTY_RUNS[row],
      );
      for (const h of cases) {
        // oxlint-disable-next-line no-await-in-loop -- histories run one at a time.
        for (const situation of await laterMachineWaitsForCut(h)) bump(situation);
      }
      requireSituations(row, counters);
      return counters;
    }
    case "removalAfterVerifiedCopy": {
      const cases = await sample(
        fc.record({
          gap: fc.boolean(),
          text: fc.integer({ min: 0, max: 999 }).map((n) => latinLetters(n)),
        }),
        PROPERTY_RUNS[row],
      );
      for (const h of cases) {
        // oxlint-disable-next-line no-await-in-loop -- histories run one at a time.
        for (const situation of await removalAfterVerifiedCopy(h)) bump(situation);
      }
      requireSituations(row, counters);
      return counters;
    }
    case "removalWaitsForCohort": {
      const cases = await sample(
        fc.record({
          variant: fc
            .integer({ min: 0, max: 3 })
            .map(
              (n) =>
                (n === 0 ? "clean" : n === 1 ? "pending" : n === 2 ? "forced" : "inFlight") as
                  | "clean"
                  | "pending"
                  | "forced"
                  | "inFlight",
            ),
          count: fc.integer({ min: 1, max: 2 }),
          device: fc.integer({ min: 0, max: 999 }).map((n) => latinLetters(n)),
          text: fc.integer({ min: 0, max: 999 }).map((n) => latinLetters(n)),
        }),
        PROPERTY_RUNS[row],
      );
      for (const h of cases) {
        // oxlint-disable-next-line no-await-in-loop -- histories run one at a time.
        for (const situation of await removalWaitsForCohort(h)) bump(situation);
      }
      requireSituations(row, counters);
      return counters;
    }
    case "nothingLeavesUnkept": {
      const cases = await sample(
        fc.record({
          twoRoots: fc.boolean(),
          collision: fc.boolean(),
          text: fc.integer({ min: 0, max: 999 }).map((n) => latinLetters(n)),
        }),
        PROPERTY_RUNS[row],
      );
      for (const h of cases) {
        // oxlint-disable-next-line no-await-in-loop -- histories run one at a time.
        for (const situation of await nothingLeavesUnkept(h)) bump(situation);
      }
      requireSituations(row, counters);
      return counters;
    }
    case "lateLinesBeforeRemoval": {
      const cases = await sample(
        fc.record({
          scenario: fc
            .integer({ min: 0, max: 2 })
            .map(
              (n) =>
                (n === 0 ? "free" : n === 1 ? "heldBack" : "resumed") as
                  | "free"
                  | "heldBack"
                  | "resumed",
            ),
          text: fc.integer({ min: 0, max: 999 }).map((n) => latinLetters(n)),
        }),
        PROPERTY_RUNS[row],
      );
      for (const h of cases) {
        // oxlint-disable-next-line no-await-in-loop -- histories run one at a time.
        for (const situation of await lateLinesBeforeRemoval(h)) bump(situation);
      }
      requireSituations(row, counters);
      return counters;
    }
    case "lateLinesOnce": {
      const cases = await sample(
        fc.record({
          change: fc
            .integer({ min: 0, max: 2 })
            .map(
              (n) =>
                (n === 0 ? "append" : n === 1 ? "editAppend" : "edit") as
                  | "append"
                  | "editAppend"
                  | "edit",
            ),
          text: fc.integer({ min: 0, max: 999 }).map((n) => `late ${latinLetters(n)}`),
        }),
        PROPERTY_RUNS[row],
      );
      for (const h of cases) {
        // oxlint-disable-next-line no-await-in-loop -- histories run one at a time.
        for (const situation of await lateLinesOnce(h)) bump(situation);
      }
      requireSituations(row, counters);
      return counters;
    }
    case "rollbackOnce": {
      const cases = await sample(
        fc.record({
          lateArrived: fc.boolean(),
          text: fc.integer({ min: 0, max: 999 }).map((n) => `late-rb-${latinLetters(n)}`),
        }),
        PROPERTY_RUNS[row],
      );
      for (const h of cases) {
        // oxlint-disable-next-line no-await-in-loop -- histories run one at a time.
        for (const situation of await rollbackOnce(h)) bump(situation);
      }
      requireSituations(row, counters);
      return counters;
    }
    case "rollbackRestoresWhole": {
      const cases = await sample(
        fc.record({
          scenario: fc
            .integer({ min: 0, max: 2 })
            .map(
              (n) =>
                (n === 0 ? "whole" : n === 1 ? "crashAfterReplay" : "crashDuringRestore") as
                  | "whole"
                  | "crashAfterReplay"
                  | "crashDuringRestore",
            ),
          text: fc.integer({ min: 0, max: 999 }).map((n) => `late-whole-${latinLetters(n)}`),
        }),
        PROPERTY_RUNS[row],
      );
      for (const h of cases) {
        // oxlint-disable-next-line no-await-in-loop -- histories run one at a time.
        for (const situation of await rollbackRestoresWhole(h)) bump(situation);
      }
      requireSituations(row, counters);
      return counters;
    }
    default:
      throw new Error(`no property for ${row}`);
  }
}
