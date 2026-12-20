/**
 * The claims tools through `mcpHarness` on the head: each handler
 * reaches the claims door and answers its result.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { mcpHarness } from "../helpers/in-process-mcp.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
const mkTemp = tempDirs();

describe("claims tools through the MCP harness", () => {
  test("brain_claims, brain_entity, schema_inspect and brain_tension answer", async () => {
    const h = mcpHarness(mkTemp);
    writeFileSync(join(h.vault, "Brain", "_brain.yaml"), "schema_version: 1\n", "utf8");
    const cases: Array<[string, Record<string, unknown>]> = [
      ["brain_claims", { operation: "current" }],
      ["brain_entity", { view: "list" }],
      ["brain_truth", { operation: "events" }],
      ["brain_dead_ends", { operation: "list" }],
      ["brain_tension", { action: "list" }],
      ["schema_inspect", { view: "packs" }],
      ["brain_labels", { operation: "show", path: "Notes/rollout.md" }],
    ];
    mkdirSync(join(h.vault, "Notes"), { recursive: true });
    writeFileSync(join(h.vault, "Notes", "rollout.md"), "---\ntitle: R\n---\n\n# R\n", "utf8");
    for (const [name, args] of cases) {
      const out = await h.call(name, args);
      expect([name, out.isError]).toEqual([name, false]);
    }
    const unrelated = await h.call("brain_secrets", { operation: "list" });
    expect(unrelated.response).toBeDefined();
  });
});
