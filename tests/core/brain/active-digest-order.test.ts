import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The order of the confirmed rules in the session digest
 * (`active.ts`): rules about the owner as a person first, then
 * confidence, with ties broken by the owner's authority, the applied
 * count and the newest confirmation, never by the slug. With hundreds of
 * rules at the same confidence the slug used to decide which twenty a
 * session saw (the ones starting with "a" and "b").
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";

import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { activeDigestPathForRead, renderActive } from "../../../src/core/rules/active.ts";
import { appendRecords } from "../../../src/core/store/appender.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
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
  const body = renderActive(env.vault, {
    policy: testRulePolicy,
    configPath: defaultConfigPath(),
  }).body;
  const ids = [...body.matchAll(/^- `(pref-[a-z-]+)`/gmu)].map((m) => m[1]);
  expect(ids).toEqual(["pref-z-person", "pref-m-newer", "pref-b-older", "pref-a-first"]);
});

test("a reader below local reach is ordered by shared records only", async () => {
  await rule(T, "a-first");
  await rule(T, "b-second");
  setSystemTime();
  // A person subject of b-second held in `private` only.
  const store = openStore({ root: env.storeRoot, device: "dev-a" });
  appendRecords(store, [
    {
      partition: "private",
      stream: "events",
      kind: "rule-subject",
      agent: "agent-a",
      body: { authority: "agent", preference: "pref-b-second", about: "person", facet: "tone" },
    },
  ]);
  const ids = (withholdsPrivate: boolean) =>
    [
      ...renderActive(env.vault, {
        policy: testRulePolicy,
        withholdsPrivate,
        configPath: defaultConfigPath(),
      }).body.matchAll(/^- `(pref-[a-z-]+)`/gmu),
    ].map((m) => m[1]);
  expect(ids(false)[0]).toBe("pref-b-second");
  expect(ids(true)).toEqual(["pref-a-first", "pref-b-second"]);
});

test("the digest order reads no stream beyond what the digest read before it", async () => {
  await rule(T, "a-first", { about: "person", facet: "tone" });
  setSystemTime();
  const store = openStore({ root: env.storeRoot, device: "dev-a" });
  appendRecords(store, [
    {
      partition: "shared",
      stream: "pulse",
      kind: "pulse-project",
      agent: "agent-a",
      body: { name: "Atlas", key: "atlas" },
    },
  ]);
  for (const name of readdirSync(store.deviceStateDir)) {
    if (name.startsWith("seen-shards")) rmSync(join(store.deviceStateDir, name), { force: true });
  }
  activeDigestPathForRead(env.vault, { policy: testRulePolicy, configPath: defaultConfigPath() });
  const ledger = readdirSync(store.deviceStateDir)
    .filter((n) => n.startsWith("seen-shards"))
    .map((n) => readFileSync(join(store.deviceStateDir, n), "utf8"))
    .join("\n");
  expect(ledger).not.toContain("pulse/");
  expect(ledger).not.toContain("topics/");
});
