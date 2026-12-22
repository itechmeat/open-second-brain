import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The reindex-start input of a search: the background build a first
 * search starts goes through the members it carries (the reindex start,
 * the default configuration path and the configuration the started child
 * resolves), not through operations the search loads itself. A search
 * that reaches the build without the input fails before any child starts.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import {
  readSelfHealReindexRows,
  SELF_HEAL_REINDEX_OUTCOME,
  SELF_HEAL_SPAWN,
} from "../../../src/core/maintenance/self-heal-reindex.ts";
import {
  IndexBuildStartFailedError,
  IndexBuildStartingError,
} from "../../../src/core/search/build-progress.ts";
import { resolveSearchConfig } from "../../../src/core/search/search-config.ts";
import { openReadOrSelfHeal } from "../../../src/core/search/pipeline/store-open.ts";
import { search } from "../../../src/core/search/search.ts";
import type {
  ReindexChildConfigRequest,
  ReindexStartInput,
  ResolvedSearchConfig,
} from "../../../src/core/search/types.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { host } from "../../helpers/host-inputs.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { switchDevice } from "../brain/fixtures/memory-twins.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { SearchError } from "../../../src/core/search/search-error.ts";
import { searchOperations } from "../../helpers/search-ports.ts";

// The build runs in a spawned o2b; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

/** A switched store env with one note and the search config of its vault. */
function prepare(prefix: string): {
  readonly env: StoreEnv;
  readonly config: ResolvedSearchConfig;
} {
  const made = makeStoreEnv(prefix, { dualWrite: false });
  env = made;
  switchDevice(made);
  mkdirSync(join(made.vault, "Notes"), { recursive: true });
  writeFileSync(join(made.vault, "Notes", "godwit.md"), "# Godwit\n\nBar-tailed godwit notes.\n");
  const config = resolveSearchConfig({
    searchOperations,
    ...host(),
    vault: made.vault,
    configPath: made.configPath,
  });
  expect(config.brainStore).not.toBeNull();
  expect(existsSync(config.dbPath)).toBe(false);
  return { env: made, config };
}

/** Wait for the terminal outcome row of the one spawned child and return it. */
async function awaitChildOutcome(vault: string): Promise<string | null | undefined> {
  const spawned = readSelfHealReindexRows(vault).filter(
    (row) => row.decision === SELF_HEAL_SPAWN.spawned,
  );
  expect(spawned).toHaveLength(1);
  const runId = spawned[0]!.runId;
  const deadline = Date.now() + (CLI_SPAWN_BUDGET_MS - 5_000);
  let row = readSelfHealReindexRows(vault).find((r) => r.runId === runId && r.outcome !== null);
  while (row === undefined && Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop
    await Bun.sleep(50);
    row = readSelfHealReindexRows(vault).find((r) => r.runId === runId && r.outcome !== null);
  }
  return row?.outcome;
}

/** Search for the one note, tolerating the "just started" refusal of a slow runner. */
async function firstSearch(config: ResolvedSearchConfig, input: ReindexStartInput): Promise<void> {
  try {
    await search(config, {
      query: "godwit",
      limit: 5,
      transportReach: TRANSPORT_REACH.local,
      backgroundBuild: input,
    });
  } catch (e) {
    if (!(e instanceof IndexBuildStartingError)) throw e;
  }
}

function spawnedCount(vault: string): number {
  return readSelfHealReindexRows(vault).filter((row) => row.decision === SELF_HEAL_SPAWN.spawned)
    .length;
}

test("with the input supplied, the first search starts the background build through its members", async () => {
  const { env: made, config } = prepare("o2b-bg-input-members-");
  const hostInput = hostReindexStartInput();
  const calls: string[] = [];
  const input: ReindexStartInput = {
    startReindex: async (vault, configPath, dbPath, errors) => {
      calls.push("startReindex");
      await hostInput.startReindex(vault, configPath, dbPath, errors);
    },
    defaultConfigPath: async () => {
      calls.push("defaultConfigPath");
      return await hostInput.defaultConfigPath();
    },
    resolveChildConfig: async (request) => {
      calls.push("resolveChildConfig");
      return await hostInput.resolveChildConfig(request);
    },
    spawnFreshen: async () => {},
  };

  await firstSearch(config, input);

  // The config names its file, so the default path is never asked for.
  expect(calls).toEqual(["resolveChildConfig", "startReindex"]);
  expect(await awaitChildOutcome(made.vault)).toBe(SELF_HEAL_REINDEX_OUTCOME.completed);
});

test("a supplied reindex start that throws refuses the search and no child starts", async () => {
  const { env: made, config } = prepare("o2b-bg-input-start-");
  const hostInput = hostReindexStartInput();
  const starts: Array<{ vault: string; configPath: string; dbPath: string }> = [];
  const asked: string[] = [];
  const input: ReindexStartInput = {
    ...hostInput,
    startReindex: async (vault, configPath, dbPath) => {
      starts.push({ vault, configPath, dbPath });
      throw new Error("the spawn was refused");
    },
    defaultConfigPath: async () => {
      asked.push("defaultConfigPath");
      return made.configPath;
    },
  };
  // No configuration path of its own: the child's comes from the input.
  const unnamed: ResolvedSearchConfig = { ...config, configPath: null };

  const failure = await search(unnamed, {
    query: "godwit",
    limit: 5,
    transportReach: TRANSPORT_REACH.local,
    backgroundBuild: input,
  }).then(
    () => null,
    (e: unknown) => e,
  );

  expect(failure).toBeInstanceOf(IndexBuildStartFailedError);
  expect(String(failure)).toContain("the spawn was refused");
  expect(asked).toEqual(["defaultConfigPath"]);
  expect(starts).toEqual([
    { vault: made.vault, configPath: made.configPath, dbPath: config.dbPath },
  ]);
  expect(spawnedCount(made.vault)).toBe(0);
});

test("a supplied child resolution decides the target: another shape keeps the build in the search", async () => {
  const { env: made, config } = prepare("o2b-bg-input-shape-");
  const hostInput = hostReindexStartInput();
  const requests: ReindexChildConfigRequest[] = [];
  let started = 0;
  const input: ReindexStartInput = {
    ...hostInput,
    startReindex: async (...args) => {
      started += 1;
      await hostInput.startReindex(...args);
    },
    resolveChildConfig: async (request) => {
      requests.push(request);
      const child = await hostInput.resolveChildConfig(request);
      return { ...child, chunkSize: child.chunkSize + 7 };
    },
  };

  const outcome = await search(config, {
    query: "godwit",
    limit: 5,
    transportReach: TRANSPORT_REACH.local,
    backgroundBuild: input,
  });

  expect(outcome.results.map((r) => r.path)).toContain("Notes/godwit.md");
  expect(requests.map((r) => [r.vault, r.configPath])).toEqual([[made.vault, made.configPath]]);
  expect(requests[0]!.protectToOwner).toBe(config.ownerProtection);
  expect(started).toBe(0);
  expect(spawnedCount(made.vault)).toBe(0);
});

test("a search reaching the background build without an input fails before any child starts", async () => {
  const { env: made, config } = prepare("o2b-bg-input-missing-");
  const refusal = await search(config, {
    query: "godwit",
    limit: 5,
    transportReach: TRANSPORT_REACH.local,
    backgroundBuild: undefined,
  } as unknown as Parameters<typeof search>[1]).then(
    () => null,
    (e: unknown) => e,
  );
  expect(refusal).toBeInstanceOf(SearchError);
  expect((refusal as SearchError).code).toBe("INVALID_INPUT");
  expect(String(refusal)).toContain("backgroundBuild");
  expect(spawnedCount(made.vault)).toBe(0);
});

test("an input that lacks the child resolution fails by name before any child starts", async () => {
  const { env: made, config } = prepare("o2b-bg-input-member-");
  const hostInput = hostReindexStartInput();
  let started = 0;
  const { resolveChildConfig: _omitted, ...rest } = hostInput;
  const partial = {
    ...rest,
    startReindex: async (...args: Parameters<ReindexStartInput["startReindex"]>) => {
      started += 1;
      await hostInput.startReindex(...args);
    },
  } as unknown as ReindexStartInput;

  const refusal = await openReadOrSelfHeal(config, {
    serveBuilding: true,
    backgroundBuild: partial,
  }).then(
    () => null,
    (e: unknown) => e,
  );

  expect(refusal).toBeInstanceOf(SearchError);
  expect((refusal as SearchError).code).toBe("INVALID_INPUT");
  expect(String(refusal)).toContain("backgroundBuild.resolveChildConfig");
  expect(started).toBe(0);
  expect(spawnedCount(made.vault)).toBe(0);
  expect(existsSync(config.dbPath)).toBe(false);
});
