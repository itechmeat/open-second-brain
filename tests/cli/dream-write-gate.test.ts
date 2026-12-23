/**
 * A frozen vault, and a store migration (or its rollback, or the removal of
 * its legacy tree) holding this machine's gate, stop a live dream pass
 * before its first write, from every entry and for a brain served from its
 * files or from the store (change `dream-release-coverage`). Accepted work
 * in the queue waits, and is applied once the stop is lifted.
 */
import { testDreamOperations } from "../helpers/dream-operations.ts";
import { testPlace } from "../helpers/dream-place.ts";
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readDeviceId } from "../../src/core/config.ts";
import { resetFreezeMarkerCache } from "../../src/core/brain/freeze-marker.ts";
import { claimDreamOwner, claimSettled, readDreamOwner } from "../../src/core/dream/owner/owner.ts";
import {
  answerWork,
  dreamQueueOn,
  produceWork,
  readDreamWork,
  takeWork,
  type DreamQueue,
} from "../../src/core/dream/queue/queue.ts";
import { ROLLUP_SUMMARY_OPERATION } from "../../src/core/dream/queue/rollup-work.ts";
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { holdMigrationGate, releaseMigrationGate } from "../../src/core/migration-gate.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { MCPServer } from "../../src/mcp/index.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { runCli } from "../helpers/run-cli.ts";
import { treeEntries } from "../helpers/vault-digest.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const { writeSignal } = await openRules().signals();
/** Today, so a pass that runs has one window to cover. */
const DAY = new Date().toISOString().slice(0, 10);
const RUN = "rollback-20261201T120000000Z";

let env: StoreEnv;

afterEach(() => {
  releaseMigrationGate(env.vault, RUN);
  resetFreezeMarkerCache();
  env.cleanup();
});

/** Three signals that make a rule, on a brain served from its files or from the store. */
function brain(served: "files" | "store"): void {
  env = makeStoreEnv("o2b-dream-write-gate-", {
    dualWrite: false,
    partitions: served === "files" ? [] : ["shared", "private"],
  });
  writeFileSync(env.configPath, `vault: ${env.vault}\nagent_name: tester\n`);
  if (served === "store") {
    switchDevice(env.storeRoot);
    const store = openStore({ root: env.storeRoot, device: "dev-a" });
    claimDreamOwner(store, "tester", { writer: "o2b", authority: "human" });
    claimSettled(store, readDreamOwner(store));
  }
  for (const slug of ["a", "b", "c"]) {
    writeSignal(
      env.vault,
      {
        topic: "pinning",
        signal: "negative",
        agent: "tester",
        principle: "Pin every dependency",
        created_at: `${DAY}T00:00:00Z`,
        date: DAY,
        slug,
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    );
  }
}

function queue(): DreamQueue {
  const store = openStore({ root: env.storeRoot, device: "dev-a" });
  return dreamQueueOn(store, {
    vault: env.vault,
    writer: "o2b",
    place: testPlace(env.configPath),
    preferencePageProse: testDreamOperations.preferencePageProse,
  });
}

/** A rollup note in the queue; returns its item. */
function rollupItem(name: string): string {
  return produceWork(queue(), {
    operation: ROLLUP_SUMMARY_OPERATION,
    subject: `rung:week->month/${name}`,
    occurrence: `2026-12-01/${name}`,
    input: name,
    prompt_version: "1",
    schema_version: "1",
    answer_schema: { type: "text" },
    after: [],
    resources: [],
    evidence: ["ev"],
    payload: {
      tier: "week",
      produces: "month",
      prompt: "Summarise.",
      target_path: `Brain/rollups/month/${name}.md`,
    },
    sources: ["shared"],
  }).id;
}

/** A rollup note whose accepted text waits for the next pass. */
function acceptedItem(): string {
  const id = rollupItem("accepted");
  const { generation, lease_token } = takeWork(queue(), { run: "r1" }).item!;
  answerWork(queue(), {
    item: id,
    generation,
    lease_token,
    text: "---\nkind: rollup\n---\nThe month.\n",
    agent: "tester",
    model: "none",
  });
  expect(itemState(id)).toBe("accepted");
  return id;
}

const itemState = (id: string) =>
  readDreamWork(openStore({ root: env.storeRoot, device: "dev-a" }), {
    now: Date.now(),
  }).items.get(id)?.state;

/** What the vault and the store hold; the folder of this device's own state is not part of a brain. */
function held(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, root] of [
    ["vault", env.vault],
    ["store", env.storeRoot],
  ] as const) {
    if (!existsSync(root)) continue;
    for (const [rel, digest] of treeEntries(root)) out[`${name}/${rel}`] = digest;
  }
  return out;
}

/** The paths of the brain that differ from `before`, without those `may` allows. */
function changedSince(before: Record<string, string>, may: (path: string) => boolean): string[] {
  const after = held();
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (path) => before[path] !== after[path] && !may(path),
  );
}

async function tool(args: Record<string, unknown>): Promise<string> {
  const server = new MCPServer(
    { vault: env.vault, configPath: env.configPath },
    { reach: TRANSPORT_REACH.local },
  );
  return JSON.stringify(
    await server.handleRequest({
      jsonrpc: JSONRPC_VERSION,
      id: 1,
      method: "tools/call",
      params: { name: "brain_dream", arguments: args },
    }),
  );
}

async function done(...args: string[]): Promise<void> {
  const run = await runCli(args);
  expect([run.returncode, run.stderr]).toEqual([0, ""]);
}

/** Run a command that must be refused; returns what it says. */
async function command(...args: string[]): Promise<string> {
  const run = await runCli(args);
  expect(run.returncode).toBe(1);
  return run.stderr;
}

const ENTRIES: Readonly<Record<string, () => Promise<string>>> = {
  "o2b dream run": () => command("dream", "run", "--config", env.configPath),
  "o2b brain dream": () => command("brain", "dream", "--vault", env.vault),
  "the tool": () => tool({}),
  "the tool, stage": () => tool({ action: "stage" }),
  "the tool, one step": () => tool({ step: "heal-enrich" }),
};

const STOPS = {
  frozen: {
    says: "was frozen at",
    set: () => done("brain", "freeze", "--reason", "stop", "--vault", env.vault),
    lift: () => done("brain", "unfreeze", "--vault", env.vault),
    // The refusal itself is recorded in the log, and nothing else is.
    may: (path: string) => /^(vault\/Brain|store\/shared)\/log(\/|$)/.test(path),
  },
  "in a store migration": {
    says: "holds this machine's migration gate",
    set: async () => holdMigrationGate(env.vault, RUN),
    lift: async () => releaseMigrationGate(env.vault, RUN),
    may: () => false,
  },
} as const;

for (const served of ["files", "store"] as const) {
  for (const [name, stop] of Object.entries(STOPS)) {
    describe(`a brain served from its ${served}, ${name}`, () => {
      for (const [entry, run] of Object.entries(ENTRIES)) {
        test(`${entry} is refused before the first write`, async () => {
          brain(served);
          const accepted = served === "store" ? acceptedItem() : null;
          await stop.set();
          resetFreezeMarkerCache();
          const before = held();
          expect(await run()).toContain(stop.says);
          expect(changedSince(before, stop.may)).toEqual([]);
          if (accepted !== null) expect(itemState(accepted)).toBe("accepted");
        });
      }

      test("the tool, apply is refused and leaves the bundle staged", async () => {
        brain(served);
        const run_id = /"run_id":"([^"]+)"/.exec(await tool({ action: "stage" }))![1]!;
        await stop.set();
        resetFreezeMarkerCache();
        const before = held();
        expect(await tool({ action: "apply", run_id })).toContain(stop.says);
        expect(changedSince(before, stop.may)).toEqual([]);
        await stop.lift();
        resetFreezeMarkerCache();
        expect(await tool({ action: "apply", run_id })).toContain('"applied":true');
      });
    });
  }
}

for (const [name, stop] of Object.entries(STOPS)) {
  test(`the accepted answer of a brain ${name} is applied once the stop is lifted`, async () => {
    brain("store");
    const accepted = acceptedItem();
    await stop.set();
    resetFreezeMarkerCache();
    await command("dream", "run", "--config", env.configPath);
    await stop.lift();
    resetFreezeMarkerCache();
    expect((await runCli(["dream", "run", "--config", env.configPath])).returncode).toBe(0);
    expect(itemState(accepted)).toBe("finished");
  });
}

test("a frozen brain hands out no work and takes no new work", async () => {
  brain("store");
  const id = rollupItem("waiting");
  await STOPS.frozen.set();
  resetFreezeMarkerCache();
  const before = Object.entries(held()).filter(([path]) => path.includes("dream-work"));
  expect(() => takeWork(queue(), { run: "r1" })).toThrow("was frozen at");
  expect(() => rollupItem("later")).toThrow("was frozen at");
  expect(Object.entries(held()).filter(([path]) => path.includes("dream-work"))).toEqual(before);
  expect(itemState(id)).toBe("waiting");
});
