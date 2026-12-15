/**
 * The operator brief tool supplies the closed form of a failed
 * maintenance scan (`OperatorSummaryMaintenance.closedError`): below
 * local reach, the raised message, which can carry a host path, is
 * replaced by the closed scan-and-code form before it reaches the
 * caller.
 *
 * This case captures the summary the tool builds through a forwarding
 * wrapper over the real builder - inert unless this case turns it on -
 * because the tool's own answer projects the collect errors away. A
 * file at `Brain/preferences` makes the dedup and lint scans refuse,
 * and the context carries no local reach, so the tool runs restricted.
 */

import { afterEach, expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import * as realOperatorSummary from "../../src/core/brain/trust/operator-summary.ts";

const realBuildOperatorSummary = realOperatorSummary.buildOperatorSummary;
let captureOn = false;
let captured: ReturnType<typeof realBuildOperatorSummary> | null = null;

mock.module("../../src/core/brain/trust/operator-summary.ts", () => ({
  ...realOperatorSummary,
  buildOperatorSummary: (
    vault: string,
    opts: Parameters<typeof realBuildOperatorSummary>[1],
  ): ReturnType<typeof realBuildOperatorSummary> => {
    const result = realBuildOperatorSummary(vault, opts);
    if (captureOn) captured = result;
    return result;
  },
}));

const bases: string[] = [];

afterEach(() => {
  captureOn = false;
  captured = null;
  for (const base of bases.splice(0)) rmSync(base, { recursive: true, force: true });
});

test("the operator tool's closed form replaces a failed scan's host path below local reach", async () => {
  const base = mkdtempSync(join(tmpdir(), "o2b-operator-closed-"));
  bases.push(base);
  const vault = join(base, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  writeFileSync(join(vault, "Brain", "_brain.yaml"), "schema_version: 1\n");
  writeFileSync(join(vault, "Brain", "preferences"), "not a directory", "utf8");
  const configPath = join(base, "config.yaml");
  writeFileSync(configPath, `vault: ${vault}\nagent_name: test\n`);
  const ctx: ServerContext = {
    vault,
    configPath,
    repoRoot: null,
    protectToOwner: restrictToOwner,
    reach: TRANSPORT_REACH.remote,
  };
  const { toolBrainOperatorSummary } = await import("../../src/mcp/brain/brief-view-tools.ts");
  captureOn = true;
  try {
    await toolBrainOperatorSummary(() => ({ warnings: [], errors: [] }), ctx, {
      include_dream: false,
    });
  } finally {
    captureOn = false;
  }
  expect(captured).not.toBeNull();
  const errors = captured?.collect_errors ?? [];
  expect(errors.some((e) => e.scan === "dedup")).toBe(true);
  for (const e of errors) {
    expect(e.message).toMatch(new RegExp(`^${e.scan} scan failed \\(`));
    expect(e.message).not.toContain(base);
  }
});
