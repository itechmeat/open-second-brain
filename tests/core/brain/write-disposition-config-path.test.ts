/**
 * The write-approval lane toggle reads the default config file, even
 * when the caller passes an explicit configPath for its other reads.
 *
 * The verdict and its deciding source must name the same file: the
 * source is read from the default config, so the toggle that decides
 * the verdict is read from there too. An explicit configPath that
 * enables write approval must not stage the write.
 */

import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { REVIEW_LANE } from "../../../src/core/brain/policy/write-gate.ts";
import { decideWriteDisposition } from "../../../src/core/rules/write-disposition.ts";

let tmp: string;
let defaultConfigPathTaken: string;
let altConfigPath: string;
const savedEnv = new Map<string, string | undefined>();

function takeEnv(key: string): void {
  savedEnv.set(key, process.env[key]);
  delete process.env[key];
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-write-disposition-"));
  defaultConfigPathTaken = join(tmp, "default-config.yaml");
  altConfigPath = join(tmp, "alt-config.yaml");
  writeFileSync(defaultConfigPathTaken, "agent_name: test-agent\n");
  writeFileSync(altConfigPath, "agent_name: test-agent\nwrite_approval.enabled: true\n");
  for (const key of [
    "OPEN_SECOND_BRAIN_CONFIG",
    "OPEN_SECOND_BRAIN_WRITE_APPROVAL_ENABLED",
    "OPEN_SECOND_BRAIN_WRITE_APPROVAL_NOTES_ENABLED",
    "OPEN_SECOND_BRAIN_WRITE_APPROVAL_INGEST_ENABLED",
  ]) {
    takeEnv(key);
  }
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = defaultConfigPathTaken;
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedEnv.clear();
});

describe("decideWriteDisposition lane toggle", () => {
  test("reads the default config, not the caller's explicit configPath", () => {
    mkdirSync(join(tmp, "vault"), { recursive: true });
    const decided = decideWriteDisposition(
      null,
      REVIEW_LANE.notes,
      processDirsEnv(),
      testRulePolicy,
      undefined,
      {
        configPath: altConfigPath,
      },
    );
    expect(decided.verdict).toBe("publish");
    expect(decided.record().source).toBe("write_approval.enabled");
  });
});
