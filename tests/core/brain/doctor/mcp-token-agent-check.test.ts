/**
 * The doctor's row for MCP tokens minted under a placeholder agent name.
 *
 * A token minted for `codex` authenticates its holder as a name the
 * identity layer treats as absent, so every log line of that caller is
 * one that nobody in particular wrote. The mint refuses such a name; a
 * token minted before it did keeps working, and this row is what names
 * it. It reports and never edits: which name replaces the placeholder
 * is the operator's decision.
 */

import { doctorRulePolicy as testRulePolicy } from "../../../helpers/doctor-policy.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runDoctor } from "../../../../src/core/brain/doctor/run.ts";
import { runStoreSideDoctor } from "../../../../src/core/brain/doctor/store-side-pass.ts";
import { deviceTokenStorePath } from "../../../../src/core/brain/secrets/device-token-path.ts";
import {
  formatPlaceholderAgentTokens,
  MCP_TOKEN_PLACEHOLDER_AGENT_CODE,
} from "../../../../src/core/brain/doctor/mcp-token-agent-check.ts";
import { tokenStorePath } from "../../../../src/core/brain/secrets/store.ts";
import { limitAgentToken } from "../../../../src/core/brain/secrets/index.ts";
import type { DoctorIssue } from "../../../../src/core/brain/types.ts";
import { plantAgentToken } from "../../../helpers/mcp-tokens.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../../helpers/diagnostic-host.ts";
import { searchOperations } from "../../../helpers/search-ports.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-mcp-token-agent-"));
  // The Brain layer of an unswitched machine: the token map is the vault's.
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function pass(withheld: { readonly withholdsPrivate?: boolean } = {}) {
  return runDoctor(
    vault,
    {
      ...withheld,
      searchOperations,
      policy: testRulePolicy,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      readIndexStamp: attestationIndexStamp,
      host: diagnosticHost,
      configPath: defaultConfigPath(),
      env: process.env,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    },
    defaultConfigPath(),
  );
}

function findings(): ReadonlyArray<DoctorIssue> {
  const report = pass();
  return [...report.warnings, ...report.errors].filter(
    (issue) => issue.code === MCP_TOKEN_PLACEHOLDER_AGENT_CODE,
  );
}

describe("the doctor's row for tokens under a placeholder agent name", () => {
  test("is silent with no token map, and with tokens under real names", () => {
    expect(findings()).toEqual([]);
    plantAgentToken(vault, "mcp_token_bob", "bob");
    expect(findings()).toEqual([]);
  });

  test("names each active token under a placeholder name and what replaces it", () => {
    plantAgentToken(vault, "mcp_token_bob", "bob");
    plantAgentToken(vault, "mcp_token_codex", "codex");
    const found = findings();
    expect(found).toHaveLength(1);
    expect(found[0]!.severity).toBe("warning");
    expect(found[0]!.path).toBe(tokenStorePath(vault, restrictToOwner));
    const message = found[0]!.message;
    expect(message).toContain("mcp_token_codex");
    expect(message).toContain('"codex"');
    expect(message).toContain("placeholder");
    expect(message).toContain("revoke");
    expect(message).not.toContain("mcp_token_bob");
  });

  test("a pass that withholds private records and names no reach says neither which nor how many", () => {
    plantAgentToken(vault, "mcp_token_codex", "codex");
    const report = pass({ withholdsPrivate: true });
    const said = [...report.warnings, ...report.errors, ...(report.uncertain ?? [])].filter(
      (row) => row.code === MCP_TOKEN_PLACEHOLDER_AGENT_CODE,
    );
    expect(said).toHaveLength(1);
    expect(said[0]!.message).toContain("some active MCP tokens");
    expect(JSON.stringify(report)).not.toContain("mcp_token_codex");
  });

  test("reads a map that holds a limit, which is of version 2, and names the limited token too", () => {
    plantAgentToken(vault, "mcp_token_codex", "codex");
    const limit = { access: "read", expiresAt: "2099-01-01T00:00:00Z" } as const;
    limitAgentToken(vault, "mcp_token_codex", limit, defaultConfigPath(), restrictToOwner);
    const map = tokenStorePath(vault, restrictToOwner);
    expect(JSON.parse(readFileSync(map, "utf8")).version).toBe(2);
    expect(findings().map((issue) => issue.message)).toEqual([
      formatPlaceholderAgentTokens(['mcp_token_codex ("codex")'], 1),
    ]);
  });

  test("is silent once such a token is revoked", () => {
    plantAgentToken(vault, "mcp_token_codex", "codex", "revoked");
    expect(findings()).toEqual([]);
  });
});

describe("the row on a machine whose brain is the store", () => {
  test("the store-side pass with no vault names a token of the device's map", () => {
    const configDir = join(vault, "device-config");
    mkdirSync(configDir, { recursive: true });
    const configPath = join(configDir, "config.yaml");
    // The device copy of the token map, the one a switched machine serves.
    plantAgentToken(vault, "mcp_token_codex", "codex");
    copyFileSync(tokenStorePath(vault, restrictToOwner), deviceTokenStorePath(configPath));
    const report = runStoreSideDoctor(
      {
        searchOperations,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        protectToOwner: restrictToOwner,
        configPath,
        env: process.env,
      },
      null,
    );
    const found = [...report.warnings, ...report.errors].filter(
      (issue) => issue.code === MCP_TOKEN_PLACEHOLDER_AGENT_CODE,
    );
    expect(found).toHaveLength(1);
    expect(found[0]!.path).toBe(deviceTokenStorePath(configPath));
    expect(found[0]!.message).toContain("mcp_token_codex");
  });
});

describe("the sentence of the row", () => {
  test("counts the tokens it does not name", () => {
    const named = ['mcp_token_codex ("codex")', 'mcp_token_bot ("bot")'];
    const message = formatPlaceholderAgentTokens(named, 7);
    expect(message).toContain('mcp_token_codex ("codex"), mcp_token_bot ("bot") and 5 more');
    expect(message).toContain("7 active MCP tokens were minted");
    expect(message).toContain("revoke each");
    expect(message).not.toContain("Its calls");
  });

  test("reads as one token when there is one", () => {
    const message = formatPlaceholderAgentTokens(['mcp_token_codex ("codex")'], 1);
    expect(message).toBe(
      "1 active MCP token was minted under a placeholder agent name, which the identity layer " +
        'treats as absent: mcp_token_codex ("codex"). Its calls are recorded under a name that ' +
        "is nobody in particular; mint a token for a real agent name and revoke it",
    );
  });
});
