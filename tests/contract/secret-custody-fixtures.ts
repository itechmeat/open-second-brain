/**
 * Shared fixtures of the six promise tests of `core/brain/secrets`: the
 * synthetic instants and passphrases, temporary vaults, a recording
 * invocation that stands in for host code, the audit readers and the one
 * way a stored value is read through the door (an allowed run whose
 * invocation records the injection). Every value is assembled from parts
 * and no credential, key or endpoint value appears.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { SecretInvocation } from "../../src/core/brain/secrets/index.ts";
import {
  listSecrets as listSecretsAt,
  runWithSecret,
  setSecret,
} from "../../src/core/brain/secrets/index.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { DERIVED_STORE_DIR } from "../../src/core/brain/path-constants.ts";
import { machineStatePath } from "../../src/core/state/machine-state.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { runCli } from "../helpers/run-cli.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { expect } from "bun:test";

export const NOW = new Date("2026-06-05T10:00:00Z");
export const LATER = new Date("2026-06-05T11:00:00Z");
export const PASSPHRASE = fakeCredential("custody-pass", "-phrase-", "11");
export const OTHER_PASSPHRASE = fakeCredential("other-pass", "-phrase-", "12");
export const CANARY_VALUE = fakeCredential("Custody", "Canary", "7042");

const roots: string[] = [];
let storeEnv: StoreEnv | undefined;

/** Reset the temporary vault list and the canary variable before one test. */
export function resetFixtures(): void {
  roots.length = 0;
  delete process.env["CUSTODY_PROMISE_CANARY"];
}

/** Remove every temporary vault and environment of one test. */
export function cleanupFixtures(): void {
  storeEnv?.cleanup();
  storeEnv = undefined;
  for (const root of roots) rmSync(root, { recursive: true, force: true });
}

/** A vault whose state lives in the device-local store: a legacy custody folder is adopted from the vault. */
export function adopted(): { vault: string; legacy: string; relocated: string } {
  storeEnv = makeStoreEnv("o2b-custody-promise-adopt-", { legacyTree: false });
  mkdirSync(join(storeEnv.vault, DERIVED_STORE_DIR), { recursive: true });
  writeFileSync(join(storeEnv.vault, DERIVED_STORE_DIR, "bootstrap.json"), "{}");
  const legacy = join(storeEnv.vault, DERIVED_STORE_DIR, "secrets");
  const relocated = machineStatePath(storeEnv.vault, DERIVED_STORE_DIR, "secrets");
  mkdirSync(legacy, { recursive: true });
  writeFileSync(join(legacy, "keyfile"), Buffer.alloc(32, 7));
  writeFileSync(join(legacy, "secrets.json"), JSON.stringify({ version: 1, secrets: {} }) + "\n");
  return { vault: storeEnv.vault, legacy, relocated };
}

/** A fresh vault with a legacy `Brain/` tree: an unswitched machine. */
export function vault(name: string): string {
  const root = mkdtempSync(join(tmpdir(), `o2b-custody-promise-${name}-`));
  roots.push(root);
  const dir = join(root, "vault");
  mkdirSync(join(dir, "Brain"), { recursive: true });
  return dir;
}

/**
 * A config path in a fresh temporary folder of this test, so the device
 * token map beside it is the test's own and never a shared folder's.
 */
export function configPath(): string {
  const root = mkdtempSync(join(tmpdir(), "o2b-custody-promise-config-"));
  roots.push(root);
  return join(root, "config.yaml");
}

export const ctx = (now: Date = NOW): { agent: string; now: Date } => ({ agent: "tester", now });

/** A recording invocation: what the door handed over, and canned streams built from it. */
export function recorder(stdoutOf: (value: string) => string, stderrOf: (value: string) => string) {
  const requests: Array<{ argv: ReadonlyArray<string>; name: string; value: string }> = [];
  const invoke: SecretInvocation = (request) => {
    requests.push({
      argv: request.argv,
      name: request.injection.name,
      value: request.injection.value,
    });
    return Promise.resolve({
      stdout: stdoutOf(request.injection.value),
      stderr: stderrOf(request.injection.value),
      exitCode: 7,
    });
  };
  return { requests, invoke };
}

export function auditLines(dir: string): string[] {
  const auditDir = join(dir, "Brain", "log", "secret-custody");
  if (!existsSync(auditDir)) return [];
  return readdirSync(auditDir).flatMap((f) =>
    readFileSync(join(auditDir, f), "utf8")
      .split("\n")
      .filter((l) => l.trim().length > 0),
  );
}

export function auditActions(dir: string): string[] {
  return auditLines(dir).map((l) => (JSON.parse(l) as { action: string }).action);
}

export function store(
  name: string,
  dir: string,
  extra: Partial<Parameters<typeof setSecret>[1]> = {},
): void {
  setSecret(
    dir,
    {
      name,
      value: fakeCredential("promise-", name, "-value-6001"),
      envVar: "PROMISE_KEY",
      allow: ["tool *"],
      agent: "tester",
      now: NOW,
      ...extra,
    },
    restrictToOwner,
  );
}

/** The metadata of `dir`, read through the door. */
export function metadata(dir: string): ReturnType<typeof listSecretsAt> {
  return listSecretsAt(dir, restrictToOwner);
}

/**
 * Exercise the read-only lookup through two registered routes: the
 * `secrets status` availability check reads metadata through the door,
 * and an MCP error naming the stored value makes the error redactor call
 * the read-only resolve through the named resolver. Neither stamps use
 * nor appends an execution record.
 */
export async function verifyReadOnlyLookup(
  dir: string,
  name: string,
  value: string,
): Promise<void> {
  const configPath = join(dir, "promise-config.yaml");
  writeFileSync(
    configPath,
    `vault: ${JSON.stringify(dir)}\nembeddings:\n  api_key: $secret:${name}\n`,
  );
  const saved = process.env[name];
  delete process.env[name];
  try {
    const status = await runCli([
      "secrets",
      "status",
      name,
      "--config",
      configPath,
      "--vault",
      dir,
      "--json",
    ]);
    expect([status.returncode, JSON.parse(status.stdout)]).toEqual([0, { name, available: true }]);
    const server = new MCPServer({ vault: dir, configPath }, { reach: "remote" });
    const response = await server.handleRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "brain_artifact_get", arguments: { artifact_id: `probe-${value}` } },
    });
    expect(response).not.toBeNull();
    expect(JSON.stringify(response)).toContain("***REDACTED***");
    expect(JSON.stringify(response)).not.toContain(value);
  } finally {
    if (saved !== undefined) process.env[name] = saved;
  }
  expect(metadata(dir).map((meta) => meta.last_used_at)).toEqual([null]);
  expect(auditActions(dir)).toEqual(["secret_set"]);
}

/** A stored synthetic canary and a recording run that echoes it in both streams. */
export function seededCanary(): {
  dir: string;
  requests: ReturnType<typeof recorder>["requests"];
  run: (argv: ReadonlyArray<string>, now?: Date) => ReturnType<typeof runWithSecret>;
} {
  const dir = vault("p3");
  setSecret(
    dir,
    {
      name: "canary",
      value: CANARY_VALUE,
      envVar: "CUSTODY_CANARY",
      allow: ["tool run *", "tool echo"],
      agent: "tester",
      now: NOW,
    },
    restrictToOwner,
  );
  const { requests, invoke } = recorder(
    (value) => `safe ${value}\n`,
    (value) => `warn ${value}\n`,
  );
  const run = (argv: ReadonlyArray<string>, now: Date = NOW) => {
    const context = { agent: "tester", now, protectToOwner: restrictToOwner, invoke };
    return runWithSecret(dir, "canary", argv, context);
  };
  return { dir, requests, run };
}

/**
 * The value the door resolves for `name`, read the only way the door gives
 * one: an allowed run whose invocation records the injection and returns
 * nothing with the vector `tool read`; a secret with its own allowlist
 * names the vector it allows.
 */
export async function stored(
  dir: string,
  name: string,
  argv: ReadonlyArray<string> = ["tool", "read"],
): Promise<string> {
  const { requests, invoke } = recorder(
    () => "",
    () => "",
  );
  await runWithSecret(dir, name, argv, {
    agent: "tester",
    now: NOW,
    protectToOwner: restrictToOwner,
    invoke,
  });
  return requests[0]!.value;
}
