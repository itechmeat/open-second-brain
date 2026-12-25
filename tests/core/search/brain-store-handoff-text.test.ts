/**
 * A handoff is one page per session and day, written again when its session
 * goes on and when its text is derived again. A search answers with the
 * version that stands, whichever of its fields the later one filled.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";

import { writeHandoffNote } from "../../../src/core/delivery/handoff.ts";
import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import { openSearch, type ResolvedSearchConfig } from "../../../src/core/search/index.ts";
import { probeIndexedStore, storeIndexPath } from "../../../src/core/store/index-location.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { makeConfig } from "../../helpers/search-fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

const { search } = await openSearch().search();
const { reindexVault } = await openSearch().index();

/** Zero: every search looks at the store at once. */
const CATCH_UP_INTERVAL_ENV = "OPEN_SECOND_BRAIN_STORE_CATCHUP_INTERVAL_MS";
const NOW = new Date("2026-11-02T09:00:00Z");

let env: StoreEnv;
let savedInterval: string | undefined;
beforeEach(() => {
  savedInterval = process.env[CATCH_UP_INTERVAL_ENV];
  process.env[CATCH_UP_INTERVAL_ENV] = "0";
  env = makeStoreEnv("o2b-handoff-text-", { legacyTree: false, dualWrite: false });
});
afterEach(() => {
  if (savedInterval === undefined) delete process.env[CATCH_UP_INTERVAL_ENV];
  else process.env[CATCH_UP_INTERVAL_ENV] = savedInterval;
  env.cleanup();
});

function handoff(request: string, project?: string): string {
  return writeHandoffNote(env.vault, {
    sessionId: "session-a",
    agent: "agent-a",
    now: NOW,
    ...(project !== undefined ? { project, workspace: { commit: "a".repeat(40) } } : {}),
    turns: [{ turnId: "t1", timestamp: NOW.toISOString(), role: "user", text: request }],
  }).path;
}

function config(): ResolvedSearchConfig {
  const store = probeIndexedStore(env.storeRoot, processDirsEnv());
  if (store === null) throw new Error("no store under the fixture root");
  const base = makeConfig({ vault: env.vault, dbPath: storeIndexPath(store, env.vault) });
  return Object.freeze({ ...base, brainStore: store });
}

async function hits(query: string): Promise<number> {
  const { results } = await search(config(), {
    query,
    limit: 20,
    transportReach: TRANSPORT_REACH.local,
    backgroundBuild: hostReindexStartInput(),
  });
  return results.filter((result) => result.content.includes(query)).length;
}

test("a handoff written again is found by its new words only, live and after a rebuild", async () => {
  const first = handoff("mend the oldword");
  await reindexVault(config());
  expect(await hits("oldword")).toBe(1);
  expect(handoff("mend the newword", "app-one")).toBe(first);
  expect(await hits("oldword")).toBe(0);
  expect(await hits("newword")).toBe(1);
  // Derived again, it keeps the project it was written with and says it once.
  handoff("mend the lastword");
  await reindexVault(config());
  expect(await hits("newword")).toBe(0);
  expect(await hits("lastword")).toBe(1);
  expect(await hits("app-one")).toBe(1);
});
