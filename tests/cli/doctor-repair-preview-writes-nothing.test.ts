/**
 * A repair preview (`doctor --repair`) shows what an apply would write and
 * writes nothing itself. On a machine switched to the brain store the pass
 * runs the discipline check, which keeps its report of the day in this
 * machine's state: a preview takes no part in that, and neither does a
 * command that reads only the counts or the semantic verdict of the pass.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { appendFileSync } from "node:fs";

import { appendRecord } from "../../src/core/store/appender.ts";
import { SETTING_SET_KIND } from "../../src/core/store/constants.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { runCli } from "../helpers/run-cli.ts";
import { treeSnapshot } from "../helpers/vault-digest.ts";

let env: StoreEnv;

beforeEach(() => {
  env = makeStoreEnv("o2b-doctor-preview-state-", { legacyTree: false });
  switchDevice(env.storeRoot);
  appendFileSync(env.configPath, 'brain_discipline_report_timezone: "UTC"\n');
  for (const [field, value] of [
    ["enabled", true],
    ["watched_paths", ["Projects"]],
    ["known_agents", ["tester"]],
  ] as const) {
    appendRecord(openStore({ root: env.storeRoot, device: "dev-a" }), {
      partition: "shared",
      stream: "settings",
      kind: SETTING_SET_KIND,
      agent: "operator",
      body: { authority: "human", key: `brain.discipline_report.${field}`, value },
    });
  }
});

afterEach(() => env.cleanup());

test("a repair preview leaves the vault, the store and the machine state as they were", async () => {
  const commandEnv = {
    OPEN_SECOND_BRAIN_CONFIG: env.configPath,
    XDG_STATE_HOME: process.env["XDG_STATE_HOME"] ?? "",
  };
  const run = (...args: string[]) =>
    runCli(["brain", "doctor", "--vault", env.vault, ...args], { env: commandEnv });
  // What every command that opens the store notes about it is there first.
  await runCli(["search", "status"], { env: commandEnv });
  const before = treeSnapshot(env.parent);

  const preview = await run("--repair");
  expect(preview.stderr).toBe("");
  expect(preview.returncode).toBe(0);
  expect(treeSnapshot(env.parent)).toEqual(before);

  // The plain report still runs the check and keeps its result of the day.
  const report = await run("--json");
  expect(report.stdout).toMatch(/discipline-(info|alert)/);
  expect(treeSnapshot(env.parent).join("\n")).toContain("discipline-report");
});

const keptReport = (): boolean => treeSnapshot(env.parent).join("\n").includes("discipline-report");

test.each(["summary", "status", "health", "trigger scan"])(
  "o2b brain %s keeps no report of the day",
  async (verb) => {
    const run = await runCli(["brain", ...verb.split(" "), "--vault", env.vault], {
      env: {
        OPEN_SECOND_BRAIN_CONFIG: env.configPath,
        XDG_STATE_HOME: process.env["XDG_STATE_HOME"] ?? "",
      },
    });
    expect(run.stderr).toBe("");
    expect(run.returncode).toBe(0);
    expect(keptReport()).toBe(false);
  },
);

test("only the plain doctor of the server keeps a report of the day", async () => {
  const server = new MCPServer(
    { vault: env.vault, configPath: env.configPath },
    { reach: TRANSPORT_REACH.local },
  );
  for (const [tool, args] of [
    ["brain_status", {}],
    ["brain_health", {}],
    ["brain_brief", { view: "operator" }],
    ["brain_trigger", { operation: "scan" }],
  ] as const) {
    await server.callTool(tool, args);
    expect([tool, keptReport()]).toEqual([tool, false]);
  }
  await server.callTool("brain_doctor", {});
  expect(keptReport()).toBe(true);
});
