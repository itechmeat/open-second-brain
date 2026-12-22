/**
 * The commands that hold something while they run, and a search group that
 * cannot be loaded: no interrupt listener stays behind, a self-heal run
 * records its failure, and the explorer answers by name and only on the
 * route that needs the group.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  SELF_HEAL_REINDEX_OUTCOME,
  readSelfHealReindexRows,
} from "../../src/core/maintenance/self-heal-reindex.ts";
import type { SearchGroupName } from "../../src/core/search/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { homeEnv } from "../helpers/platform.ts";
import { REFUSED_LOAD, runWithRefusedLoad } from "../helpers/refused-search-load.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let tmp: string;
let vault: string;
let config: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-command-refused-load-"));
  vault = join(tmp, "vault");
  config = join(tmp, "config.yaml");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  writeFileSync(join(vault, "a.md"), "# A\n\nA note.\n");
  writeFileSync(config, `vault: ${vault}\n`);
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const childOptions = () => ({
  cwd: tmp,
  env: { ...homeEnv(tmp), HOME: tmp, OPEN_SECOND_BRAIN_CONFIG: config },
});

function run(args: ReadonlyArray<string>, refused: SearchGroupName) {
  return runWithRefusedLoad("src/cli/main.ts", args, [refused], childOptions());
}

describe("an interruptible command leaves no listener behind", () => {
  const rows: ReadonlyArray<readonly [string, SearchGroupName]> = [
    ["index", "index"],
    ["reindex", "index"],
    ["vector-backfill", "vectorBackfill"],
  ];
  for (const [verb, group] of rows) {
    test(`search ${verb}`, async () => {
      const result = await run(["search", verb, "--vault", vault], group);
      expect(result.asked).toContain(group);
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toContain(REFUSED_LOAD);
      // Libraries of the process keep listeners of their own: the same command
      // that fails before it can hold anything shows how many.
      const before = await run(["search", verb, "--vault", vault], "config");
      expect(before.exitCode).not.toBe(0);
      expect(result.interruptListeners).toBe(before.interruptListeners);
    });
  }
});

test("a self-heal run records the failed load under its run id", async () => {
  const args = ["search", "reindex", "--vault", vault, "--self-heal", "run-1"];
  const result = await run(args, "index");
  expect(result.exitCode).not.toBe(0);
  const rows = readSelfHealReindexRows(vault).filter((row) => row.runId === "run-1");
  expect(rows.map((row) => row.outcome)).toEqual([SELF_HEAL_REINDEX_OUTCOME.failed]);
});

test("the explorer asks for the recall telemetry on its counts route alone", async () => {
  const answers = await Promise.all(
    ["/", "/status.json", "/missing", "/counts.json"].map(async (path) => {
      const result = await runWithRefusedLoad(
        "tests/helpers/explorer-route-child.ts",
        [vault, config, path],
        ["recallTelemetry"],
        childOptions(),
      );
      expect(result.exitCode).toBe(0);
      const answer = JSON.parse(result.stdout) as { status: number; body: string };
      return { path, ...answer, asked: result.asked.includes("recallTelemetry") };
    }),
  );
  expect(answers.map(({ path, status, asked }) => ({ path, status, asked }))).toEqual([
    { path: "/", status: 200, asked: false },
    { path: "/status.json", status: 200, asked: false },
    { path: "/missing", status: 404, asked: false },
    { path: "/counts.json", status: 500, asked: true },
  ]);
  expect(JSON.parse(answers[3]!.body)).toEqual({ error: `/counts.json: ${REFUSED_LOAD}` });
});
