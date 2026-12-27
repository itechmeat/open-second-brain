import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * The hygiene apply command supplies the device id of the claim ledger
 * (`HygieneApplyOptions.resolveDeviceId`): the claim a resolved supersede
 * finding appends lands in this device's claim shard.
 */

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bootstrapBrain } from "../../src/core/install/init.ts";
import { runHygieneScan } from "../../src/core/upkeep/hygiene/scan.ts";
import { appendClaimEvent } from "../../src/core/claims/truth/store.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { resolverLine } from "../helpers/resolver-command.ts";
import { runCli } from "../helpers/run-cli.ts";
import { hygieneScanPort } from "../helpers/upkeep-ports.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const DEVICE = "laptop-7";
let vault: string;
let resolverDir: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-hygiene-device-"));
  resolverDir = mkdtempSync(join(tmpdir(), "o2b-hygiene-device-resolver-"));
  bootstrapBrain(vault);
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
  rmSync(resolverDir, { recursive: true, force: true });
});

test("hygiene apply appends the resolved claim to this device's claim shard", async () => {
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

  const r = await runCli(
    [
      "brain",
      "hygiene",
      "apply",
      "--vault",
      vault,
      "--detectors",
      "conflicts",
      "--ids",
      finding.id,
      "--json",
    ],
    { env: { O2B_DEVICE_ID: DEVICE, OPEN_SECOND_BRAIN_CONFIG: machineConfig } },
  );
  expect(r.returncode).toBe(0);
  const shard = join(vault, "Brain", "truth", `claims.${DEVICE}.jsonl`);
  expect(existsSync(shard)).toBe(true);
  expect(readFileSync(shard, "utf8")).toContain("[[hygiene-resolver]]");
});
