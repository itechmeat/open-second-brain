/**
 * `brain_secrets` through the registered tool path, in process with
 * `mcpHarness`: both operations and an unsupported one, the response
 * shapes and statuses, the audit order, the redaction of an echoed value,
 * the refusal before any invocation, and the argument refusals. The
 * store is filled through the command path. The values are synthetic and
 * assembled from parts.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { fakeCredential } from "../helpers/fake-credentials.ts";
import { withToolCall } from "../helpers/in-process-cli.ts";
import { mcpHarness, toolOutcome } from "../helpers/in-process-mcp.ts";
import { EXPECTED_SECRET_CHILD_ENV, allowedChildEnvironmentNames } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { platformWord } from "../../src/core/shell-quote.ts";
import { forgetMachineStateCache } from "../../src/core/state/machine-state.ts";
import { MCPServer } from "../../src/mcp/server.ts";

const REPO = resolve(import.meta.dir, "..", "..");

const VALUE = fakeCredential("Custody", "Canary", "7042");
const SECOND = fakeCredential("password", "=", "SecondCanary7043");
const PASSPHRASE = fakeCredential("process-pass", "-phrase-", "31");
const OFFER_ENV = "OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE";
const ALLOWED_CHILD_ENV = allowedChildEnvironmentNames(EXPECTED_SECRET_CHILD_ENV, "CUSTODY_CANARY");
const REPO_SRC = JSON.stringify(join(REPO, "src"));

const mkTemp = tempDirs();

/** A child that prints its argument vector, its environment names and the injected value in both streams. */
const ARGV_CHILD = [
  "bun",
  "-e",
  "console.log(JSON.stringify({ argv: process.argv.slice(1), keys: Object.keys(process.env).toSorted() })); console.log('safe ' + process.env.CUSTODY_CANARY); console.error('safe ' + process.env.CUSTODY_CANARY)",
];

function audit(
  vault: string,
): Array<{ action: string; ok: boolean; details: Record<string, unknown> }> {
  const dir = join(vault, "Brain", "log", "secret-custody");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .flatMap((f) => readFileSync(join(dir, f), "utf8").split("\n"))
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as { action: string; ok: boolean; details: Record<string, unknown> });
}

describe("brain_secrets through the tool path", () => {
  let h: ReturnType<typeof mcpHarness>;

  beforeEach(async () => {
    h = mcpHarness(mkTemp);
    const set = await runCli(
      [
        "brain",
        "secret",
        "set",
        "api-key",
        "--from-env",
        "CUSTODY_SET_SOURCE",
        "--env-var",
        "CUSTODY_CANARY",
        "--allow",
        "bun -e *",
        "--vault",
        h.vault,
        "--json",
      ],
      { env: { CUSTODY_SET_SOURCE: VALUE } },
    );
    expect(set.returncode).toBe(0);
  });

  test("list returns metadata only, as text and structured content", async () => {
    const listed = await h.call("brain_secrets", { operation: "list" });
    expect(listed.isError).toBe(false);
    const expected = {
      secrets: [
        {
          name: "api-key",
          env_var: "CUSTODY_CANARY",
          allow: ["bun -e *"],
          created_at: expect.any(String),
          last_used_at: null,
          confirmed: true,
        },
      ],
    };
    expect(listed.structured).toEqual(expected);
    expect(JSON.parse(listed.text)).toEqual(listed.structured);
    expect(`${listed.text}${JSON.stringify(listed.response)}`).not.toContain("CustodyCanary7042");
    expect(audit(h.vault).map((r) => r.action)).toEqual(["secret_set"]);
  });

  test("run returns the status and both redacted streams; the child saw the matched vector and one injection", async () => {
    const ran = await h.call("brain_secrets", {
      operation: "run",
      name: "api-key",
      command: [...ARGV_CHILD, "element with spaces", "--flag=1"],
      agent: "caller",
    });
    expect(ran.isError).toBe(false);
    expect(ran.structured).toEqual({
      exit_code: 0,
      stdout: expect.stringContaining("***REDACTED***"),
      stderr: expect.stringContaining("***REDACTED***"),
    });
    expect(JSON.parse(ran.text)).toEqual(ran.structured);
    const stdout = (ran.structured as { stdout: string }).stdout;
    const report = JSON.parse(stdout.split("\n")[0]!) as { argv: string[]; keys: string[] };
    expect(report.argv).toEqual(["element with spaces", "--flag=1"]);
    expect(report.keys).toContain("CUSTODY_CANARY");
    expect(report.keys).toSatisfy((keys: string[]) =>
      keys.every((k) => ALLOWED_CHILD_ENV.includes(k)),
    );
    const expectProtected = (streams: { stdout: string; stderr: string }) => {
      expect(streams.stdout).toContain("safe ***REDACTED***");
      expect(streams.stderr).toContain("safe ***REDACTED***");
      expect(`${streams.stdout}${streams.stderr}`).not.toContain("CustodyCanary7042");
    };
    expectProtected(ran.structured as { stdout: string; stderr: string });
    expect(() =>
      expectProtected({
        stdout: stdout.replace("***REDACTED***", "CustodyCanary7042"),
        stderr: (ran.structured as { stderr: string }).stderr,
      }),
    ).toThrow();
    expect(`${ran.text}${JSON.stringify(ran.response)}`).not.toContain("CustodyCanary7042");
    const records = audit(h.vault);
    expect(records.map((r) => [r.action, r.ok])).toEqual([
      ["secret_set", true],
      ["secret_resolved_for_exec", true],
      ["secret_exec_started", true],
    ]);
    expect(records[2]!.details).toEqual({
      command: `bun -e ${ARGV_CHILD[2]} element with spaces --flag=1`,
      env_var: "CUSTODY_CANARY",
    });
    expect((records[2]!.details.command as string).length).toBeGreaterThan(0);
  });

  test("run redacts a structural secret it was given no literal for", async () => {
    const ran = await h.call("brain_secrets", {
      operation: "run",
      name: "api-key",
      command: [
        "bun",
        "-e",
        `console.log(${JSON.stringify(SECOND)}); console.error(${JSON.stringify(SECOND)})`,
      ],
    });
    expect(ran.isError).toBe(false);
    const expectStructural = (streams: { stdout: string; stderr: string }) => {
      expect(streams.stdout).toBe("password=***REDACTED***\n");
      expect(streams.stderr).toBe("password=***REDACTED***\n");
      expect(`${streams.stdout}${streams.stderr}`).not.toContain("SecondCanary7043");
    };
    expectStructural(ran.structured as { stdout: string; stderr: string });
    expect(() =>
      expectStructural({
        stdout: "password=SecondCanary7043\n",
        stderr: "password=SecondCanary7043\n",
      }),
    ).toThrow();
  });

  test("a denied command is an invalid-params error, recorded, with nothing invoked", async () => {
    const denied = await h.call("brain_secrets", {
      operation: "run",
      name: "api-key",
      command: ["bash", "-c", "env"],
    });
    expect(denied.isError).toBe(true);
    expect(denied.text).toContain("brain_secrets run: command does not match the allowlist");
    expect(denied.response.error?.code).toBe(-32602);
    const records = audit(h.vault);
    expect(records.map((r) => [r.action, r.ok])).toEqual([
      ["secret_set", true],
      ["secret_resolved_for_exec", true],
      ["secret_exec_denied", false],
    ]);
    expect(records[2]!.details).toEqual({ command: "bash -c env", allow: ["bun -e *"] });
    expect(`${denied.text}${JSON.stringify(denied.response)}`).not.toContain("CustodyCanary7042");
  });

  test("a secret of another machine is refused as an invalid parameter until the owner confirms it", async () => {
    const saved = { ...process.env };
    const other = join(h.root, "another-machine");
    process.env["XDG_STATE_HOME"] = other;
    process.env["LOCALAPPDATA"] = other;
    forgetMachineStateCache();
    try {
      const listed = await h.call("brain_secrets", { operation: "list" });
      expect(listed.structured).toMatchObject({ secrets: [{ name: "api-key", confirmed: false }] });
      const refused = await h.call("brain_secrets", {
        operation: "run",
        name: "api-key",
        command: ARGV_CHILD,
      });
      expect(refused.isError).toBe(true);
      expect(refused.response.error?.code).toBe(-32602);
      expect(refused.text).toStartWith("brain_secrets run: ");
      // The owner types the calls in a session of their own, whose configuration names no such vault.
      const flag = ` --vault ${platformWord(h.vault)}`;
      expect(refused.text).toContain(`\`o2b brain secret list${flag}\``);
      expect(refused.text).toContain(`\`o2b brain secret confirm api-key${flag}\``);
      expect(audit(h.vault).map((r) => [r.action, r.ok])).toEqual([
        ["secret_set", true],
        ["secret_exec_denied", false],
      ]);
      const config = join(h.root, "account.yaml");
      writeFileSync(config, `vault: ${JSON.stringify(h.vault)}\n`);
      process.env["OPEN_SECOND_BRAIN_CONFIG"] = config;
      const configured = await h.call("brain_secrets", {
        operation: "run",
        name: "api-key",
        command: ARGV_CHILD,
      });
      expect(configured.text).toContain("`o2b brain secret confirm api-key`");
    } finally {
      for (const key of ["XDG_STATE_HOME", "LOCALAPPDATA", "OPEN_SECOND_BRAIN_CONFIG"]) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      forgetMachineStateCache();
    }
  });

  test("run is refused below local reach before any secret is looked up, and list answers", async () => {
    const remote = new MCPServer({ vault: h.vault, configPath: h.configPath }, { reach: "remote" });
    const call = async (args: Record<string, unknown>) =>
      toolOutcome(
        (await withToolCall("tools/call brain_secrets", () =>
          remote.handleRequest({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "brain_secrets", arguments: args },
          }),
        ))!,
      );
    const before = audit(h.vault);
    for (const name of ["api-key", "absent"]) {
      // oxlint-disable-next-line no-await-in-loop -- one server
      const refused = await call({ operation: "run", name, command: ARGV_CHILD });
      expect(refused.isError).toBe(true);
      expect(refused.text).toBe("brain_secrets: run executes at local reach only");
    }
    expect(audit(h.vault)).toEqual(before);
    const listed = await call({ operation: "list" });
    expect(listed.structured).toMatchObject({ secrets: [{ name: "api-key" }] });
  });

  test("an unsupported operation, a value request and malformed arguments are refused before the store", async () => {
    const before = audit(h.vault).length;
    for (const operation of ["set", "get", "remove", "SET"]) {
      const refused = await h.call("brain_secrets", { operation, name: "api-key" });
      expect([operation, refused.isError, refused.text]).toEqual([
        operation,
        true,
        'brain_secrets: operation must be list|run. Send: brain_secrets {"operation":"list|run","name":"<string>"}',
      ]);
    }
    // A value or a plaintext retrieval is not an argument the tool declares at all.
    for (const extra of [{ value: "x" }, { plaintext: "x" }]) {
      const refused = await h.call("brain_secrets", { operation: "list", ...extra });
      expect([refused.isError, refused.text]).toEqual([
        true,
        `brain_secrets: unknown argument '${Object.keys(extra)[0]}' (no close match). Send: brain_secrets {"operation":"list|run"}`,
      ]);
    }
    const noName = await h.call("brain_secrets", { operation: "run", command: ["echo"] });
    expect([noName.isError, noName.text]).toEqual([
      true,
      "brain_secrets run: name must be non-empty",
    ]);
    const blankName = await h.call("brain_secrets", {
      operation: "run",
      name: "  ",
      command: ["echo"],
    });
    expect([blankName.isError, blankName.text]).toEqual([
      true,
      "brain_secrets run: name must be non-empty",
    ]);
    // The schema declares a list, so a call with a text there is shown the call to send.
    const toSend =
      '. Send: brain_secrets {"operation":"list|run","name":"<string>","command":["<string>"]}';
    for (const [command, added] of [
      [[], ""],
      [["echo", 1], ""],
      ["echo", toSend],
    ]) {
      const bad = await h.call("brain_secrets", { operation: "run", name: "api-key", command });
      expect([bad.isError, bad.text]).toEqual([
        true,
        `brain_secrets run: command must be a non-empty array of strings${added}`,
      ]);
    }
    const unknown = await h.call("brain_secrets", {
      operation: "run",
      name: "absent",
      command: ["echo", "hi"],
    });
    expect([unknown.isError, unknown.text]).toEqual([true, 'unknown secret "absent"']);
    expect(audit(h.vault).map((r) => r.action)).toEqual(["secret_set"]);
    expect(audit(h.vault)).toHaveLength(before);
  });

  test("the tool is listed once with its two operations and the response carries no value", async () => {
    const listed = await h.request("tools/list");
    const result = (listed.result ?? {}) as { tools?: unknown };
    const tools = (result.tools ?? []) as Array<{ name: string; description?: string }>;
    const named = tools.filter((t) => t.name === "brain_secrets");
    expect(named).toHaveLength(1);
    const ran = await h.call("brain_secrets", {
      operation: "run",
      name: "api-key",
      command: [...ARGV_CHILD],
    });
    expect(JSON.stringify(ran.response)).not.toContain("CustodyCanary7042");
    expect(JSON.stringify(listed)).not.toContain("CustodyCanary7042");
  });

  /**
   * The held key is process-wide, so these rows each run in a process of
   * their own: a child script that imports the repository by its absolute
   * path, prints one JSON line and is gone. Each script builds its vault
   * first, with a raw custody store, then wraps and locks it, so the only
   * way back to the value is the offer.
   */
  async function inProcess(script: string, quietStderr = true): Promise<Record<string, unknown>> {
    const dir = mkTemp("o2b-custody-process-");
    const file = join(dir, "child.ts");
    writeFileSync(file, script);
    mkdirSync(join(dir, "vault", "Brain", "log"), { recursive: true });
    writeFileSync(join(dir, "vault", "Brain", "_brain.yaml"), "schema_version: 1\n");
    // The child's per-user state, store, config and device roots are its
    // own temporary folder: nothing of a real user directory is reached.
    const childHome = join(dir, "home");
    mkdirSync(childHome, { recursive: true });
    const proc = Bun.spawn(["bun", file, dir], {
      env: {
        PATH: process.env["PATH"] ?? "",
        HOME: childHome,
        XDG_STATE_HOME: join(childHome, "state"),
        XDG_DATA_HOME: join(childHome, "data"),
        OPEN_SECOND_BRAIN_STORE_ROOT: join(childHome, "store"),
        OPEN_SECOND_BRAIN_CONFIG: join(childHome, "config.yaml"),
        O2B_DEVICE_ID: "test-device",
        O2B_REPAIRS_OFF: "all",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    expect(exitCode).toBe(0);
    // A refused tool call logs its classification on standard error.
    if (quietStderr) expect(stderr.slice(0, 400)).toBe("");
    expect(`${stdout}${stderr}`).not.toContain("CustodyCanary7042");
    expect(`${stdout}${stderr}`).not.toContain(PASSPHRASE);
    return JSON.parse(stdout.trim().split("\n").at(-1)!) as Record<string, unknown>;
  }

  const PRELUDE = `
const { join } = await import("node:path");
const { writeFileSync } = await import("node:fs");
const [dir] = process.argv.slice(2);
const vault = join(dir, "vault");
const S = ${REPO_SRC};
const door = await import(S + "/core/brain/secrets/index.ts");
const { restrictToOwner } = await import(S + "/core/runtime/owner-acl.ts");
const { writeVaultIdentity } = await import(S + "/core/brain/vault-identity.ts");
writeVaultIdentity(vault);
const NOW = new Date("2026-06-05T10:00:00Z");
const VALUE = ["Custody", "Canary", "7042"].join("");
const PASSPHRASE = ["process-pass", "-phrase-", "31"].join("");
door.setSecret(vault, { name: "api-key", value: VALUE, envVar: "CUSTODY_CANARY", allow: ["bun -e *"], agent: "tester", now: NOW }, restrictToOwner);
door.unlockSecretKeyfile(vault, PASSPHRASE, { agent: "tester", now: NOW }, restrictToOwner);
door.lockSecretKeyfile(vault, { agent: "tester", now: NOW }, restrictToOwner);
const lockedAtStart = door.storeLockedForThisProcess(vault, restrictToOwner);
process.env[${JSON.stringify(OFFER_ENV)}] = PASSPHRASE;
const out = { lockedAtStart };
`;

  describe("the held key in a server process", () => {
    test("an offer consumed by a run holds the key, and a later internal error naming the stored value leaves redacted", async () => {
      const out = await inProcess(
        `${PRELUDE}
const { MCPServer } = await import(S + "/mcp/index.ts");
const configPath = join(dir, "config.yaml");
writeFileSync(configPath, "vault: " + JSON.stringify(vault) + "\\n");
const local = new MCPServer({ vault, configPath, repoRoot: null }, { reach: "local" });
const remote = new MCPServer({ vault, configPath, repoRoot: null }, { reach: "remote" });
const call = (server, id, params) => server.handleRequest({ jsonrpc: "2.0", id, method: "tools/call", params });
const ran = await call(local, 1, { name: "brain_secrets", arguments: { operation: "run", name: "api-key", command: ["bun", "-e", "console.log('safe ' + process.env.CUSTODY_CANARY)"] } });
out.runRedacted = JSON.stringify(ran).includes("***REDACTED***");
out.offerConsumed = process.env[${JSON.stringify(OFFER_ENV)}] === undefined;
out.heldAfterRun = !door.storeLockedForThisProcess(vault, restrictToOwner);
const echoed = await call(remote, 2, { name: "brain_artifact_get", arguments: { artifact_id: "probe-" + VALUE } });
const rendered = JSON.stringify(echoed);
out.errorRedacted = rendered.includes("***REDACTED***");
out.errorCarriesValue = rendered.includes(VALUE);
console.log(JSON.stringify(out));
`,
        false,
      );
      expect(out).toEqual({
        lockedAtStart: true,
        runRedacted: true,
        offerConsumed: true,
        heldAfterRun: true,
        errorRedacted: true,
        errorCarriesValue: false,
      });
    });

    test("an offer consumed by a wrapped attestation key signs twice and leaves the custody store locked", async () => {
      const out = await inProcess(`${PRELUDE}
const signing = await import(S + "/core/audit/attestation/signing.ts");
const { buildAttestationRecord } = await import(S + "/core/audit/attestation/record.ts");
const { collectAttestationManifest } = await import(S + "/core/audit/attestation/digest.ts");
const { attestationIndexStampReader } = await import(
  S + "/core/search/attestation-index-stamp.ts"
);
const { processDirsEnv } = await import(S + "/core/runtime/platform-dirs.ts");
process.env["CUSTODY_CHILD_PASS"] = PASSPHRASE;
signing.generateAttestationKeypair(vault, { protectToOwner: restrictToOwner, passphraseFromEnv: "CUSTODY_CHILD_PASS" });
delete process.env["CUSTODY_CHILD_PASS"];
const record = buildAttestationRecord(vault, collectAttestationManifest(vault, { readIndexStamp: attestationIndexStampReader(processDirsEnv()) }), { deviceId: "test-device", now: NOW });
const signed = [1, 2].map(() => signing.signAttestationRecord(record, vault, { protectToOwner: restrictToOwner }));
out.bothVerify = signed.every((s) => signing.verifyAttestationSignature(s, vault));
out.offerConsumed = process.env[${JSON.stringify(OFFER_ENV)}] === undefined;
out.custodyStillLocked = door.storeLockedForThisProcess(vault, restrictToOwner);
// A key operation through the door: the custody store refuses, and the
// recording invocation is never reached.
let custodyRefusal = "none";
let invoked = 0;
try {
  await door.runWithSecret(vault, "api-key", ["bun", "-e", "0"], {
    agent: "tester",
    now: NOW,
    protectToOwner: restrictToOwner,
    invoke: async () => {
      invoked += 1;
      return { stdout: "", stderr: "", exitCode: 0 };
    },
  });
} catch (err) {
  custodyRefusal = err instanceof door.SecretStoreLockedError ? "locked" : "other";
}
out.custodyRefusal = custodyRefusal;
out.invoked = invoked;
console.log(JSON.stringify(out));
`);
      expect(out).toEqual({
        lockedAtStart: true,
        bothVerify: true,
        offerConsumed: true,
        custodyStillLocked: true,
        custodyRefusal: "locked",
        invoked: 0,
      });
    });
  });
});
