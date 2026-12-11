/**
 * The order of the confirmed rules in the session digest
 * (`active.ts`): rules about the owner as a person first, then
 * confidence, with ties broken by the owner's authority, the applied
 * count and the newest confirmation, never by the slug. With hundreds of
 * rules at the same confidence the slug used to decide which twenty a
 * session saw (the ones starting with "a" and "b").
 */
import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";

import { renderActive } from "../../../src/core/brain/active.ts";
import { toolBrainFeedback } from "../../../src/mcp/brain/feedback-tool.ts";
import type { ServerContext } from "../../../src/mcp/tool-contract.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

let env: StoreEnv;
beforeEach(() => {
  env = makeStoreEnv("o2b-digest-order-", { legacyTree: false, dualWrite: false });
});
afterEach(() => {
  setSystemTime();
  env.cleanup();
});

const T = Date.UTC(2026, 11, 1, 9, 0, 0);

async function rule(at: number, topic: string, extra: Record<string, unknown> = {}) {
  setSystemTime(new Date(at));
  await toolBrainFeedback(
    {
      vault: env.vault,
      vaultOrNull: env.vault,
      configPath: env.configPath,
      repoRoot: null,
      agentName: "agent-a",
    } as ServerContext,
    {
      topic,
      signal: "positive",
      principle: `The rule ${topic}, invented for the test.`,
      force_confirmed: true,
      agent: "agent-a",
      ...extra,
    },
  );
}

test("person rules first, then the newest at equal confidence, never the slug", async () => {
  await rule(T, "a-first");
  await rule(T + 3_600_000, "b-older", { about: "environment" });
  await rule(T + 7_200_000, "m-newer", { about: "environment" });
  await rule(T + 60_000, "z-person", { about: "person", facet: "tone" });
  setSystemTime();
  const body = renderActive(env.vault).body;
  const ids = [...body.matchAll(/^- `(pref-[a-z-]+)`/gmu)].map((m) => m[1]);
  expect(ids).toEqual(["pref-z-person", "pref-m-newer", "pref-b-older", "pref-a-first"]);
});
