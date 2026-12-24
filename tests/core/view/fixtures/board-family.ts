/**
 * Test helper for the vault board family (task-board WP15, WP16): one
 * machine (or several) with its own store, a vault folder holding the
 * default view folder, and this machine claimed as the view writer, all
 * under one named temp parent removed in teardown. Shared pledges,
 * obligations and topic milestones are written as the store-only writers
 * write them, and passes run on the machine's own handle with no vault,
 * as the existing view tests run them.
 */
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import type { StorePartition } from "../../../../src/core/store-engine/index.ts";
import { forgetHeldPartition } from "../../../../src/core/store/held-ledger.ts";
import { initStore } from "../../../../src/core/store/store-init.ts";
import { newUlid } from "../../../../src/core/store/ulid.ts";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import { allRecords, catchUp } from "../../../../src/core/view/catch-up.ts";
import { VIEW_DEFAULT_DIR } from "../../../../src/core/paths/index.ts";
import {
  runViewPass,
  type ViewPassOptions,
  type ViewPassReport,
} from "../../../../src/core/view/render.ts";
import { claimViewWriter } from "../../../helpers/view-writer.ts";
import { makeMachines, type Machines } from "./machines.ts";
import { seedLaneEntry, seedSetting, seedTopicRecord } from "./seed.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../../helpers/view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../../helpers/pulse-operations.ts";

/** The read's clock at the start of every test: 2026-06-19 12:00 UTC. */
export const BOARD_T0 = Date.UTC(2026, 5, 19, 12, 0, 0);
export const DAY_MS = 86_400_000;

export interface BoardBed {
  readonly m: Machines;
  readonly a: StoreHandle;
  /** The vault folder of `device` (no vault is passed to the pass: the store holds the lanes). */
  vault(device?: string): string;
  /** The view folder of `device`: the vault's default view folder. */
  view(device?: string): string;
  now(): number;
  /** Move the clock on by `ms` (default one second). */
  tick(ms?: number): number;
  pass(over?: Partial<ViewPassOptions>, store?: StoreHandle): ViewPassReport;
  setting(key: string, value: unknown, store?: StoreHandle): void;
  /** A shared pledge as a lane entry; its identity. */
  pledge(slug: string, fields: Record<string, unknown>, store?: StoreHandle): string;
  /** A shared obligation as a lane entry; the identity of its occurrence due `due`. */
  obligation(slug: string, title: string, due: string, store?: StoreHandle): string;
  /** A topic; its id. */
  topic(title: string, scope: string, partition?: StorePartition): string;
  /** Set the status of `topic`. */
  topicStatus(topic: string, status: string): void;
  /** A milestone of `topic`; its identity. */
  milestone(topic: string, item: string, text: string, partition?: StorePartition): string;
  /** Every file under the view folder, relative, sorted. */
  files(device?: string): string[];
  read(rel: string, device?: string): string;
  records(
    kind: string,
    store?: StoreHandle,
  ): Array<{ kind: string; body: Record<string, unknown> }>;
  cleanup(): void;
}

export function makeBoardBed(
  prefix: string,
  devices: ReadonlyArray<string> = ["dev-a"],
  options: { readonly sharedOnly?: boolean } = {},
): BoardBed {
  const m = makeMachines(devices, prefix);
  let a: StoreHandle;
  try {
    if (options.sharedOnly === true) {
      // A store this machine opens with the shared partition only.
      rmSync(m.root(devices[0]!), { recursive: true });
      forgetHeldPartition(m.root(devices[0]!), "private");
      initStore({ root: m.root(devices[0]!), partitions: ["shared"] });
    }
    a = m.open(devices[0]!);
  } catch (err) {
    m.cleanup();
    throw err;
  }
  let clock = BOARD_T0 - DAY_MS;
  const now = () => clock;
  const vault = (device = devices[0]!) => join(m.parent, "vaults", device);
  const view = (device = devices[0]!) => join(vault(device), VIEW_DEFAULT_DIR);
  const tick = (ms = 1000) => (clock += ms);
  const pass = (over: Partial<ViewPassOptions> = {}, store: StoreHandle = a): ViewPassReport => {
    tick();
    return runViewPass(store, {
      pulse: VIEW_PULSE,
      board: VIEW_BOARD,
      rules: VIEW_RULES,
      topics: VIEW_TOPICS,
      target: view(store.device),
      targetOrigin: "default",
      vault: null,
      agent: "t",
      now,
      ...over,
    });
  };
  claimViewWriter(a, { agent: "t", now });
  pass();
  pass();
  clock = BOARD_T0;
  const files = (device?: string): string[] => {
    const root = view(device);
    if (!existsSync(root)) return [];
    return readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((name) => statSync(join(root, name)).isFile())
      .map((name) => relative(root, join(root, name)).split("\\").join("/"))
      .toSorted();
  };
  return {
    m,
    a,
    vault,
    view,
    now,
    tick,
    pass,
    setting: (key, value, store = a) => seedSetting(store, tick(), key, value),
    pledge: (slug, fields, store = a) => {
      seedLaneEntry(store, tick(), "pledges", slug, fields, `# ${String(fields["title"])}\n`);
      return `pledge:${slug}`;
    },
    obligation: (slug, title, due, store = a) => {
      seedLaneEntry(
        store,
        tick(),
        "obligations",
        slug,
        { title, cadence: "weekly", next_due: due },
        `# ${title}\n`,
      );
      return `obligation:${slug}@${due}`;
    },
    topic: (title, scope, partition = "shared") => {
      const id = newUlid(tick());
      seedTopicRecord(a, clock, "topic-create", id, { title, scope }, { partition });
      return id;
    },
    topicStatus: (topic, status) => {
      seedTopicRecord(a, tick(), "topic-status", topic, { status });
    },
    milestone: (topic, item, text, partition = "shared") => {
      seedTopicRecord(a, tick(), "milestone", topic, { item, text }, { partition });
      return `milestone:${topic}/${item}`;
    },
    files,
    read: (rel, device) => readFileSync(join(view(device), rel), "utf8"),
    records: (kind, store = a) =>
      allRecords(catchUp(store, now))
        .filter((r) => r.kind === kind)
        .map((r) => ({ kind: r.kind, body: r.body })),
    cleanup: () => m.cleanup(),
  };
}

/** Whether `rel` (relative to the view folder) is a file of the board family, plain or prefixed. */
export function isFamilyFile(rel: string): boolean {
  return /^(o2b-)?board(\.md|\.base|-cards\/|-projects\/)/u.test(rel);
}
