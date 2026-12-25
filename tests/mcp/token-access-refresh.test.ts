/**
 * A search with a token that may only read still brings a stale or missing
 * index up to date, and the background run it starts leaves no record of
 * itself: no metric row and no device id in the configuration. The run is
 * a real child process here, waited for until it has ended. For a token
 * that may write the same run is recorded.
 */
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { listMetrics } from "../../src/core/audit/metrics.ts";
import { FRESHEN_CLAIM_FILE } from "../../src/core/brain/path-constants.ts";
import { TRANSPORT_REACH, withConfigFile } from "../../src/core/paths/index.ts";
import { processDirsEnv, restrictToOwner } from "../../src/core/runtime/index.ts";
import { openSearch } from "../../src/core/search/index.ts";
import type { RequestIdentity } from "../../src/core/serving/index.ts";
import { toolOutcome, type McpHarness } from "../helpers/in-process-mcp.ts";
import { searchOperations } from "../helpers/search-ports.ts";
import {
  READER,
  WRITER,
  changed,
  seededBrains,
  send,
  serverOf,
  withUntouchedConfig,
  type Args,
} from "../helpers/token-access-brain.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// A brain is built on disk and a child is started for each test.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 2);

const seededBrain = seededBrains();

const INTERVAL_ENV = "OPEN_SECOND_BRAIN_SEARCH_FRESHEN_INTERVAL_S";
let interval: string | undefined;
beforeEach(() => {
  interval = process.env[INTERVAL_ENV];
  process.env[INTERVAL_ENV] = "1";
});
afterEach(() => {
  if (interval === undefined) delete process.env[INTERVAL_ENV];
  else process.env[INTERVAL_ENV] = interval;
});

/** The index file the searches of `h` answer from. */
async function indexOf(h: McpHarness): Promise<string> {
  const { resolveSearchConfig } = await openSearch().config();
  return resolveSearchConfig({
    searchOperations,
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    vault: h.vault,
    configPath: h.configPath,
  }).dbPath;
}

/** What the last background run said about itself in the index folder `dir`; empty before the first. */
function lastRun(dir: string): Args {
  const path = join(dir, "freshen-state.json");
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Args) : {};
}

async function until(what: string, holds: () => boolean): Promise<void> {
  const deadline = Date.now() + CLI_SPAWN_BUDGET_MS;
  while (!holds()) {
    if (Date.now() > deadline) throw new Error(`${what} did not happen in time`);
    // eslint-disable-next-line no-await-in-loop
    await Bun.sleep(50);
  }
}

const search = async (h: McpHarness, identity: RequestIdentity): Promise<void> => {
  const params = { name: "brain_search", arguments: { query: "lattice widgets" } };
  const server = serverOf(h, TRANSPORT_REACH.local);
  const outcome = toolOutcome(await send(server, "tools/call", params, identity));
  expect([outcome.isError, outcome.text.includes("lattice")]).toEqual([false, true]);
};

/** Makes the index old and one note new, searches, and waits for the run the search started. */
async function staleSearch(h: McpHarness, identity: RequestIdentity, note: string): Promise<void> {
  const index = await indexOf(h);
  const db = new Database(index);
  db.query("UPDATE index_state SET value = ? WHERE key = ?").run(
    "2026-01-01T00:00:00.000Z",
    "last_indexed_at",
  );
  db.close();
  writeFileSync(join(h.vault, "notes", `${note}.md`), `# ${note}\n\nA new lattice widget.\n`);
  const dir = dirname(index);
  const earlier = lastRun(dir)["lastRunAt"];
  await search(h, identity);
  await until(
    "the background run",
    () => lastRun(dir)["lastRunAt"] !== earlier && !existsSync(join(dir, FRESHEN_CLAIM_FILE)),
  );
  expect(lastRun(dir)).toMatchObject({ lastOutcome: "completed", failures: 0 });
  expect(Number(lastRun(dir)["lastChanged"])).toBeGreaterThan(0);
}

/** What `run` changed, the note it adds left out. */
async function changesOf(
  bytes: () => ReadonlyMap<string, string>,
  run: () => Promise<void>,
): Promise<string[]> {
  const before = bytes();
  await run();
  return changed(before, bytes()).filter((path) => !path.startsWith("root/vault/notes"));
}

for (const [layout, files] of [
  ["files of the vault", true],
  ["the brain store", false],
] as const) {
  describe(`a brain kept in ${layout}`, () => {
    test("a stale index is refreshed for a token that may only read, without a record", async () => {
      const { h, bytes } = await seededBrain(files);
      await withUntouchedConfig(h, async () => {
        expect(await changesOf(bytes, () => staleSearch(h, READER, "one"))).toEqual([]);
        const recorded = await changesOf(bytes, () => staleSearch(h, WRITER, "two"));
        expect(recorded).toContain("root/config.yaml");
        expect(readFileSync(h.configPath, "utf8")).toContain("device_id:");
        expect(recorded.some((path) => path !== "root/config.yaml")).toBe(true);
      });
    });

    test("a missing index is built for a token that may only read, without a record", async () => {
      const { h, bytes } = await seededBrain(files);
      const index = await indexOf(h);
      await withUntouchedConfig(h, async () => {
        const build = async (identity: RequestIdentity): Promise<string[]> => {
          for (const name of readdirSync(dirname(index))) {
            rmSync(join(dirname(index), name), { recursive: true, force: true });
          }
          return await changesOf(bytes, async () => {
            await search(h, identity);
            await until("the first build", () => existsSync(index));
            // The run writes its outcome after the index is in place.
            await until("its end", () => !readdirSync(dirname(index)).some((n) => /lock/u.test(n)));
            await Bun.sleep(500);
          });
        };
        expect(await build(READER)).toEqual([]);
        // The same wait is long enough to see what the run of a writer's search says at its end.
        await build(WRITER);
        const rows = withConfigFile(h.configPath, () =>
          listMetrics(h.vault, { surface: "self_heal_reindex" }),
        );
        expect(rows.map((row) => row.payload["outcome"])).toContain("completed");
      });
    });
  });
}
