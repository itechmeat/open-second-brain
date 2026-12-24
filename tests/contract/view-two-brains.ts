/**
 * Fixture of the two-vault tests of the human view: brains that differ in
 * vault, store, device id, configuration and view folder, a fixed row of passes and
 * edits over each, and what one brain holds afterwards. Run as a script it
 * takes one brain through the row alone, in a process of its own.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../src/core/store/store-handle.ts";
import { openTopics } from "../../src/core/topics/index.ts";
import { openView } from "../../src/core/view/index.ts";
import { partitionRecords } from "../core/brain/store-only/fixtures.ts";
import { seedLogEvent, seedPreference } from "../core/view/fixtures/seed.ts";
import { VIEW_PORTS } from "../helpers/view-ports.ts";

const { claimViewWriter, listReplacedVersions, runAutoViewPass } = await openView().groups(
  "auto",
  "recover",
  "writer",
);
const role = await openTopics().viewWriter();

export const START = Date.UTC(2026, 10, 6, 12, 0, 0);
const MINUTE = 60_000;

/** Environment variables that would name a brain ahead of its configuration. */
export const BRAIN_ENV = [
  "VAULT_DIR",
  "OPEN_SECOND_BRAIN_CONFIG",
  "OPEN_SECOND_BRAIN_STORE_ROOT",
  "OPEN_SECOND_BRAIN_VIEW_TARGET",
  "O2B_DEVICE_ID",
  "VAULT_AGENT_NAME",
] as const;

export interface Brain {
  readonly name: string;
  /** The device id of the brain, which claims the writer role in its store. */
  readonly device: string;
  readonly dir: string;
  readonly vault: string;
  readonly root: string;
  readonly view: string;
  readonly config: string;
}

/** The paths of brain `name` under `parent`; nothing is written. */
export function brainAt(parent: string, name: string): Brain {
  const dir = join(parent, name);
  return {
    name,
    device: `dev-${name}`,
    dir,
    vault: join(dir, "vault"),
    root: join(dir, "store"),
    view: join(dir, "view"),
    config: join(dir, "config.yaml"),
  };
}

const store = (brain: Brain): StoreHandle => openStore({ root: brain.root, device: brain.device });

/** Creates the store of `brain` with a rule and a note that name it. */
export function seedBrain(
  brain: Brain,
  partitions: ReadonlyArray<"shared" | "private"> = ["shared", "private"],
): void {
  mkdirSync(brain.dir, { recursive: true });
  initStore({ root: brain.root, partitions });
  seedPreference(store(brain), START - 5000, "pref-a", {
    principle: `Only in ${brain.name}.`,
    status: "confirmed",
  });
  seedLogEvent(store(brain), START - 4000, "note", { text: `Noted in ${brain.name}.` });
  claimViewWriter(store(brain), { agent: "t", now: () => START - 3000, role });
}

/** Writes the configuration and the empty vault of `brain` at its present place. */
export function configure(brain: Brain): void {
  mkdirSync(brain.vault, { recursive: true });
  writeFileSync(
    brain.config,
    `vault: ${brain.vault}\nstore_root: ${brain.root}\ndevice_id: ${brain.device}\n` +
      `agent_name: agent-${brain.name}\nview_target: ${brain.view}\n`,
  );
}

function pass(brain: Brain, at: number): string {
  const result = runAutoViewPass({
    trigger: "worker",
    boardPage: null,
    ...VIEW_PORTS,
    configPath: brain.config,
    now: () => at,
  });
  if (result === null) return "no store";
  return result.status === "error" ? `error: ${result.error}` : result.status;
}

function edit(brain: Brain, from: string, to: string): void {
  const page = join(brain.view, "about-me.md");
  const text = readFileSync(page, "utf8");
  if (!text.includes(from)) throw new Error(`${brain.name}: the page does not hold ${from}`);
  writeFileSync(page, text.replace(from, to));
}

/** The row each brain goes through, one step at a time. */
const STEPS: ReadonlyArray<(brain: Brain) => string> = [
  (b) => pass(b, START),
  (b) => pass(b, START + MINUTE),
  (b) => {
    edit(b, `- Only in ${b.name}.`, `- Only in ${b.name}, in my words.`);
    return pass(b, START + 2 * MINUTE);
  },
  (b) => {
    edit(b, "in my words", "shorter");
    return pass(b, START + 3 * MINUTE);
  },
  (b) =>
    JSON.stringify(
      listReplacedVersions(store(b), "about-me.md", () => START + 4 * MINUTE).map(
        (version) => version.reason,
      ),
    ),
  (b) => pass(b, START + 5 * MINUTE),
];

/** Takes the brains through the row, step by step in turn; the answers of each. */
export function runInTurn(brains: ReadonlyArray<Brain>): Map<string, string[]> {
  const answers = new Map(brains.map((brain) => [brain.name, [] as string[]]));
  for (const step of STEPS) {
    for (const brain of brains) answers.get(brain.name)!.push(step(brain));
  }
  return answers;
}

export function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((rel) => statSync(join(dir, rel)).isFile())
    .map((rel) => rel.replaceAll("\\", "/"))
    .toSorted();
}

const ULID_RE = /\b[0-7][0-9A-HJKMNP-TV-Z]{25}\b/gu;

const read = (path: string): string => readFileSync(path, "utf8");

/** What `brain` holds: its pages, its records without their random ids, and its device state. */
export function held(brain: Brain): unknown {
  const state = store(brain).deviceStateDir;
  return {
    pages: files(brain.view).map((rel) => [rel, read(join(brain.view, rel))]),
    vault: files(brain.vault),
    records: (["shared", "private"] as const).map((partition) =>
      partitionRecords(brain.root, partition).map((r) =>
        JSON.stringify([r.kind, r.device, r.agent, r.body]).replaceAll(ULID_RE, "<id>"),
      ),
    ),
    // The kept file stats hold times and file ids, which no two folders share.
    state: files(state)
      .filter((rel) => rel.startsWith("view/"))
      .map((rel) => [rel, rel.endsWith("page-stats.json") ? "" : read(join(state, rel))]),
  };
}

if (import.meta.main) {
  const [parent, name] = process.argv.slice(2);
  const brain = brainAt(parent!, name!);
  const answers = runInTurn([brain]).get(brain.name);
  process.stdout.write(JSON.stringify({ answers, held: held(brain) }));
}
