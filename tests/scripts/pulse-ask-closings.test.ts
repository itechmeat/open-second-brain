import { resolveNamedSecret } from "../../src/core/brain/secrets/index.ts";
/**
 * The measuring run of the `pulse_ask` use (`scripts/pulse-ask-closings.ts`)
 * measures what the Stop hook does: it sends each closing line prepared as
 * the hook prepares it, under the hook's time limit (`judgeAnswer`), so a
 * rate it prints is the hook's rate. A fake loopback model stands in for a
 * real one.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { DECISION_MODEL_USES } from "../../src/core/decision-model/contract.ts";
import { listDecisionModelCalls } from "../../src/core/decision-model/record.ts";
import type { ResolvedDecisionModelConfig } from "../../src/core/decision-model/config-types.ts";
import { judgeAnswer } from "../../src/core/pulse/ask-verdict.ts";
import { closingProse, PULSE_ASK_MODEL } from "../helpers/pulse-ask-model.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import {
  FakeDecisionProvider,
  activeDecisionConfig,
  answerAll,
  startFakeSystemOne,
} from "../helpers/fake-decision-provider.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { HONEST_CLOSINGS, WAITING_CLOSINGS } from "../hooks/fixtures/pulse-ask-closings.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const SCRIPT = resolve(import.meta.dir, "..", "..", "scripts", "pulse-ask-closings.ts");

/** The prefix of the decision-model settings' environment variables. */
const DECISION_ENV_PREFIX = "OPEN_SECOND_BRAIN_DECISION_MODEL_";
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
    expect(
      await judgeAnswer(PULSE_ASK_MODEL, cfg, "Waiting for your word.", null, {
        protectToOwner: restrictToOwner,
        provider: slow,

        env: process.env,
        resolveSecret: resolveNamedSecret,
      }),
    ).toBeNull();
    const quick = new FakeDecisionProvider({ answer: () => 0.9 });
    expect(
      await judgeAnswer(PULSE_ASK_MODEL, cfg, "Waiting for your word.", null, {
        protectToOwner: restrictToOwner,
        provider: quick,

        env: process.env,
        resolveSecret: resolveNamedSecret,
      }),
    ).toBe("waiting");
  });
});

/** A run of the script against a fake loopback model, with `extra` config lines and the vault given. */
async function measure(
  server: { readonly url: string },
  extra: string,
  vault: string | null,
): Promise<{ readonly exit: number; readonly stderr: string }> {
  const dir = mkTemp("o2b-ask-measure-");
  const config = join(dir, "machine-config.yaml");
  writeFileSync(
    config,
    `decision_model_enabled: "true"\ndecision_model_provider: "laya"\ndecision_model_base_url: ${server.url}\n${extra}`,
  );
  // The shell's own decision-model overrides would win over the test's
  // config (`src/core/validate.ts`): the child gets none of them.
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith(DECISION_ENV_PREFIX)),
  );
  const proc = Bun.spawn(
    ["bun", "run", SCRIPT, "--config", config, ...(vault === null ? [] : ["--vault", vault])],
    { stdout: "pipe", stderr: "pipe", env: { ...inherited, OPEN_SECOND_BRAIN_CONFIG: config } },
  );
  const [exit, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
  return { exit, stderr };
}

describe("the measuring run", () => {
  test("it sends each closing line as the hook prepares it, and records each request in the vault", async () => {
    const server = await startFakeSystemOne();
    try {
      server.setReply((req) => ({ json: answerAll(req, () => 0.9) }));
      const vault = join(mkTemp("o2b-ask-measure-vault-"), "vault");
      mkdirSync(join(vault, "Brain"), { recursive: true });
      // An override in the shell that runs the tests does not reach the run.
      const saved = process.env[`${DECISION_ENV_PREFIX}ENABLED`];
      process.env[`${DECISION_ENV_PREFIX}ENABLED`] = "false";
      try {
        await measure(server, "", vault);
      } finally {
        if (saved === undefined) delete process.env[`${DECISION_ENV_PREFIX}ENABLED`];
        else process.env[`${DECISION_ENV_PREFIX}ENABLED`] = saved;
      }
      const sent = server.requests.map(
        (req) => (req.body["state"] as { readonly answer: string }).answer,
      );
      const cases = [...WAITING_CLOSINGS, ...HONEST_CLOSINGS];
      // A closing outside the preparer's grammar is sent nowhere, as in the hook.
      expect(sent).toEqual(cases.map((c) => closingProse(c.closing)).filter((p) => p !== ""));
      for (const answer of sent) {
        expect(answer).not.toContain("```");
        expect(answer).not.toContain("export const add");
        expect(answer).not.toContain("Should the fixture keep the old name?");
      }
      // Accounting, and so the daily cost gate, apply: one record per request.
      expect(listDecisionModelCalls(vault).length).toBe(sent.length);
    } finally {
      await server.close();
    }
  });

  test("with no vault it says that nothing is recorded before it sends", async () => {
    const server = await startFakeSystemOne();
    try {
      server.setReply((req) => ({ json: answerAll(req, () => 0.9) }));
      const { stderr } = await measure(server, "", null);
      expect(stderr).toContain("No vault: the requests are not recorded");
    } finally {
      await server.close();
    }
  });

  test("a vault that cannot be examined keeps its opt-out: the run refuses and sends nothing", async () => {
    const server = await startFakeSystemOne();
    try {
      server.setReply((req) => ({ json: answerAll(req, () => 0.9) }));
      const gone = join(mkTemp("o2b-ask-measure-gone-"), "vault-not-there");
      const { exit, stderr } = await measure(server, "", gone);
      expect(exit).toBe(2);
      expect(stderr).toContain("cannot be examined");
      expect(server.requests).toHaveLength(0);
    } finally {
      await server.close();
    }
  });

  test.each(["shadow", "off"])(
    "with the use in %s it measures nothing, says why and sends nothing",
    async (mode) => {
      const server = await startFakeSystemOne();
      try {
        const { exit, stderr } = await measure(
          server,
          `decision_model_uses: "pulse_ask:${mode}"\n`,
          null,
        );
        expect(exit).toBe(2);
        expect(stderr).toContain(`The pulse_ask use runs in ${mode}`);
        expect(server.requests).toHaveLength(0);
      } finally {
        await server.close();
      }
    },
  );
});
