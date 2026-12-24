import { testRulePolicy } from "../helpers/rule-policy.ts";
import { readDeviceId } from "../../src/core/config.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bootstrapBrain } from "../../src/core/install/init.ts";
import { processedSignalPath, signalPath } from "../../src/core/brain/paths.ts";
import { writeSignal } from "../../src/core/rules/signal.ts";
import { BRAIN_TOOLS } from "../../src/mcp/brain-tools.ts";

let vault: string;
let ctx: { vault: string; configPath: string };

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-retention-mcp-"));
  mkdirSync(vault, { recursive: true });
  // The vault registers itself: a config written into the vault and passed
  // explicitly keeps this file off the machine-level config lookup, whose
  // answer depends on which other test files share this shard's process.
  ctx = { vault, configPath: join(vault, "config.yaml") };
  writeFileSync(ctx.configPath, `vault: ${vault}\n`);
  bootstrapBrain(vault, { configPath: ctx.configPath });
  writeSignal(
    vault,
    {
      topic: "discarded-signal",
      signal: "negative",
      agent: "test",
      principle: "old one-off signal",
      created_at: "2026-04-01T00:00:00Z",
      date: "2026-04-01",
      slug: "discarded-signal",
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
  );
  renameSync(
    signalPath(vault, "2026-04-01", "discarded-signal"),
    processedSignalPath(vault, "2026-04-01", "discarded-signal"),
  );
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

describe("brain_retention MCP tool", () => {
  test("is registered and returns recommendations", async () => {
    const tool = BRAIN_TOOLS.find((entry) => entry.name === "brain_retention");
    expect(tool).toBeDefined();
    const out = (await tool!.handler(ctx as any, {
      now: "2026-05-28T00:00:00Z",
    })) as Record<string, unknown>;
    expect((out["summary"] as Record<string, unknown>)["prune"]).toBe(1);
  });

  test("rejects malformed now", async () => {
    const tool = BRAIN_TOOLS.find((entry) => entry.name === "brain_retention");
    expect(tool).toBeDefined();
    await expect(tool!.handler(ctx as any, { now: "not-a-date" })).rejects.toMatchObject({
      code: -32602,
    });
  });
});
