/**
 * The summary command supplies the closed form of a failed maintenance
 * scan (`OperatorSummaryMaintenance.closedError`): when the builder runs
 * under a restricted reach, the raised message, which can carry a host
 * path, is replaced by the closed scan-and-code form before it reaches
 * the caller.
 *
 * The command itself runs at the operator's local reach, where the
 * raised message stands, so this case captures the summary the command
 * builds through a forwarding wrapper over the real builder - inert
 * unless this case turns it on - and runs that same composition with a
 * readable filter, the restricted reach the builder answers. A file at
 * `Brain/preferences` makes the dedup and lint scans refuse.
 */

import { afterEach, expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as realOperatorSummary from "../../src/core/rules/trust/operator-summary.ts";

const realBuildOperatorSummary = realOperatorSummary.buildOperatorSummary;
let captureOn = false;
let captured: ReturnType<typeof realBuildOperatorSummary> | null = null;

mock.module("../../src/core/rules/trust/operator-summary.ts", () => ({
  ...realOperatorSummary,
  buildOperatorSummary: (
    vault: string,
    opts: Parameters<typeof realBuildOperatorSummary>[1],
  ): ReturnType<typeof realBuildOperatorSummary> => {
    const result = captureOn
      ? realBuildOperatorSummary(vault, { ...opts, readable: () => true })
      : realBuildOperatorSummary(vault, opts);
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

test("the summary command's closed form replaces a failed scan's host path under a restricted reach", async () => {
  const base = mkdtempSync(join(tmpdir(), "o2b-summary-closed-"));
  bases.push(base);
  const vault = join(base, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  writeFileSync(join(vault, "Brain", "_brain.yaml"), "schema_version: 1\n");
  writeFileSync(join(vault, "Brain", "preferences"), "not a directory", "utf8");
  const configPath = join(base, "config.yaml");
  writeFileSync(configPath, `vault: ${vault}\nagent_name: test\n`);
  const savedConfig = process.env["OPEN_SECOND_BRAIN_CONFIG"];
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = configPath;
  const realWrite = process.stdout.write;
  let stdout = "";
  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdout += typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
    return true;
  }) as typeof process.stdout.write;
  try {
    const { cmdBrainSummary } = await import("../../src/cli/brain/verbs/summary.ts");
    captureOn = true;
    const code = await cmdBrainSummary(["--skip-dream", "--vault", vault]);
    expect(code).toBe(0);
  } finally {
    captureOn = false;
    process.stdout.write = realWrite;
    if (savedConfig === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
    else process.env["OPEN_SECOND_BRAIN_CONFIG"] = savedConfig;
  }
  expect(captured).not.toBeNull();
  const errors = captured?.collect_errors ?? [];
  expect(errors.some((e) => e.scan === "dedup")).toBe(true);
  for (const e of errors) {
    expect(e.message).toMatch(new RegExp(`^${e.scan} scan failed \\(`));
    expect(e.message).not.toContain(base);
  }
  expect(stdout).toContain("dedup scan failed (");
  expect(stdout).not.toContain(base);
});
