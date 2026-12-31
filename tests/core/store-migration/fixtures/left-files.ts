/**
 * Files left in the vault of a machine that works from the store, and what
 * the import of late writes makes of them: the tests of the files that are
 * older than what the store holds.
 */
import { expect } from "bun:test";
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { renderOutcome } from "../../../../src/cli/brain/verbs/migrate-store.ts";
import {
  clearOriginChannel,
  ORIGIN_CHANNEL,
  setOriginChannel,
} from "../../../../src/core/origin-channel.ts";
import { STORE_DUAL_WRITE_ENV } from "../../../../src/core/store/constants.ts";
import {
  readLaneText,
  removeLanePage,
  writeLaneText,
} from "../../../../src/core/store/lane-pages.ts";
import { pinnedRecord } from "../../../../src/core/store/dual-write-records.ts";
import { authorityFromOrigin } from "../../../../src/core/store/dual-write.ts";
import { foldLaneEntries, migratedMark } from "../../../../src/core/store/lane-records.ts";
import { storeWrite } from "../../../../src/core/store/store-write.ts";
import { SNAPSHOT_GATE } from "../../../helpers/destructive-effects.ts";
import { makeFleet, type Fleet, type Machine } from "./fleet.ts";
import { runMigration } from "./migrate.ts";
import { migrateStore, type MigrateStoreOutcome } from "./outcome.ts";
import { filesBelow } from "./stopped-fs.ts";

export const FAST = { settleMs: 0 } as const;
export const PAGE = "Brain/notes/terns.md";
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
/** What a page a person wrote through the command line says of itself. */
export const BY_PERSON = "origin_channel: cli\n";

const savedDual = process.env[STORE_DUAL_WRITE_ENV];
let fleet: Fleet | null = null;

/** For `afterEach`: the environment as it was, and no machine left. */
export function endFleet(): void {
  if (savedDual === undefined) delete process.env[STORE_DUAL_WRITE_ENV];
  else process.env[STORE_DUAL_WRITE_ENV] = savedDual;
  fleet?.cleanup();
  fleet = null;
}

export const text = (word: string, more = ""): string =>
  `---\nkind: note\n${more}---\n\nThey nest at ${word}.\n`;

/** Machines that still keep their pages in files; every file of their trees can be read. */
export function onFiles(names: ReadonlyArray<string> = ["dev-a"]): Fleet {
  fleet = makeFleet(names);
  for (const name of names) {
    for (const path of filesBelow(join(fleet.machine(name).vault, "Brain", "log"))) {
      if (readFileSync(path, "utf8").includes("{not json")) rmSync(path);
    }
  }
  fleet.machine(names[0]!).use();
  return fleet;
}

/** Migrate `m` and switch it to the store. */
export function migrate(m: Machine): void {
  m.use();
  expect(runMigration(m.vault, FAST).ok).toBe(true);
  m.use();
}

/** The first machine of a vault, migrated and switched. */
export function switched(): Machine {
  const a = onFiles().machine("dev-a");
  migrate(a);
  return a;
}

/** The first machine, switched, and a second one that holds its store and still works from files. */
export function switchedAndNext(): readonly [Machine, Machine] {
  const both = onFiles(["dev-a", "dev-b"]);
  const [a, b] = [both.machine("dev-a"), both.machine("dev-b")];
  migrate(a);
  both.syncVaultFile("dev-a", "dev-b", "Brain/vault-id.json");
  sync(a, b);
  return [a, b];
}

/** Bring what `from` wrote to the store to `to`, or only the files `filter` lets through. */
export function sync(from: Machine, to: Machine, filter?: (rel: string) => boolean): void {
  fleet!.syncStore(from.name, to.name, filter);
}

/** Run `work` as if the clock were `ms` ahead. */
export function ahead<T>(ms: number, work: () => T): T {
  const real = Date.now;
  Date.now = () => real() + ms;
  try {
    return work();
  } finally {
    Date.now = real;
  }
}

/** A file at `rel`, last written `ms` from now. */
export function file(m: Machine, rel: string, content: string, ms: number): void {
  const path = join(m.vault, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  const at = new Date(Date.now() + ms);
  utimesSync(path, at, at);
}

export function asPerson(run: () => void): void {
  setOriginChannel(ORIGIN_CHANNEL.cli);
  try {
    run();
  } finally {
    clearOriginChannel();
  }
}

export const read = (m: Machine, rel = PAGE): string | null =>
  readLaneText(m.vault, join(m.vault, rel));
export const write = (m: Machine, content: string, rel = PAGE): void =>
  void writeLaneText(m.vault, join(m.vault, rel), content);
export const remove = (m: Machine, rel = PAGE): void =>
  void removeLanePage(m.vault, join(m.vault, rel), SNAPSHOT_GATE);

/** The shared pinned note as a version before the notes of the projects wrote it. */
export const writeOlderNote = (m: Machine, words: string): void =>
  void storeWrite(() => pinnedRecord(words, authorityFromOrigin(), false), { vault: m.vault });

/** The versions the store holds of the page, as words. */
export const versions = (m: Machine): string[] =>
  (foldLaneEntries(m.records()).entries.get("notes/terns.md") ??
    foldLaneEntries(m.records()).entries.get("notes/terns"))!.history.flatMap(({ value }) =>
    typeof value === "symbol" ? ["(removed)"] : [/nest at (.+)\./.exec(value.text)![1]!],
  );

export interface Imported {
  /** The files the report names as older than the store. */
  readonly named: ReadonlyArray<string>;
  /** The files left for a later import. */
  readonly waiting: ReadonlyArray<string>;
  readonly shown: string;
  readonly imported: number;
}

/** The import of late writes, which must settle, or the migration of a machine still on files. */
export function lateImport(m: Machine, ok = true): Imported {
  m.use();
  const outcome: MigrateStoreOutcome = migrateStore(m.vault, FAST);
  m.use();
  if (outcome.mode !== "transition" && outcome.mode !== "migration") {
    throw new Error(`unexpected ${outcome.mode}`);
  }
  expect(outcome.ok).toBe(ok);
  if (outcome.mode === "transition") expect(outcome.converged).toBe(true);
  return {
    named: outcome.older_than_store ?? [],
    waiting: (outcome.mode === "transition" ? outcome.waiting_for_store : undefined) ?? [],
    shown: renderOutcome(outcome),
    imported: outcome.imported,
  };
}

/** The file is in the store once, below what stands there, and no later import takes it in again. */
export function expectSetAside(m: Machine, stands: string | null, rel = PAGE): void {
  const first = lateImport(m);
  expect(first.named).toEqual([rel]);
  expect(first.shown).toContain(`  ${rel}\n`);
  expect(read(m, rel)).toBe(stands);
  const marked = (): number =>
    m.records().filter((r) => migratedMark(r)?.key === rel && migratedMark(r)?.part === 0).length;
  const once = marked();
  const second = lateImport(m);
  expect([second.imported, second.named, marked()]).toEqual([0, [], once]);
  expect(second.shown).not.toContain(rel);
  expect(read(m, rel)).toBe(stands);
}
