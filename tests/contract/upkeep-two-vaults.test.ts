/**
 * Entries of the upkeep module over two vaults in one process, in turn: each
 * works on the vault, the configuration and the folders its caller names,
 * and leaves the other vault byte identical. The process environment names
 * the other vault every time, so an entry that fell back to it would show.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { PAYLOAD_GC_GRACE_MS, PayloadRegistry } from "../../src/core/brain/payload-registry.ts";
import type { PlatformDirsEnv } from "../../src/core/paths/index.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { payloadPath } from "../../src/core/state/machine-state-paths.ts";
import { openUpkeep } from "../../src/core/upkeep/index.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { buildLaneTasks } from "../helpers/dream-assembly.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import {
  hygieneGate,
  recompileOperations,
  hygieneScanPort,
  laneRunPlaces,
  payloadPort,
  settingsPort,
} from "../helpers/upkeep-ports.ts";
import { treeSnapshot } from "../helpers/vault-digest.ts";

const upkeep = await openUpkeep().groups(
  "admission",
  "hygieneApply",
  "hygieneScan",
  "lane",
  "laneState",
  "payloads",
  "watchdog",
);
const NOW = new Date("2026-06-10T12:00:00Z");
const resolveDeviceId = () => "dev-a";

let a: StoreEnv;
let b: StoreEnv;
beforeEach(() => {
  a = makeStoreEnv("o2b-upkeep-two-a-", { partitions: [], dualWrite: false });
  b = makeStoreEnv("o2b-upkeep-two-b-", { partitions: [], dualWrite: false });
});
afterEach(() => {
  b.cleanup();
  a.cleanup();
});

/** The platform folders of `env`, as its caller passes them. */
const foldersOf = (env: StoreEnv): PlatformDirsEnv => ({
  ...processDirsEnv(),
  home: join(env.parent, "home"),
  env: { ...process.env, ...stateOf(env) },
});

/** The variables that place the state folder of `env`; they win over its home. */
const stateOf = (env: StoreEnv): Record<string, string> => ({
  XDG_STATE_HOME: join(env.parent, "state"),
  LOCALAPPDATA: join(env.parent, "state"),
});

/** The process names `env`: its configuration, its vault and its state folder. */
function nameInEnvironment(env: StoreEnv): void {
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = env.configPath;
  process.env["VAULT_DIR"] = env.vault;
  Object.assign(process.env, stateOf(env));
}

/** Runs `work` on each vault while the environment names the other one, which stays as it was. */
async function inTurn(work: (env: StoreEnv) => unknown): Promise<void> {
  for (const [own, other] of [
    [a, b],
    [b, a],
  ] as const) {
    nameInEnvironment(other);
    const before = treeSnapshot(other.parent);
    // The turns are ordered: each looks at what the one before left.
    // eslint-disable-next-line no-await-in-loop
    await work(own);
    expect(treeSnapshot(other.parent)).toEqual(before);
  }
}

test("the watchdog repairs the vault it is given and asks for the index of its configuration", async () => {
  for (const env of [a, b]) {
    mkdirSync(join(env.parent, "home"), { recursive: true });
    rmSync(join(env.vault, "Brain", "retired"), { recursive: true, force: true });
    appendFileSync(env.configPath, `search_db_path: ${join(env.parent, "index", "own.sqlite")}\n`);
  }
  await inTurn((env) => {
    // A folder in place of the own index, while the other vault has none.
    const index = join(env.parent, "index", "own.sqlite");
    mkdirSync(index, { recursive: true });
    const result = upkeep.runBrainWatchdog(env.vault, env.configPath, {
      policy: settingsPort,
      platformDirsEnv: foldersOf(env),
      remediate: true,
      now: NOW,
    });
    expect(result.applied_remediations.length).toBeGreaterThan(0);
    expect(existsSync(join(env.vault, "Brain", "retired"))).toBe(true);
    expect(result.report.checks.find((check) => check.name === "search-index")?.message).toBe(
      "search index path is not a file",
    );
    rmSync(index, { recursive: true });
    expect(JSON.stringify(result)).not.toContain((env === a ? b : a).parent);
  });
});

test("a hygiene plan is applied to its own vault only", async () => {
  for (const env of [a, b]) {
    mkdirSync(join(env.parent, "home"), { recursive: true });
    for (const [slug, tail] of [
      ["dup-a", ""],
      ["dup-b", " base"],
    ]) {
      writeFileSync(
        join(env.vault, "Brain", "preferences", `pref-${slug}.md`),
        `---\nkind: brain-preference\nid: pref-${slug}\ntags: [brain, brain/preference]\ntopic: t\n_status: confirmed\nprinciple: collect metrics before optimizing the code${tail}\ncreated_at: 2026-01-01T00:00:00Z\nunconfirmed_until: 2026-01-15T00:00:00Z\n---\n`,
      );
    }
  }
  await inTurn(async (env) => {
    const report = upkeep.runHygieneScan(env.vault, {
      operations: hygieneScanPort,
      now: NOW,
      configPath: env.configPath,
    });
    const result = await upkeep.applyHygienePlan(env.vault, upkeep.buildHygienePlan(report), {
      snapshotGate: hygieneGate(env.configPath),
      ...recompileOperations,
      policy: testRulePolicy,
      platformDirsEnv: foldersOf(env),
      resolveDeviceId,
      agent: "tester",
      now: NOW,
      configPath: env.configPath,
    });
    expect([result.errors, result.applied.map((x) => x.action)]).toEqual([[], ["merge"]]);
    expect(existsSync(join(env.vault, "Brain", "preferences", "pref-dup-b.md"))).toBe(false);
  });
});

test("a conflict is settled under the device of the configuration given", async () => {
  await inTurn(async (env) => {
    const finding = {
      id: "conflict",
      detector: "conflicts",
      severity: "warning",
      title: "two values",
      targets: ["service#port"],
      proposed_action: "supersede",
      evidence: { resolver: { winner_value: "8080" } },
    };
    const result = await upkeep.applyHygienePlan(env.vault, { selected: [finding] } as never, {
      snapshotGate: hygieneGate(env.configPath),
      ...recompileOperations,
      policy: testRulePolicy,
      platformDirsEnv: foldersOf(env),
      resolveDeviceId: (path) => (path === env.configPath ? "own" : "other"),
      agent: "tester",
      now: NOW,
      configPath: env.configPath,
    });
    expect([result.errors, result.applied.map((x) => x.action)]).toEqual([[], ["supersede"]]);
    const written = readdirSync(join(env.vault, "Brain"), { recursive: true, encoding: "utf8" });
    expect(written.filter((path) => /claims.*\.(own|other)\./.test(path))).toEqual([
      join("truth", "claims.own.jsonl"),
    ]);
  });
});

test("the clusters task writes the notes of its own vault, under its own lease and journal", async () => {
  const { openSearch } = await import("../../src/core/search/index.ts");
  const { indexVault, resolveSearchConfig } = await openSearch().groups("index", "config");
  const { searchOperations } = await import("../helpers/search-ports.ts");
  const configs = new Map<StoreEnv, ReturnType<typeof resolveSearchConfig>>();
  for (const env of [a, b]) {
    mkdirSync(join(env.parent, "home"), { recursive: true });
    const names = ["one", "two", "three", "four"].map(
      (n) => `${env === a ? "alpha" : "beta"}-${n}`,
    );
    for (const name of names) {
      const links = names.filter((n) => n !== name).map((n) => `[[${n}]]`);
      writeFileSync(join(env.vault, `${name}.md`), `# ${name}\n\n${links.join(" ")}\n`);
    }
    nameInEnvironment(env);
    const config = resolveSearchConfig({
      vault: env.vault,
      configPath: env.configPath,
      protectToOwner: restrictToOwner,
      searchOperations,
      platformDirsEnv: foldersOf(env),
    });
    // eslint-disable-next-line no-await-in-loop
    await indexVault(config, {});
    configs.set(env, config);
  }
  await inTurn(async (env) => {
    const { tasks } = buildLaneTasks({
      vault: env.vault,
      configPath: env.configPath,
      now: NOW,
      env: process.env,
      forceCost: false,
      platformDirsEnv: foldersOf(env),
      protectToOwner: restrictToOwner,
      policy: testRulePolicy,
      searchConfig: configs.get(env)!,
      safeguardFor: (operation) => ({ checkpoint: () => {}, timeoutMs: null, operation }),
    });
    const lane = await upkeep.runMaintenance(
      env.vault,
      {
        ...laneRunPlaces(),
        platformDirsEnv: foldersOf(env),
        now: NOW,
        holder: "lane",
        force: true,
        tasks: tasks.filter((t) => t.name === "clusters"),
      },
      env.configPath,
    );
    expect(lane.tasks.map((t) => [t.name, t.ok, t.error])).toEqual([["clusters", true, undefined]]);
    expect(upkeep.listJournal(env.vault)).toHaveLength(1);
    const notes = join(env.vault, "Brain", "clusters");
    const text = readdirSync(notes)
      .map((name) => readFileSync(join(notes, name), "utf8"))
      .join("\n");
    const [own, foreign] = env === a ? ["alpha", "beta"] : ["beta", "alpha"];
    expect([text.includes(`${own}-one`), text.includes(`${foreign}-`)]).toEqual([true, false]);
  });
});

// The collection reads the vault the environment names for references, and for
// nothing else (`payload-gc-references.test.ts` holds that a payload it names is
// kept); here that vault names none, and it is left as it was.
test("a payload is collected, and an import admitted, by the vault and the configuration given", async () => {
  const files = new Map<StoreEnv, string>();
  for (const env of [a, b]) {
    mkdirSync(join(env.parent, "home"), { recursive: true });
    nameInEnvironment(env);
    const ref = new PayloadRegistry({
      vault: env.vault,
      maxInlineChars: 10,
      declared: undefined,
    }).externalizeOversized(`text ${"QkNE".repeat(300)}`).payloads[0]!.ref;
    const file = payloadPath(env.vault, ref.slice("osb-payload://".length));
    const old = new Date(Date.now() - PAYLOAD_GC_GRACE_MS - 60_000);
    utimesSync(file, old, old);
    files.set(env, file);
  }
  appendFileSync(join(a.vault, "Brain", "_brain.yaml"), "\nstorage:\n  cap_bytes: 1\n");
  await inTurn((env) => {
    const admission = upkeep.evaluateIngestAdmission(
      env.vault,
      env.configPath,
      { ...settingsPort, platformDirsEnv: foldersOf(env) },
      { now: NOW },
    );
    expect(admission.decision?.tier ?? null).toBe(env === a ? "critical" : null);
    const { removed } = upkeep.collectPayloadGarbage(env.vault, {
      operations: payloadPort,
      apply: true,
      configPath: env.configPath,
    });
    expect([removed.length, existsSync(files.get(env)!)]).toEqual([1, false]);
  });
});
