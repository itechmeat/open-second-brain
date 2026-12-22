/**
 * The first search after the switch to the brain store, with no build
 * running yet (no session start began one): the search starts the same
 * detached background build a session start starts, instead of building
 * the whole store in its own process, and answers once the build can
 * answer. A small vault is built within the wait, so its first search
 * answers from the whole index.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import {
  readSelfHealReindexRows,
  SELF_HEAL_REINDEX_OUTCOME,
  SELF_HEAL_SPAWN,
} from "../../../src/core/maintenance/self-heal-reindex.ts";
import {
  IndexBuildRecorder,
  IndexBuildStartingError,
  readIndexBuild,
  stagingIndexPath,
} from "../../../src/core/search/build-progress.ts";
import { resolveSearchConfig } from "../../../src/core/search/search-config.ts";
import { search } from "../../../src/core/search/search.ts";
import { Store } from "../../../src/core/search/store.ts";
import { acquireWriterLease } from "../../../src/core/search/store/writer-lock.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { switchDevice } from "../brain/fixtures/memory-twins.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { searchOperations } from "../../helpers/search-ports.ts";

// The build runs in a spawned o2b; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

// Every search here passes the reindex-start input entry code builds.
const backgroundBuild = hostReindexStartInput();

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

test("the first search after the switch starts the background build and answers from it", async () => {
  env = makeStoreEnv("o2b-first-search-build-", { dualWrite: false });
  switchDevice(env);
  mkdirSync(join(env.vault, "Notes"), { recursive: true });
  writeFileSync(join(env.vault, "Notes", "godwit.md"), "# Godwit\n\nBar-tailed godwit notes.\n");
  const config = resolveSearchConfig({
    searchOperations,
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    vault: env.vault,
    configPath: env.configPath,
  });
  expect(config.brainStore).not.toBeNull();
  expect(existsSync(config.dbPath)).toBe(false);

  // The first answer may come from the staging file of a build still
  // running (a slow runner passes the wait before the swap), or, on a
  // runner slow to start the child, be the "just started" refusal; its
  // content is asserted once the build ended. Any other error fails.
  try {
    await search(config, {
      query: "godwit",
      limit: 5,
      transportReach: TRANSPORT_REACH.local,
      backgroundBuild,
    });
  } catch (e) {
    if (!(e instanceof IndexBuildStartingError)) throw e;
  }

  // The build was the detached child's: the search recorded its spawn,
  // and the child its own outcome under the same run id.
  const spawned = readSelfHealReindexRows(env.vault).find(
    (row) => row.decision === SELF_HEAL_SPAWN.spawned,
  );
  expect(spawned?.runId).toBeString();
  const deadline = Date.now() + (CLI_SPAWN_BUDGET_MS - 5_000);
  let outcomeRow = readSelfHealReindexRows(env.vault).find(
    (row) => row.runId === spawned!.runId && row.outcome !== null,
  );
  while (outcomeRow === undefined && Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop
    await Bun.sleep(50);
    outcomeRow = readSelfHealReindexRows(env.vault).find(
      (row) => row.runId === spawned!.runId && row.outcome !== null,
    );
  }
  expect(outcomeRow?.outcome).toBe(SELF_HEAL_REINDEX_OUTCOME.completed);
  const after = await search(config, {
    query: "godwit",
    limit: 5,
    transportReach: TRANSPORT_REACH.local,
    backgroundBuild,
  });
  expect(after.results.map((r) => r.path)).toContain("Notes/godwit.md");
  expect(after.warnings.some((w) => w.startsWith("the search index is being built"))).toBe(false);
});

test("a search whose own settings differ from the config file builds the index itself", async () => {
  env = makeStoreEnv("o2b-first-search-own-", { dualWrite: false });
  switchDevice(env);
  mkdirSync(join(env.vault, "Notes"), { recursive: true });
  writeFileSync(join(env.vault, "Notes", "godwit.md"), "# Godwit\n\nBar-tailed godwit notes.\n");
  const resolved = resolveSearchConfig({
    searchOperations,
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    vault: env.vault,
    configPath: env.configPath,
  });
  // Same index path, other chunking: a child reading the config file
  // would build an index this search does not expect.
  const config = { ...resolved, chunkSize: resolved.chunkSize + 7 };
  const outcome = await search(config, {
    query: "godwit",
    limit: 5,
    transportReach: TRANSPORT_REACH.local,
    backgroundBuild,
  });
  expect(outcome.results.map((r) => r.path)).toContain("Notes/godwit.md");
  expect(
    readSelfHealReindexRows(env.vault).some((r) => r.decision === SELF_HEAL_SPAWN.spawned),
  ).toBe(false);
});

test("a throwing child resolution gives no target and the search builds the index itself", async () => {
  env = makeStoreEnv("o2b-first-search-throwing-", { dualWrite: false });
  switchDevice(env);
  mkdirSync(join(env.vault, "Notes"), { recursive: true });
  writeFileSync(join(env.vault, "Notes", "godwit.md"), "# Godwit\n\nBar-tailed godwit notes.\n");
  const resolved = resolveSearchConfig({
    searchOperations,
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    vault: env.vault,
    configPath: env.configPath,
  });
  // The configuration the started child would resolve is invalid, so
  // resolving it throws: no target, and no child starts.
  const badConfigPath = join(env.parent, "bad-config.yaml");
  writeFileSync(badConfigPath, `vault: "${env.vault}"\nsearch_chunk_size: "not-a-number"\n`);
  const config = { ...resolved, configPath: badConfigPath };
  const outcome = await search(config, {
    query: "godwit",
    limit: 5,
    transportReach: TRANSPORT_REACH.local,
    backgroundBuild,
  });
  expect(outcome.results.map((r) => r.path)).toContain("Notes/godwit.md");
  expect(
    readSelfHealReindexRows(env.vault).some((r) => r.decision === SELF_HEAL_SPAWN.spawned),
  ).toBe(false);
});

test("concurrent searches of one shape start the background build once", async () => {
  env = makeStoreEnv("o2b-first-search-concurrent-", { dualWrite: false });
  switchDevice(env);
  mkdirSync(join(env.vault, "Notes"), { recursive: true });
  writeFileSync(join(env.vault, "Notes", "godwit.md"), "# Godwit\n\nBar-tailed godwit notes.\n");
  const config = resolveSearchConfig({
    searchOperations,
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    vault: env.vault,
    configPath: env.configPath,
  });
  expect(existsSync(config.dbPath)).toBe(false);

  // On a slow runner a search may answer with the "just started"
  // refusal instead; the one start is asserted either way.
  const settled = await Promise.allSettled([
    search(config, {
      query: "godwit",
      limit: 5,
      transportReach: TRANSPORT_REACH.local,
      backgroundBuild,
    }),
    search(config, {
      query: "godwit",
      limit: 5,
      transportReach: TRANSPORT_REACH.local,
      backgroundBuild,
    }),
  ]);
  for (const result of settled) {
    if (result.status === "rejected" && !(result.reason instanceof IndexBuildStartingError)) {
      throw result.reason;
    }
  }

  const spawnedRows = readSelfHealReindexRows(env.vault).filter(
    (row) => row.decision === SELF_HEAL_SPAWN.spawned,
  );
  expect(spawnedRows).toHaveLength(1);
  const deadline = Date.now() + (CLI_SPAWN_BUDGET_MS - 5_000);
  let outcomeRow = readSelfHealReindexRows(env.vault).find(
    (row) => row.runId === spawnedRows[0]!.runId && row.outcome !== null,
  );
  while (outcomeRow === undefined && Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop
    await Bun.sleep(50);
    outcomeRow = readSelfHealReindexRows(env.vault).find(
      (row) => row.runId === spawnedRows[0]!.runId && row.outcome !== null,
    );
  }
  expect(outcomeRow?.outcome).toBe(SELF_HEAL_REINDEX_OUTCOME.completed);
});

test("a search waits for the staging file a running build announced instead of refusing it", async () => {
  env = makeStoreEnv("o2b-first-search-staging-", { dualWrite: false });
  switchDevice(env);
  mkdirSync(join(env.vault, "Notes"), { recursive: true });
  writeFileSync(join(env.vault, "Notes", "godwit.md"), "# Godwit\n\nBar-tailed godwit notes.\n");
  const config = resolveSearchConfig({
    searchOperations,
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    vault: env.vault,
    configPath: env.configPath,
  });
  expect(existsSync(config.dbPath)).toBe(false);

  // A build that has announced its staging file, whose file cannot be
  // read yet: the build publishes the readiness of its staging file
  // before the file carries its schema, so a read that lands in that
  // window finds a file it cannot open.
  mkdirSync(dirname(config.dbPath), { recursive: true });
  const staging = stagingIndexPath(config.dbPath);
  writeFileSync(staging, "");
  const lease = await acquireWriterLease(config.dbPath);
  const recorder = new IndexBuildRecorder(config.dbPath);
  recorder.ready();
  recorder.storeBegins();
  expect(readIndexBuild(config.dbPath)?.phase).toBe("store");

  // The build makes its staging file readable a moment later.
  const readable = Bun.sleep(200).then(async () => {
    const store = await Store.open({ ...config, dbPath: staging }, { mode: "write" });
    await store.close();
  });
  try {
    const outcome = await search(config, {
      query: "godwit",
      limit: 5,
      transportReach: TRANSPORT_REACH.local,
      backgroundBuild,
    });
    await readable;
    // The answer comes from the staging file the build is still filling,
    // and says so: the query is answered, not refused.
    expect(outcome.warnings.some((w) => w.startsWith("the search index is being built"))).toBe(
      true,
    );
  } finally {
    lease.release();
  }
});
