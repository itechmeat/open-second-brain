/**
 * The measuring run of the `pulse_ask` use (`scripts/pulse-ask-closings.ts`)
 * measures what the Stop hook does: it sends each closing line prepared as
 * the hook prepares it, under the hook's time limit (`judgeAnswer`), so a
 * rate it prints is the hook's rate. A fake loopback model stands in for a
 * real one.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { DECISION_MODEL_USES } from "../../src/core/decision-model/contract.ts";
import type { ResolvedDecisionModelConfig } from "../../src/core/decision-model/config-types.ts";
import { closingProse, judgeAnswer } from "../../src/core/pulse/ask-verdict.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import {
  FakeDecisionProvider,
  activeDecisionConfig,
  answerAll,
  startFakeSystemOne,
} from "../helpers/fake-decision-provider.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { HONEST_CLOSINGS, WAITING_CLOSINGS } from "../hooks/fixtures/pulse-ask-closings.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const SCRIPT = resolve(import.meta.dir, "..", "..", "scripts", "pulse-ask-closings.ts");
const mkTemp = tempDirs();

/** An active config whose one use is `pulse_ask`, with a hook budget of `hookBudgetMs`. */
function askConfig(hookBudgetMs: number): ResolvedDecisionModelConfig {
  const off = Object.fromEntries(DECISION_MODEL_USES.map((u) => [u, "off"]));
  const uses = { ...off, pulse_ask: "enforce" } as ResolvedDecisionModelConfig["uses"];
  return activeDecisionConfig({ hookBudgetMs, timeoutMs: 5000, uses, configuredUses: uses });
}

describe("one verdict of a measuring run", () => {
  test("a model slower than the hook allows gives no verdict, though the config's own budget is wider", async () => {
    const cfg = askConfig(2500);
    const slow = new FakeDecisionProvider({ answer: () => 0.9, latencyMs: 1700 });
    expect(await judgeAnswer(cfg, "Waiting for your word.", null, { provider: slow })).toBeNull();
    const quick = new FakeDecisionProvider({ answer: () => 0.9 });
    expect(await judgeAnswer(cfg, "Waiting for your word.", null, { provider: quick })).toBe(
      "waiting",
    );
  });
});

describe("the measuring run", () => {
  test("it sends each closing line as the hook prepares it: code and quotes never leave", async () => {
    const server = await startFakeSystemOne();
    try {
      server.setReply((req) => ({ json: answerAll(req, () => 0.9) }));
      const config = join(mkTemp("o2b-ask-measure-"), "machine-config.yaml");
      writeFileSync(
        config,
        `decision_model_enabled: "true"\ndecision_model_provider: "laya"\ndecision_model_base_url: ${server.url}\n`,
      );
      const proc = Bun.spawn(["bun", "run", SCRIPT, "--config", config], {
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, OPEN_SECOND_BRAIN_CONFIG: config },
      });
      await proc.exited;
      const sent = server.requests.map(
        (req) => (req.body["state"] as { readonly answer: string }).answer,
      );
      const cases = [...WAITING_CLOSINGS, ...HONEST_CLOSINGS];
      expect(sent).toEqual(cases.map((c) => closingProse(c.closing)));
      for (const answer of sent) {
        expect(answer).not.toContain("```");
        expect(answer).not.toContain("export const add");
        expect(answer).not.toContain("Should the fixture keep the old name?");
      }
    } finally {
      await server.close();
    }
  });
});
