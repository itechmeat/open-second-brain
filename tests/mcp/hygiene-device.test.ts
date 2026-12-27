import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * The hygiene tool supplies the device id of the claim ledger
 * (`HygieneApplyOptions.resolveDeviceId`): the claim a resolved supersede
 * finding appends lands in this device's claim shard.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bootstrapBrain } from "../../src/core/install/init.ts";
import { runHygieneScan } from "../../src/core/upkeep/hygiene/scan.ts";
import { appendClaimEvent } from "../../src/core/claims/truth/store.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../src/mcp/index.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import { resolverLine } from "../helpers/resolver-command.ts";
import { hygieneScanPort } from "../helpers/upkeep-ports.ts";

const DEVICE = "laptop-7";
let vault: string;
let resolverDir: string;
let savedDevice: string | undefined;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-hygiene-device-tool-"));
  resolverDir = mkdtempSync(join(tmpdir(), "o2b-hygiene-device-tool-resolver-"));
  bootstrapBrain(vault);
  savedDevice = process.env["O2B_DEVICE_ID"];
  process.env["O2B_DEVICE_ID"] = DEVICE;
});

afterEach(() => {
  if (savedDevice === undefined) delete process.env["O2B_DEVICE_ID"];
  else process.env["O2B_DEVICE_ID"] = savedDevice;
  rmSync(vault, { recursive: true, force: true });
  rmSync(resolverDir, { recursive: true, force: true });
});

test("brain_hygiene apply appends the resolved claim to this device's claim shard", async () => {
  const seed = { resolveDeviceId: () => "seed" };
  for (const [ts, value, source] of [
    ["2026-06-01T10:00:00Z", "Berlin", "[[note-a]]"],
    ["2026-06-05T10:00:00Z", "Lisbon", "[[note-b]]"],
  ] as const) {
    appendClaimEvent(
      vault,
      { ts, agent: "agent-a", entity: "acme", aspect: "hq", value, source },
      seed,
    );
  }
  const finding = runHygieneScan(vault, {
    operations: hygieneScanPort,
    detectors: ["conflicts"],
    now: new Date(),
    configPath: defaultConfigPath(),
  }).findings[0]!;
  const verdicts = {
    verdicts: { [finding.id]: { action: "supersede", winner_value: "Lisbon", rationale: "later" } },
  };
  const script = join(resolverDir, "resolver.mjs");
  writeFileSync(script, `console.log(${JSON.stringify(JSON.stringify(verdicts))});\n`);
  const machineConfig = join(resolverDir, "config.yaml");
  writeFileSync(machineConfig, resolverLine(`"${process.execPath}" "${script}"`));

  const server = new MCPServer({ vault, configPath: machineConfig });
  await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "hygiene-device-test", version: "0" },
    },
  });
  await server.handleRequest({ jsonrpc: JSONRPC_VERSION, method: "notifications/initialized" });
  const res = (await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 2,
    method: "tools/call",
    params: {
      name: "brain_hygiene",
      arguments: { mode: "apply", detectors: ["conflicts"], ids: [finding.id] },
    },
  })) as { error?: { message: string }; result?: { isError?: boolean } };
  expect(res.error).toBeUndefined();
  expect(res.result?.isError).not.toBe(true);
  const shard = join(vault, "Brain", "truth", `claims.${DEVICE}.jsonl`);
  expect(existsSync(shard)).toBe(true);
  expect(readFileSync(shard, "utf8")).toContain("[[hygiene-resolver]]");
});
