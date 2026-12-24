/**
 * Shared fixtures of the content repair tests: stores opened under chosen
 * device ids, records appended as a given writer, the repairs turned on
 * for the test (the preload turns them off for the suite), and the
 * folded state a repair changes, as one comparable value.
 */

import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { canonicalJson } from "../../../src/core/integrity/digest.ts";
import { foldRuleSubjects } from "../../../src/core/rules/rule-subject.ts";
import { foldPreferences } from "../../../src/core/store/fold-preferences.ts";
import { REPAIRS_OFF_ENV } from "../../../src/core/repairs/kill-switch.ts";
import { foldQuarantine } from "../../../src/core/repairs/records.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { appendRecords, type AppendInput } from "../../../src/core/store/appender.ts";
import type { StorePartition } from "../../../src/core/store-engine/index.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import type { DetachedCommandLauncher } from "../../../src/core/store-migration/detached-launcher.ts";

/** A host launcher for the repair start tests that records the argv and log it is given. */
export function repairLauncher(
  spawn: (argv: ReadonlyArray<string>, options: { readonly stderrLog?: string }) => void = () => {},
): DetachedCommandLauncher {
  return {
    command: () => ["o2b"],
    spawn: (argv, options) => spawn(argv, options),
  };
}

/** Turn the repairs on for the life of a test; returns the restore. */
export function repairsOn(): () => void {
  const saved = process.env[REPAIRS_OFF_ENV];
  delete process.env[REPAIRS_OFF_ENV];
  return () => {
    if (saved === undefined) delete process.env[REPAIRS_OFF_ENV];
    else process.env[REPAIRS_OFF_ENV] = saved;
  };
}

export interface TempRoot {
  readonly dir: string;
  cleanup(): void;
}

export function tempRoot(prefix = "o2b-repairs-"): TempRoot {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) };
}

/** A new store at `<dir>/<name>`, opened for `device`. */
export function newStore(dir: string, name: string, device: string): StoreHandle {
  const root = join(dir, name);
  initStore({ root, partitions: ["shared", "private"] });
  return openStore({ root, device });
}

/**
 * A copy of `from`'s store at `<dir>/<name>`, opened for `device` with a
 * device-local directory of its own (a second machine).
 */
export function cloneStore(
  from: StoreHandle,
  dir: string,
  name: string,
  device: string,
): StoreHandle {
  const root = join(dir, name);
  cpSync(from.root, root, { recursive: true });
  const state = join(dir, `${name}-state`);
  return openStore({
    root,
    device,
    dirs: {
      platform: process.platform,
      home: dir,
      env: { ...process.env, XDG_STATE_HOME: state, LOCALAPPDATA: state },
    },
  });
}

/** Copy every shard of `from` that `into` lacks or holds shorter (a file sync). */
export function syncInto(from: StoreHandle, into: StoreHandle): void {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory()
        ? walk(join(dir, d.name))
        : d.name.endsWith(".jsonl")
          ? [join(dir, d.name)]
          : [],
    );
  for (const file of walk(from.root)) {
    const rel = relative(from.root, file);
    const target = join(into.root, rel);
    if (!existsSync(target) || statSync(target).size < statSync(file).size) {
      cpSync(file, target);
    }
  }
}

/** Append records as `agent` (one write). */
export function append(
  store: StoreHandle,
  inputs: ReadonlyArray<Omit<AppendInput, "agent"> & { readonly agent?: string }>,
): StoreRecord[] {
  return appendRecords(
    store,
    inputs.map((i) => ({ agent: "fixture-agent", ...i })),
  ).map((r) => r.record);
}

/** Every record of `stream` in `partition`. */
export function records(
  store: StoreHandle,
  partition: StorePartition,
  stream: "events" | "log" | "settings" | "topics" = "events",
): StoreRecord[] {
  return [...readStreamRecords(store.root, partition, { stream }).records];
}

/** Every record of the store's events, log, settings and topics streams, both partitions. */
export function allRecords(store: StoreHandle): StoreRecord[] {
  const out: StoreRecord[] = [];
  for (const p of ["shared", "private"] as const) {
    for (const s of ["events", "log", "settings", "topics"] as const) {
      out.push(...records(store, p, s));
    }
  }
  return out;
}

/** The records with repair provenance. */
export function repairRecords(store: StoreHandle): StoreRecord[] {
  return allRecords(store).filter(
    (r) => typeof r.body["repair"] === "object" && r.body["repair"] !== null,
  );
}

/**
 * The folded state a repair changes, as canonical JSON: which targets are
 * quarantined, whom each rule is about (with the deciding authority) and
 * each rule's existence and status, in the whole store and as `shared`
 * alone folds it (what the pages and a machine without `private` read),
 * and each topic's scope and status.
 */
export function observed(store: StoreHandle): string {
  const events = [...records(store, "shared"), ...records(store, "private")];
  const quarantine = [...foldQuarantine(events)]
    .filter(([, s]) => s.quarantined)
    .map(([t, s]) => [t, s.authority])
    .toSorted();
  const fold = (list: ReadonlyArray<StoreRecord>) =>
    [...foldRuleSubjects(list)]
      .map(([id, s]) => [id, s.about, s.project, s.facet, s.authority, s.quarantine])
      .toSorted();
  const subjects = fold(events);
  const shown = fold(records(store, "shared"));
  const states = (list: ReadonlyArray<StoreRecord>) =>
    [...foldPreferences(list).preferences]
      .map(([id, p]) => [id, p.exists, p.fields["status"] ?? null])
      .toSorted();
  const rules = states(events);
  const shownRules = states(records(store, "shared"));
  // What a topic repair changes: each topic's scope and status as the fold reads them.
  const topics = [
    ...foldTopics([
      ...records(store, "shared", "topics"),
      ...records(store, "private", "topics"),
    ]).topics.values(),
  ]
    .map((t) => [t.id, t.scope, t.status])
    .toSorted();
  return canonicalJson({ quarantine, subjects, shown, rules, shownRules, topics });
}

/** Every file under `dir` with its bytes, for a "wrote nothing" check. */
export function treeBytes(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!existsSync(dir)) return out;
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out.set(relative(dir, p), readFileSync(p, "base64"));
    }
  };
  walk(dir);
  return out;
}
