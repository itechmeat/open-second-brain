import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { redactSecrets } from "../../src/cli/json-helpers.ts";
import { REDACTION_PLACEHOLDER, redactRawOutput } from "../../src/core/redactor.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { pinHome } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

// The doctor's `cli_launcher` check reads the bin folder of the home HOME names.
pinHome("o2b-cli-json-home-");

/** A signal id: the shape every `_evidenced_by` wikilink points through. */
const SIGNAL_ID = "sig-2026-08-16-secret-leak";

let tempDir: string;
let vault: string;
let configPath: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "o2b-cli-json-"));
  vault = join(tempDir, "vault");
  configPath = join(tempDir, "config.yaml");
  mkdirSync(vault, { recursive: true });
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function env(): Record<string, string> {
  return {
    OPEN_SECOND_BRAIN_CONFIG: configPath,
    VAULT_DIR: "",
    VAULT_AGENT_NAME: "",
  };
}

describe("inherited CLI --json contract", () => {
  test("text-only commands accept --json and return a fallback envelope", async () => {
    const result = await runCli(["init", "--vault", vault, "--json"], {
      env: env(),
    });

    const parsed = JSON.parse(result.stdout);
    expect(parsed.command).toBe("init");
    expect(parsed.code).toBe(result.returncode);
    expect(typeof parsed.ok).toBe("boolean");
    expect(typeof parsed.stdout).toBe("string");
    expect(parsed.stdout.length).toBeGreaterThan(0);
    expect(result.stderr).toBe("");
  });

  test("commands with semantic JSON keep their existing payload shape", async () => {
    const result = await runCli(["status", "--config", configPath, "--json"], {
      env: env(),
    });

    expect(result.returncode).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.config_path).toBe(configPath);
    expect(parsed).not.toHaveProperty("command");
    expect(parsed).not.toHaveProperty("stdout");
  });

  test("doctor --json is a semantic report, not the fallback envelope", async () => {
    const result = await runCli(["doctor", "--vault", vault, "--json"], {
      env: env(),
    });
    const parsed = JSON.parse(result.stdout);
    // Semantic payload: no envelope wrapper, a structured per-check list and
    // an aggregate summary the operator can gate a setup/CI step on.
    expect(parsed).not.toHaveProperty("command");
    expect(parsed).not.toHaveProperty("stdout");
    expect(Array.isArray(parsed.checks)).toBe(true);
    expect(typeof parsed.summary.total).toBe("number");
    expect(typeof parsed.summary.failed).toBe("number");
  });

  test("fallback JSON redacts secret-shaped output", async () => {
    const result = await runCli(
      ["init", "--vault", vault, "--agent-name", "api_key=super-secret-value", "--json"],
      { env: env() },
    );

    expect(result.returncode).toBe(0);
    const parsed = JSON.parse(result.stdout);
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain("super-secret-value");
    expect(serialized).toContain(REDACTION_PLACEHOLDER);
  });

  test("the envelope hands a signal id back verbatim", async () => {
    // The knock-on of the egress guard's signal-id carve-out, pinned on
    // the JSON envelope. `redactSecrets` leaves out the high-entropy pass of
    // the common redactor, so this envelope never eats a
    // `sig-<date>-<slug>`, while the shared redactor behind
    // `redactForEgress` did. The two surfaces now agree, and that
    // agreement is what this asserts: the same identifier survives both,
    // so an operator cannot get one answer from a bundle and a different
    // one from `--json`.
    const nested = join(tempDir, SIGNAL_ID, "vault");
    const result = await runCli(["init", "--vault", nested, "--json"], { env: env() });

    expect(result.returncode).toBe(0);
    const parsed = JSON.parse(result.stdout) as { stdout: string };
    expect(parsed.stdout).toContain(SIGNAL_ID);
    expect(JSON.stringify(parsed)).not.toContain(REDACTION_PLACEHOLDER);
    // And the shared egress redactor, which is the one that used to
    // rewrite it, leaves the same string alone.
    expect(redactRawOutput(`_evidenced_by: [[${SIGNAL_ID}]]`, { redactTokens: true })).toBe(
      `_evidenced_by: [[${SIGNAL_ID}]]`,
    );
  });

  test("redactSecrets still replaces an assignment wearing a signal id", async () => {
    // The complement: the carve-out is about a BARE identifier, so a
    // credential assigned under a secret-shaped key is still replaced
    // whatever its value looks like.
    expect(await redactSecrets(`token=${SIGNAL_ID}`)).toBe(`token=${REDACTION_PLACEHOLDER}`);
  });

  test("redactSecrets hides what the common redactor hides, and keeps ids and file names", async () => {
    const secret = fakeCredential("q7", "Zz", "81", "kk");
    for (const line of [
      `Cookie: sid=${secret}`,
      `authtoken=${secret}`,
      `${fakeCredential("ghp", "_")}${secret}abcdef`,
      `https://ann:${secret}@example.com/`,
      `Enter password: \n${secret}`,
      `secret: x token:\n${secret}`,
      `--rotate --password ${secret}`,
      `Stored credentials:\n  password: ${secret}`,
      `token:\npassword: ${secret}`,
      `token:\n"password": "${secret}"`,
      `token:\n--password ${secret}`,
      `token:\n"two words ${secret}"`,
      `invalid authtoken: 'two words ${secret}': rejected`,
      `token:\n"two words ${secret}": rejected`,
      `token:\n"secret_key": "${secret}"`,
      `token:\n"secret_access_key": "${secret}"`,
      `sk-mytoken=${secret}`,
      `authtoken="abc\\"${secret}"`,
      `authtoken='abc''${secret}'`,
      `authtoken="abc"${secret}`,
      `--token mypassword: ${secret}`,
    ]) {
      expect(await redactSecrets(line)).not.toContain(secret);
    }
    const plain =
      "wrote notes/garden-plan-2026-08-16-long-name.md 3f2b8c9d-1a2b-4c3d-8e9f-0a1b2c3d4e5f";
    expect(await redactSecrets(plain)).toBe(plain);
    for (const [open, rest] of [
      ["authtoken=", ";user=ann"],
      ["{ authToken: ", ", user: ann }"],
      ["token:\n", ", user: ann"],
    ]) {
      expect(await redactSecrets(`${open}"${secret}"${rest}`)).toBe(
        `${open}${REDACTION_PLACEHOLDER}${rest}`,
      );
    }
    const flags = "flags: --token --rotate --password --check -v";
    expect(await redactSecrets(flags)).toBe(flags);
    // A word behind one dash is a value that starts with it, not a flag.
    expect(await redactSecrets("--password -plainword")).not.toContain("plainword");
  });
});
