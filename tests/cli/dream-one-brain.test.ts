/**
 * The config a dream entry is given decides every read and write below it
 * (change `dream-one-brain`): the brain the process environment names keeps
 * every byte and lends none, through the real command and the MCP tools.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";

import { dream } from "../helpers/dream.ts";
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import { MCPServer } from "../../src/mcp/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import {
  brainEntries,
  filesHolding,
  makeTwoBrains,
  type TwoBrains,
} from "../helpers/two-brains.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let brains: TwoBrains | null = null;

afterEach(() => {
  brains?.cleanup();
  brains = null;
});

/** Run `act` on the given brain and prove the other one took no part in it. */
async function onGivenBrain(b: TwoBrains, act: () => unknown): Promise<void> {
  const before = brainEntries(b.other);
  await act();
  expect(brainEntries(b.other)).toEqual(before);
  for (const partition of ["shared", "private"]) {
    expect(filesHolding(b.given, partition, b.other.text)).toEqual([]);
  }
}

/** Whether the given brain holds a rule and the consumed signals it came from. */
function learned(b: TwoBrains, partition: "shared" | "private"): void {
  const held = filesHolding(b.given, partition, '"preference-set"');
  expect(held.length).toBeGreaterThan(0);
  expect(filesHolding(b.given, partition, '"consumed"').length).toBeGreaterThan(0);
}

async function callTool(b: TwoBrains, name: string, args: Record<string, unknown>) {
  const server = new MCPServer(
    { vault: b.given.vault, configPath: b.given.configPath },
    { reach: TRANSPORT_REACH.local },
  );
  const answer = (await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  })) as { result?: { isError?: boolean } };
  return answer;
}

describe("a dream entry given a config", () => {
  test("o2b dream run --config learns from and writes to that brain only", async () => {
    const b = (brains = makeTwoBrains());
    await onGivenBrain(b, async () => {
      const run = await runCli(["dream", "run", "--config", b.given.configPath], {
        subprocess: true,
      });
      expect(run.stderr).toBe("");
      expect(run.returncode).toBe(0);
    });
    learned(b, "shared");
    expect(filesHolding(b.given, "shared", '"dream-coverage"').length).toBeGreaterThan(0);
  });

  test("private signals of the other brain never reach the given one", async () => {
    const b = (brains = makeTwoBrains({ private: "other" }));
    await onGivenBrain(b, () => runCli(["dream", "run", "--config", b.given.configPath]));
    learned(b, "shared");
  });

  test("what the given brain learns from private signals stays in its private partition", async () => {
    const b = (brains = makeTwoBrains({ private: "given" }));
    await onGivenBrain(b, () => runCli(["dream", "run", "--config", b.given.configPath]));
    learned(b, "private");
    expect(filesHolding(b.given, "shared", b.given.text)).toEqual([]);
  });

  test("the MCP dream tool of a server started with a config", async () => {
    const b = (brains = makeTwoBrains());
    await onGivenBrain(b, async () => {
      const answer = await callTool(b, "brain_dream", {});
      expect(answer.result?.isError ?? false).toBe(false);
    });
    learned(b, "shared");
  });

  test("the staged MCP routes read and write that brain only", async () => {
    const b = (brains = makeTwoBrains());
    await onGivenBrain(b, async () => {
      const staged = await callTool(b, "brain_dream", { action: "stage" });
      const bundle = JSON.stringify(staged.result);
      expect(staged.result?.isError ?? false).toBe(false);
      expect(bundle).not.toContain("topic-other");
      const runId = (staged.result as unknown as { structuredContent: { run_id: string } })
        .structuredContent.run_id;
      const applied = await callTool(b, "brain_dream", { action: "apply", run_id: runId });
      expect(applied.result?.isError ?? false).toBe(false);
    });
    learned(b, "shared");
  });

  test("a pass started from code with a config", async () => {
    const b = (brains = makeTwoBrains());
    await onGivenBrain(b, () =>
      dream(b.given.vault, {
        now: new Date("2026-05-14T20:00:00Z"),
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: b.given.configPath,
      }),
    );
    learned(b, "shared");
  });

  for (const args of [
    ["owner", "--here"],
    ["queue"],
    ["status"],
    ["agent", "show"],
    ["agent", "set", '["true"]'],
  ]) {
    test(`o2b dream ${args.join(" ")} --config touches that brain only`, async () => {
      const b = (brains = makeTwoBrains());
      await onGivenBrain(b, async () => {
        const run = await runCli(["dream", ...args, "--config", b.given.configPath]);
        expect(run.returncode).toBe(0);
      });
    });
  }
});
