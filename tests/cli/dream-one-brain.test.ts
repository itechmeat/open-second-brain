/**
 * The config a dream entry is given decides every read and write below it
 * (change `dream-one-brain`): the brain the process environment names keeps
 * every byte and lends none, through the real command and the MCP tools.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { dream } from "../helpers/dream.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../src/core/paths/index.ts";
import { REDACTION_PLACEHOLDER } from "../../src/core/redactor.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import { MCPServer } from "../../src/mcp/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { runCli, type RunCliOptions } from "../helpers/run-cli.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import {
  anyFileHolding,
  brainEntries,
  filesHolding,
  makeTwoBrains,
  yesterday,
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
  // The scan finds a text a brain does hold.
  expect(anyFileHolding(b.other, b.other.text).length).toBeGreaterThan(0);
  expect(anyFileHolding(b.given, b.other.text)).toEqual([]);
}

/** `o2b dream <args> --config <given>` while the environment names the other brain. */
function dreamCli(b: TwoBrains, args: ReadonlyArray<string>, opts: RunCliOptions = {}) {
  return runCli(["dream", ...args, "--config", b.given.configPath], {
    ...opts,
    env: { ...opts.env, OPEN_SECOND_BRAIN_CONFIG: b.other.configPath },
  });
}

/** Whether the given brain holds a rule and the consumed signals it came from. */
function learned(b: TwoBrains, partition: "shared" | "private"): void {
  const held = filesHolding(b.given, partition, '"preference-set"');
  expect(held.length).toBeGreaterThan(0);
  expect(filesHolding(b.given, partition, '"consumed"').length).toBeGreaterThan(0);
}

/** A server started with the given brain's config. */
const serverOf = (b: TwoBrains, reach: TransportReach = TRANSPORT_REACH.local) =>
  new MCPServer({ vault: b.given.vault, configPath: b.given.configPath }, { reach });

interface ToolAnswer {
  result?: { isError?: boolean; content: Array<{ text: string }> };
}

async function callTool(
  b: TwoBrains,
  name: string,
  args: Record<string, unknown>,
  server = serverOf(b),
): Promise<ToolAnswer> {
  return (await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  })) as ToolAnswer;
}

describe("a dream entry given a config", () => {
  test("o2b dream run --config learns from and writes to that brain only", async () => {
    const b = (brains = makeTwoBrains({ day: yesterday() }));
    await onGivenBrain(b, async () => {
      const run = await dreamCli(b, ["run"], { subprocess: true });
      expect(run.stderr).toBe("");
      expect(run.returncode).toBe(0);
    });
    learned(b, "shared");
    expect(filesHolding(b.given, "shared", '"dream-coverage"').length).toBeGreaterThan(0);
  });

  test("private signals of the other brain never reach the given one", async () => {
    const b = (brains = makeTwoBrains({ day: yesterday(), private: "other" }));
    await onGivenBrain(b, () => dreamCli(b, ["run"]));
    learned(b, "shared");
  });

  test("what the given brain learns from private signals stays in its private partition", async () => {
    const b = (brains = makeTwoBrains({ day: yesterday(), private: "given" }));
    await onGivenBrain(b, () => dreamCli(b, ["run"]));
    learned(b, "private");
    expect(filesHolding(b.given, "shared", b.given.text)).toEqual([]);
  });

  test("the MCP dream tool of a server started with a config", async () => {
    const b = (brains = makeTwoBrains({ day: yesterday() }));
    await onGivenBrain(b, async () => {
      const answer = await callTool(b, "brain_dream", {});
      expect(answer.result?.isError ?? false).toBe(false);
    });
    learned(b, "shared");
  });

  test("the staged MCP routes read and write that brain only", async () => {
    const b = (brains = makeTwoBrains({ day: yesterday() }));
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

  test("a resource of a server started with a config", async () => {
    const b = (brains = makeTwoBrains());
    await onGivenBrain(b, async () => {
      const read = async (topic: string) =>
        JSON.stringify(
          await serverOf(b).handleRequest({
            jsonrpc: JSONRPC_VERSION,
            id: 1,
            method: "resources/read",
            params: { uri: `o2b://rule-topic/${topic}` },
          }),
        );
      expect(await read("topic-given")).toContain(b.given.text);
      expect(await read("topic-other")).not.toContain(b.other.text);
    });
  });

  test("a large result is parked beside the given brain and fetched back from there", async () => {
    const b = (brains = makeTwoBrains());
    for (let i = 0; i < 40; i++) {
      writeFileSync(join(b.given.vault, `Budgeted page number ${i}.md`), `# Page ${i}\n`);
    }
    await onGivenBrain(b, async () => {
      const server = serverOf(b);
      const big = await callTool(b, "second_brain_query", { pattern: "Budgeted" }, server);
      const preview = JSON.parse(big.result!.content[0]!.text) as { artifact_id: string };
      expect(preview.artifact_id).toBeString();
      const { artifact_id } = preview;
      const back = await callTool(b, "brain_artifact_get", { artifact_id }, server);
      expect(back.result?.isError ?? false).toBe(false);
      expect(back.result!.content[0]!.text).toContain("Budgeted page number 39");
    });
  });

  test("an error is worded with the config the server was given", async () => {
    const b = (brains = makeTwoBrains());
    const value = fakeCredential("kappa-lambda-", "omicron-sigma-tau-upsilon");
    appendFileSync(b.given.configPath, 'quiet_ref: "$secret:TWO_BRAINS_REF"\n');
    process.env["TWO_BRAINS_REF"] = value;
    try {
      await onGivenBrain(b, async () => {
        const server = serverOf(b, TRANSPORT_REACH.remote);
        const answer = await callTool(b, "brain_artifact_get", { artifact_id: value }, server);
        expect(answer.result?.isError).toBe(true);
        expect(answer.result!.content[0]!.text).toBe(
          `unknown or expired artifact_id: ${REDACTION_PLACEHOLDER}`,
        );
      });
    } finally {
      delete process.env["TWO_BRAINS_REF"];
    }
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
        const run = await dreamCli(b, args);
        expect(run.returncode).toBe(0);
      });
    });
  }
});
