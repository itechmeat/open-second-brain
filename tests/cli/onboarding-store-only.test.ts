/**
 * The onboarding checklist of a store-only machine: a fresh vault's
 * scaffold is the brain store (never `o2b brain init`, which would make
 * the machine a legacy one again), and a store that exists but cannot be
 * read points to the doctor, not to an init that would refuse it.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { buildOnboardingChecklist } from "../../src/cli/onboarding.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

const step = async (vault: string | null, id: string, configPath: string) =>
  (await buildOnboardingChecklist(vault, { configPath })).steps.find((s) => s.id === id);

describe("onboarding on a store-only machine", () => {
  test("a fresh vault with a store is scaffolded; without one it is pointed at o2b init --vault", async () => {
    env = makeStoreEnv("o2b-onboard-fresh-", { legacyTree: false });
    expect(await step(env.vault, "scaffold_brain", env.configPath)).toMatchObject({ done: true });
    env.cleanup();
    env = makeStoreEnv("o2b-onboard-fresh-nostore-", { legacyTree: false, partitions: [] });
    const scaffold = await step(env.vault, "scaffold_brain", env.configPath);
    expect(scaffold?.done).toBe(false);
    expect(scaffold?.command).toBe(`o2b init --vault "${env.vault}"`);
  });

  test("an unreadable store points to the doctor", async () => {
    env = makeStoreEnv("o2b-onboard-broken-", { legacyTree: false, configureVault: false });
    writeFileSync(join(env.storeRoot, "shared", "store.json"), "{");
    const created = await step(null, "store_initialized", env.configPath);
    expect(created?.done).toBe(false);
    expect(created?.command).toBe("o2b doctor");
  });

  test("a fresh vault whose store cannot be read points to the doctor too", async () => {
    env = makeStoreEnv("o2b-onboard-fresh-broken-", { legacyTree: false });
    writeFileSync(join(env.storeRoot, "shared", "store.json"), "{");
    const scaffold = await step(env.vault, "scaffold_brain", env.configPath);
    expect(scaffold?.done).toBe(false);
    expect(scaffold?.command).toBe("o2b doctor");
    expect(scaffold?.hint).toContain("cannot be read");
  });

  test.skipIf(process.platform === "win32")(
    "a vault path a shell would expand is quoted so the command runs as shown",
    async () => {
      env = makeStoreEnv("o2b-onboard-quote-", { legacyTree: false, partitions: [] });
      const odd = join(env.parent, "it's $HOME");
      const scaffold = await step(odd, "scaffold_brain", env.configPath);
      expect(scaffold?.command).toBe(`o2b init --vault '${odd.replaceAll("'", "'\\''")}'`);
    },
  );
});
