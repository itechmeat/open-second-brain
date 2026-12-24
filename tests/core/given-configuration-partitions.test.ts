/**
 * What a brain holds is asked of the brain an operation is given, not of
 * the one the process environment names (change `given-config-path`): two
 * brains on one machine, of which only one holds the `private` partition
 * or a store at all.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { openClaims } from "../../src/core/claims/index.ts";
import {
  appendPinnedContext,
  applyPinnedOperations,
  clearPinnedContext,
  readPinnedContext,
  writePinnedContext,
} from "../../src/core/delivery/pinned.ts";
import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { toolBrainPinnedContext } from "../../src/mcp/brain/context-pinned-tools.ts";
import { resolveAgentName } from "../../src/core/config.ts";
import { writeSharedSettingEntries } from "../helpers/policy-capabilities.ts";
import { refuseDocumentDenyWithTestPolicy } from "../helpers/rule-policy.ts";
import {
  brainEntries,
  filesHolding,
  makeTwoBrains,
  type Brain,
  type TwoBrains,
} from "../helpers/two-brains.ts";

const { applySchemaAdminMutations } = await openClaims().groups("schemaAdmin");

// What the schema command supplies.
const SCHEMA_MUTATION_HOST = {
  refuseDocumentDeny: refuseDocumentDenyWithTestPolicy,
  resolveAgentName: () => resolveAgentName(),
  platformDirsEnv: () => processDirsEnv(),
  writeSharedSettingEntries,
};

let b: TwoBrains | null = null;
afterEach(() => {
  b?.cleanup();
  b = null;
});

/** Two brains of which `only` alone holds the `private` partition. */
function onePrivate(only: "given" | "other"): TwoBrains {
  b = makeTwoBrains({ partitions: { [only === "given" ? "other" : "given"]: ["shared"] } });
  return b;
}

/** Run `act`: the other brain keeps every byte. */
async function leavesOther<T>(brains: TwoBrains, act: () => T | Promise<T>): Promise<T> {
  const before = brainEntries(brains.other);
  const result = await act();
  expect(brainEntries(brains.other)).toEqual(before);
  return result;
}

describe("the pinned context", () => {
  const TEXT = "Kept beside the task";

  test("goes to the private partition the given brain holds", async () => {
    const two = onePrivate("given");
    const { vault, configPath } = two.given;
    const written = await leavesOther(two, () => writePinnedContext(vault, TEXT, configPath));
    expect(written.path).toBe("store:private/pinned");
    expect(filesHolding(two.given, "private", TEXT)).toHaveLength(1);
    expect(filesHolding(two.given, "shared", TEXT)).toEqual([]);
    expect(readPinnedContext(vault, configPath)).toMatchObject({ content: TEXT, present: true });
    expect(readPinnedContext(two.other.vault).present).toBe(false);
  });

  test("goes to the shared partition of a given brain that holds no private one", async () => {
    const two = onePrivate("other");
    const { vault, configPath } = two.given;
    const written = await leavesOther(two, () => writePinnedContext(vault, TEXT, configPath));
    expect(written.path).toBe("store:shared/pinned");
    expect(filesHolding(two.given, "shared", TEXT)).toHaveLength(1);
  });

  test("is extended, changed in a batch and cleared in the given brain", async () => {
    const two = onePrivate("given");
    const { vault, configPath } = two.given;
    await leavesOther(two, () => {
      writePinnedContext(vault, TEXT, configPath);
      appendPinnedContext(vault, "and more", configPath);
      const batch = [{ op: "replace", find: "more", replace: "less" }] as const;
      expect(applyPinnedOperations(vault, batch, configPath).content).toBe(`${TEXT}\n\nand less`);
      clearPinnedContext(vault, configPath);
    });
    expect(readPinnedContext(vault, configPath).content).toBe("");
  });

  test("the tool given a brain writes there", async () => {
    const two = onePrivate("given");
    const ctx = { vault: two.given.vault, configPath: two.given.configPath } as never;
    await leavesOther(two, () =>
      toolBrainPinnedContext(ctx, { operation: "write", content: TEXT }),
    );
    expect(filesHolding(two.given, "private", TEXT)).toHaveLength(1);
  });
});

describe("a schema change", () => {
  const REASON = "agreed at the desk";

  function apply(brain: Brain): Promise<unknown> {
    return applySchemaAdminMutations(
      brain.vault,
      [{ op: "add_type", category: "preference_types", token: "recipe" }],
      { host: SCHEMA_MUTATION_HOST, actor: "tester", reason: REASON, configPath: brain.configPath },
    );
  }

  test("leaves its reason in the private partition the given brain holds", async () => {
    const two = onePrivate("given");
    await leavesOther(two, () => apply(two.given));
    expect(filesHolding(two.given, "private", REASON)).toHaveLength(1);
    expect(filesHolding(two.given, "shared", REASON)).toEqual([]);
    expect(filesHolding(two.given, "shared", "recipe").length).toBeGreaterThan(0);
  });

  test("keeps its reason on the shared row of a brain that holds no private one", async () => {
    const two = onePrivate("other");
    await leavesOther(two, () => apply(two.given));
    expect(filesHolding(two.given, "shared", REASON)).toHaveLength(1);
  });
});

describe("a freeze through the policy handle", () => {
  test("is set, lifted and logged in the given brain", async () => {
    b = makeTwoBrains();
    const { vault, configPath } = b.given;
    const policy = openPolicy({ vault, configPath, deviceProvider: () => "dev-a" });
    const { freezeVault, unfreezeVault, readFreezeMarker, assertVaultNotFrozen } =
      await policy.freeze();
    await leavesOther(b, () => {
      expect(freezeVault({ agent: "tester", reason: "a pause" }).logError).toBeNull();
      expect(readFreezeMarker()?.reason).toBe("a pause");
      expect(() => assertVaultNotFrozen()).toThrow("a pause");
      expect(unfreezeVault({ agent: "tester" }).logError).toBeNull();
    });
    expect(filesHolding(b.given, "shared", "a pause").length).toBeGreaterThan(0);
  });
});

describe("the write protection of a host", () => {
  test("asks the given brain whether it is set up", async () => {
    b = makeTwoBrains();
    // The given vault has neither a store nor a legacy tree; the other brain has a store.
    const root = join(dirname(b.given.configPath), "bare");
    const vault = join(root, "vault");
    mkdirSync(vault, { recursive: true });
    const configPath = join(root, "config.yaml");
    writeFileSync(configPath, `vault: ${vault}\nstore_root: ${join(root, "no-store")}\n`);
    const home = join(root, "home");
    mkdirSync(home);
    const policy = openPolicy({ vault, configPath, home });
    const protection = await policy.protection();
    expect(() => protection.applyProtect({ target: "claudecode" })).toThrow("o2b init --vault");
    expect(existsSync(join(vault, ".claude"))).toBe(false);
  });
});
