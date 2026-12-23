/**
 * The commands that hold something while they run, and a search group that
 * cannot be loaded: no interrupt listener stays behind, a self-heal run
 * records its failure, and the explorer answers by name and only on the
 * route that needs the group.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

test("an install whose search groups cannot be loaded writes nothing", async () => {
  const host = join(tmp, ".cursor", "mcp.json");
  const args = ["install", "--target", "cursor", "--apply", "--yes", "--vault", vault];
  const refused = await run([...args, "--config", config], "config");
  expect(refused.asked).toContain("config");
  expect(refused.exitCode).not.toBe(0);
  expect(refused.stderr).toContain(REFUSED_LOAD);
  expect(existsSync(host)).toBe(false);
});

test("an install check shows its results when the ownership cannot be measured", async () => {
  const args = ["install", "--target", "cursor", "--vault", vault, "--config", config];
  expect((await run([...args, "--apply", "--yes"], "gaps")).exitCode).toBe(0);
  const check = await run([...args, "--check", "--json"], "config");
  expect(check.stderr).toContain(`the data ownership could not be measured: ${REFUSED_LOAD}`);
  expect(check.stdout).toContain('"cursor"');
  expect(check.exitCode).not.toBe(0);
});

test.each([
  ["refresh", "freshness"],
  ["page lint", "upkeep.pageLint"],
] as const)(
  "an append whose %s group cannot be loaded leaves the note as it was",
  async (_, group) => {
    const before = readFileSync(join(vault, "a.md"), "utf8");
    const append = (refused: ReadonlyArray<typeof group>) =>
      runWithRefusedLoad("tests/helpers/mcp-route-child.ts", [], refused, {
        ...childOptions(),
        input: JSON.stringify({
          vault,
          configPath: config,
          name: "brain_append_note",
          args: { path: "a.md", content: "An added line." },
        }),
      });
    const result = await append([group]);
    expect(result.asked).toContain(group);
    expect(JSON.parse(result.stdout)).toMatchObject({ isError: true });
    expect(readFileSync(join(vault, "a.md"), "utf8")).toBe(before);
    // With every group at hand the same append is carried out.
    expect(JSON.parse((await append([])).stdout).isError).not.toBe(true);
    expect(readFileSync(join(vault, "a.md"), "utf8")).toContain("An added line.");
  },
);

test("a pack whose groups cannot be loaded records no demand", async () => {
  writeFileSync(config, `vault: ${vault}\nrecall_gate_telemetry: "true"\n`);
  const demandLogs = () =>
    readdirSync(vault, { recursive: true, encoding: "utf8" }).filter((path) =>
      path.includes("query-demand"),
    );
  const pack = (refused: ReadonlyArray<SearchGroupName>) =>
    runWithRefusedLoad("tests/helpers/mcp-route-child.ts", [], refused, {
      ...childOptions(),
      input: JSON.stringify({
        vault,
        configPath: config,
        name: "brain_context_pack",
        args: {
          query: "quantum entanglement",
          max_tokens: 1000,
          recall_scores: [],
          match_quality: 0,
        },
      }),
    });
  for (const group of ["packStamp", "recallTelemetry"] as const) {
    // oxlint-disable-next-line no-await-in-loop -- the runs share one vault
    const refused = await pack([group]);
    expect(refused.asked).toContain(group);
    expect(JSON.parse(refused.stdout)).toMatchObject({ isError: true });
    expect(demandLogs()).toEqual([]);
  }
  expect(JSON.parse((await pack([])).stdout)).toMatchObject({ isError: false });
  expect(demandLogs()).not.toEqual([]);
});

test("a doctor whose archive check cannot be loaded names the failure", async () => {
  const result = await runWithRefusedLoad(
    "src/cli/main.ts",
    ["brain", "doctor", "--json", "--vault", vault],
    ["upkeep.captureScope"],
    childOptions(),
  );
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain(`doctor failed: ${REFUSED_LOAD}`);
});

test("a status report survives a store group that cannot be loaded", async () => {
  const result = await run(
    ["status", "--vault", vault, "--config", config, "--json"],
    "storeFiles",
  );
  expect(result.asked).toContain("storeFiles");
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    config_exists: true,
    store: { error: REFUSED_LOAD },
  });
});

test("a query whose renderer cannot be loaded refreshes no index", async () => {
  const result = await run(
    ["search", "query", "beta", "--auto-refresh", "--vault", vault],
    "render",
  );
  expect(result.exitCode).not.toBe(0);
  expect(result.asked).toContain("render");
  expect(result.asked).not.toContain("index");
});

test("a command names itself when its search group cannot be loaded", async () => {
  const rows: ReadonlyArray<readonly [ReadonlyArray<string>, SearchGroupName, string]> = [
    [["brain", "status"], "stamp", "status failed"],
    [["brain", "health"], "stamp", "health failed"],
    [["brain", "doctor"], "stamp", "doctor failed"],
    [["brain", "trigger", "scan"], "stamp", "error:"],
    [["brain", "context-pack", "--max-tokens", "100"], "packStamp", "context-pack failed"],
    [["brain", "anticipate", "--session", "s", "--refresh"], "focus", "anticipate failed"],
    [["brain", "maintenance", "run"], "capability", "maintenance run failed"],
    [["brain", "attest", "sign"], "stamp", "brain attest sign failed"],
    [["brain", "bridges", "discover"], "config", "bridges"],
    [["brain", "clusters", "run"], "config", "clusters"],
    [["brain", "truth", "events", "--since", "1d"], "timeRange", "truth"],
    [
      ["brain", "recall-telemetry", "summary"],
      "recallTelemetry",
      "recall-telemetry summary failed",
    ],
    [["brain", "migrate-store", "--dry-run"], "render", "render the brain store migration plan"],
  ];
  const answers = await Promise.all(
    rows.map(async ([args, group]) => await run([...args, "--vault", vault], group)),
  );
  for (const [index, [args, group, named]] of rows.entries()) {
    const { asked, exitCode, stderr } = answers[index]!;
    expect([args, asked.includes(group), exitCode]).toEqual([args, true, 1]);
    expect(stderr).toContain(named);
    expect(stderr).toContain(REFUSED_LOAD);
    // An answer of the command, not the trace of an uncaught error.
    expect(stderr).not.toContain("    at ");
  }
});

test("an operation that reads no search group answers while the groups are refused", async () => {
  const commands: ReadonlyArray<ReadonlyArray<string>> = [
    ["brain", "maintenance", "status", "--json"],
    ["brain", "clusters", "list"],
    ["brain", "bridges", "list"],
    ["brain", "trigger", "list"],
    ["brain", "recall-telemetry", "gate-list"],
  ];
  const answers = await Promise.all(
    commands.map((args) =>
      runWithRefusedLoad("src/cli/main.ts", [...args, "--vault", vault], ["*"], childOptions()),
    ),
  );
  expect(answers.map(({ asked, exitCode }) => ({ asked, exitCode }))).toEqual(
    commands.map(() => ({ asked: [], exitCode: 0 })),
  );
});
