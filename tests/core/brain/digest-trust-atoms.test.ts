import { OWN_STORE } from "../../helpers/own-store.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * v0.10.16: `DigestJson` gains optional `trust_verdict` plus
 * `uncertain_count` and `quarantined_count`. Atom commit asserts the
 * shape and the absent-by-default contract; the consumer commit
 * threads doctor / dream inputs into the digest renderer.
 */

import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DigestJson } from "../../../src/core/delivery/digest.ts";
import { renderDigest } from "../../../src/core/delivery/digest.ts";
import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { storePagesIn } from "../../../src/core/rules/memory-pages.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-digest-trust-atoms-"));
  bootstrapBrain(vault);
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

describe("DigestJson trust-layer atoms", () => {
  test("clean vault: trust_verdict absent, counts zero", () => {
    const result = renderDigest(
      vault,
      { boardStore: OWN_STORE, policy: testRulePolicy, storePagesIn, format: "json" },
      defaultConfigPath(),
    );
    const payload = JSON.parse(result.content) as DigestJson;
    expect(payload.trust_verdict).toBeUndefined();
    expect(payload.uncertain_count).toBe(0);
    expect(payload.quarantined_count).toBe(0);
  });

  test("markdown digest still renders without trust fields", () => {
    const result = renderDigest(
      vault,
      { boardStore: OWN_STORE, policy: testRulePolicy, storePagesIn, format: "markdown" },
      defaultConfigPath(),
    );
    expect(typeof result.content).toBe("string");
    // No `## Trust` section appears when no trust input was provided.
    expect(result.content).not.toContain("## Trust");
  });
});
