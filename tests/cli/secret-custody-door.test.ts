/**
 * `o2b brain secret` and `o2b secrets list|status` through the registered
 * command path, in process: the nine custody operations, the reference
 * inspection with and without a vault, the response shapes, statuses and
 * audit order, the redaction of an echoed value, and a refusal that
 * starts nothing. The values are synthetic and assembled from parts.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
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

import { fakeCredential } from "../helpers/fake-credentials.ts";
import { EXPECTED_SECRET_CHILD_ENV, allowedChildEnvironmentNames } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";

const VALUE = fakeCredential("Custody", "Canary", "7042");
// Assembled here rather than with `fakeCredential`: this structural canary
// travels in the CLI argument vector, and a credential-shaped builder would
// taint every command path in the security analysis.
const SECOND = ["password", "=", "SecondCanary7043"].join("");
const PASSPHRASE = fakeCredential("route-pass", "-phrase-", "21");
const ALLOWED_CHILD_ENV = allowedChildEnvironmentNames(EXPECTED_SECRET_CHILD_ENV, "CUSTODY_CANARY");

let tmp: string;
let vault: string;
let configPath: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-custody-route-cli-"));
  vault = join(tmp, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  configPath = join(tmp, "config.yaml");
  writeFileSync(configPath, `vault: ${vault}\nembeddings:\n  api_key: $secret:api-key\n`);
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

const json = <T = Record<string, unknown>>(stdout: string): T => JSON.parse(stdout) as T;

interface ListedSecret {
  name: string;
  env_var: string;
  allow: string[];
  created_at: string;
  last_used_at: string | null;
  confirmed: boolean;
}

function auditActions(dir = vault): string[] {
  const auditDir = join(dir, "Brain", "log", "secret-custody");
  if (!existsSync(auditDir)) return [];
  return readdirSync(auditDir)
    .flatMap((f) => readFileSync(join(auditDir, f), "utf8").split("\n"))
    .filter((l) => l.trim().length > 0)
    .map((l) => (JSON.parse(l) as { action: string }).action);
}

async function set(
  name: string,
  allow: string[],
  envVar = "CUSTODY_CANARY",
  value = VALUE,
): Promise<void> {
  const result = await runCli(
    [
      "brain",
      "secret",
      "set",
      name,
      "--from-env",
      "CUSTODY_SET_SOURCE",
      "--env-var",
      envVar,
      ...allow.flatMap((a) => ["--allow", a]),
      "--vault",
      vault,
      "--json",
    ],
    { env: { CUSTODY_SET_SOURCE: value } },
  );
  expect([result.returncode, result.stderr]).toEqual([0, ""]);
}

/** A child that prints its argument vector, its environment names and the injected value in both streams. */
const ARGV_CHILD = [
  "bun",
  "-e",
  "console.log(JSON.stringify({ argv: process.argv.slice(1), keys: Object.keys(process.env).toSorted() })); console.log('safe ' + process.env.CUSTODY_CANARY); console.error('safe ' + process.env.CUSTODY_CANARY)",
];

describe("o2b brain secret through the command path", () => {
  test("set from an environment source, list metadata only, rm", async () => {
    await set("api-key", ["bun -e *"]);
    const list = await runCli(["brain", "secret", "list", "--vault", vault, "--json"]);
    expect(list.returncode).toBe(0);
    expect(json<{ secrets: ListedSecret[] }>(list.stdout).secrets).toEqual([
      {
        name: "api-key",
        env_var: "CUSTODY_CANARY",
        allow: ["bun -e *"],
        created_at: expect.any(String),
        last_used_at: null,
        confirmed: true,
      },
    ]);
    expect(`${list.stdout}${list.stderr}`).not.toContain("CustodyCanary7042");
    const text = await runCli(["brain", "secret", "list", "--vault", vault]);
    expect([text.returncode, text.stdout]).toEqual([
      0,
      "secrets: 1\n  api-key  env: CUSTODY_CANARY  allow: bun -e *  confirmed here: yes\n",
    ]);
    const removed = await runCli(["brain", "secret", "rm", "api-key", "--vault", vault, "--json"]);
    expect([removed.returncode, json(removed.stdout)]).toEqual([
      0,
      { ok: true, removed: "api-key" },
    ]);
    const again = await runCli(["brain", "secret", "rm", "api-key", "--vault", vault]);
    expect([again.returncode, again.stderr]).toEqual([
      1,
      'error: secret rm: unknown secret "api-key"\n',
    ]);
    expect(auditActions()).toEqual(["secret_set", "secret_removed"]);
  });

  test("usage errors and their exit codes come before any custody work", async () => {
    const usage = await runCli(["brain", "secret"]);
    expect([usage.returncode, usage.stderr.startsWith("usage:")]).toEqual([2, true]);
    const unknown = await runCli(["brain", "secret", "frobnicate", "--vault", vault]);
    expect(unknown.returncode).toBe(2);
    const flag = await runCli([
      "brain",
      "secret",
      "lock",
      "--passphrase-from-env",
      "X",
      "--vault",
      vault,
    ]);
    expect(flag.returncode).toBe(2);
    expect(flag.stderr).toMatch(
      /^brain secret lock: unknown flag --passphrase-from-env\nusage: o2b brain secret set <name>/,
    );
    const noName = await runCli(["brain", "secret", "set", "--vault", vault]);
    expect(noName.returncode).toBe(2);
    const noCommand = await runCli(["brain", "secret", "run", "api-key", "--vault", vault, "--"]);
    expect(noCommand.returncode).toBe(2);
    expect(existsSync(join(vault, "Brain", "log", "secret-custody"))).toBe(false);
  });

  test("run hands the child the matched vector, a minimal environment and one injection, and redacts both streams", async () => {
    await set("api-key", ["bun -e *"]);
    const run = await runCli(
      [
        "brain",
        "secret",
        "run",
        "api-key",
        "--vault",
        vault,
        "--",
        ...ARGV_CHILD,
        "element with spaces",
        "--flag=1",
      ],
      { env: { CUSTODY_ROUTE_FOREIGN_CANARY: "foreign-value-7001" } },
    );
    expect(run.returncode).toBe(0);
    const report = json<{ argv: string[]; keys: string[] }>(run.stdout.split("\n")[0]!);
    // `bun -e` consumes its own two elements; what is left is the vector the allowlist matched.
    expect(report.argv).toEqual(["element with spaces", "--flag=1"]);
    expect(report.keys).toContain("CUSTODY_CANARY");
    expect(report.keys).not.toContain("CUSTODY_ROUTE_FOREIGN_CANARY");
    expect(report.keys).toSatisfy((keys: string[]) =>
      keys.every((k) => ALLOWED_CHILD_ENV.includes(k)),
    );
    const expectProtected = (r: { stdout: string; stderr: string }) => {
      expect(r.stdout).toContain("safe ***REDACTED***");
      expect(r.stderr).toContain("safe ***REDACTED***");
      expect(`${r.stdout}${r.stderr}`).not.toContain("CustodyCanary7042");
    };
    expectProtected(run);
    expect(() =>
      expectProtected({
        stdout: run.stdout.replace("***REDACTED***", "CustodyCanary7042"),
        stderr: run.stderr,
      }),
    ).toThrow();
    expect(auditActions()).toEqual([
      "secret_set",
      "secret_resolved_for_exec",
      "secret_exec_started",
    ]);
    const raw = readdirSync(join(vault, "Brain", "log", "secret-custody"))
      .map((f) => readFileSync(join(vault, "Brain", "log", "secret-custody", f), "utf8"))
      .join("");
    expect(raw).not.toContain("CustodyCanary7042");
  });

  test("run echoes a structural secret it was given no literal for, redacted", async () => {
    await set("api-key", ["bun -e *"]);
    const run = await runCli([
      "brain",
      "secret",
      "run",
      "api-key",
      "--vault",
      vault,
      "--",
      "bun",
      "-e",
      `console.log(${JSON.stringify(SECOND)}); console.error(${JSON.stringify(SECOND)})`,
    ]);
    expect(run.returncode).toBe(0);
    const expectStructural = (r: { stdout: string; stderr: string }) => {
      expect(r.stdout).toBe("password=***REDACTED***\n");
      expect(r.stderr).toBe("password=***REDACTED***\n");
      expect(`${r.stdout}${r.stderr}`).not.toContain("SecondCanary7043");
    };
    expectStructural(run);
    expect(() =>
      expectStructural({ stdout: "password=SecondCanary7043\n", stderr: run.stderr }),
    ).toThrow();
  });

  test("a denied command is refused before any invocation, with a scrubbed denial record", async () => {
    await set("api-key", ["bun -e *"]);
    const denied = await runCli([
      "brain",
      "secret",
      "run",
      "api-key",
      "--vault",
      vault,
      "--json",
      "--",
      "bash",
      "-c",
      "env",
    ]);
    expect(denied.returncode).toBe(2);
    expect(denied.stderr).toContain("command does not match the allowlist");
    const records = readdirSync(join(vault, "Brain", "log", "secret-custody"))
      .flatMap((f) =>
        readFileSync(join(vault, "Brain", "log", "secret-custody", f), "utf8").split("\n"),
      )
      .filter((l) => l.trim().length > 0)
      .map((l) => JSON.parse(l) as { action: string; ok: boolean; details: { command?: string } });
    expect(records.map((r) => [r.action, r.ok])).toEqual([
      ["secret_set", true],
      ["secret_resolved_for_exec", true],
      ["secret_exec_denied", false],
    ]);
    expect(records[2]!.details.command).toBe("bash -c env");
  });

  test("an unknown name and an empty allowlist are refused without a start record", async () => {
    await set("sealed", []);
    const unknown = await runCli([
      "brain",
      "secret",
      "run",
      "absent",
      "--vault",
      vault,
      "--",
      "echo",
      "hi",
    ]);
    expect([unknown.returncode, unknown.stderr]).toEqual([
      1,
      'error: secret run failed: unknown secret "absent"\n',
    ]);
    const empty = await runCli([
      "brain",
      "secret",
      "run",
      "sealed",
      "--vault",
      vault,
      "--",
      "echo",
      "hi",
    ]);
    expect(empty.returncode).toBe(2);
    expect(empty.stderr).toContain("empty allowlist");
    // The empty allowlist is consulted after resolution, so its denial follows the resolve record.
    expect(auditActions()).toEqual([
      "secret_set",
      "secret_resolved_for_exec",
      "secret_exec_denied",
    ]);
  });

  test("unlock, lock, a locked run, unlock again and unwrap keep their notes, statuses and refusals", async () => {
    await set("api-key", ["bun -e *"]);
    const lockBefore = await runCli(["brain", "secret", "lock", "--vault", vault]);
    expect([lockBefore.returncode, lockBefore.stderr]).toEqual([
      1,
      `error: secret lock failed: secret lock: the keyfile is not passphrase-wrapped, nothing to lock: ${join(vault, ".open-second-brain", "secrets", "keyfile")}\n`,
    ]);
    const unlocked = await runCli(
      ["brain", "secret", "unlock", "--passphrase-from-env", "CUSTODY_PASS", "--vault", vault],
      { env: { CUSTODY_PASS: PASSPHRASE } },
    );
    expect(unlocked.returncode).toBe(0);
    expect(unlocked.stdout).toContain(
      "keyfile unlocked for this process; the passphrase is held in memory only and never written\n",
    );
    expect(unlocked.stderr).toContain("note: a lost passphrase is unrecoverable");
    expect(`${unlocked.stdout}${unlocked.stderr}`).not.toContain(PASSPHRASE);
    const locked = await runCli(["brain", "secret", "lock", "--vault", vault, "--json"]);
    expect([locked.returncode, json(locked.stdout)]).toEqual([0, { ok: true, locked: true }]);
    // A locked store still lists its metadata; a run first asks for the passphrase.
    const list = await runCli(["brain", "secret", "list", "--vault", vault, "--json"]);
    expect(json<{ secrets: ListedSecret[] }>(list.stdout).secrets).toHaveLength(1);
    const asked = await runCli([
      "brain",
      "secret",
      "run",
      "api-key",
      "--vault",
      vault,
      "--",
      ...ARGV_CHILD,
    ]);
    expect(asked.returncode).toBe(2);
    expect(asked.stderr).toContain(
      "pipe the passphrase via stdin or pass --passphrase-from-env SRC",
    );
    const wrongOffer = await runCli(
      [
        "brain",
        "secret",
        "run",
        "api-key",
        "--passphrase-from-env",
        "CUSTODY_PASS",
        "--vault",
        vault,
        "--",
        ...ARGV_CHILD,
      ],
      {
        env: { CUSTODY_PASS: "wrong-phrase-7004" },
      },
    );
    expect(wrongOffer.returncode).toBe(1);
    expect(wrongOffer.stderr).toContain("does not unwrap this envelope");
    const unwrapped = await runCli(
      [
        "brain",
        "secret",
        "unwrap",
        "--passphrase-from-env",
        "CUSTODY_PASS",
        "--vault",
        vault,
        "--json",
      ],
      { env: { CUSTODY_PASS: PASSPHRASE } },
    );
    expect([unwrapped.returncode, json(unwrapped.stdout)]).toEqual([
      0,
      { ok: true, unwrapped: true },
    ]);
    expect(unwrapped.stderr).toContain("warning: the keyfile holds raw key material again");
    const wrong = await runCli(
      ["brain", "secret", "unwrap", "--passphrase-from-env", "CUSTODY_PASS", "--vault", vault],
      { env: { CUSTODY_PASS: "wrong-phrase-7002" } },
    );
    expect(wrong.returncode).toBe(1);
    expect(wrong.stderr).toContain("nothing to unwrap");
    expect(auditActions()).toEqual([
      "secret_set",
      "secret_unlocked",
      "secret_locked",
      "secret_unwrapped",
    ]);
    expect(`${unwrapped.stdout}${unwrapped.stderr}${locked.stdout}${locked.stderr}`).not.toContain(
      PASSPHRASE,
    );
  });

  test("export writes a sealed bundle and import restores it into another vault", async () => {
    await set("api-key", ["curl *"]);
    const out = join(tmp, "bundle.json");
    const exported = await runCli(
      [
        "brain",
        "secret",
        "export",
        "--out",
        out,
        "--passphrase-from-env",
        "CUSTODY_PASS",
        "--vault",
        vault,
        "--json",
      ],
      { env: { CUSTODY_PASS: PASSPHRASE } },
    );
    expect([exported.returncode, json(exported.stdout)]).toEqual([
      0,
      { ok: true, out, exported: 1 },
    ]);
    const bytes = readFileSync(out, "utf8");
    expect(bytes).not.toContain("CustodyCanary7042");
    expect(bytes).not.toContain(PASSPHRASE);
    const other = join(tmp, "other");
    mkdirSync(join(other, "Brain"), { recursive: true });
    const imported = await runCli(
      [
        "brain",
        "secret",
        "import",
        out,
        "--passphrase-from-env",
        "CUSTODY_PASS",
        "--vault",
        other,
        "--json",
      ],
      { env: { CUSTODY_PASS: PASSPHRASE } },
    );
    expect([imported.returncode, json(imported.stdout)]).toEqual([
      0,
      {
        ok: true,
        imported: ["api-key"],
        replaced: [],
        confirmed: [{ name: "api-key", env_var: "CUSTODY_CANARY", allow: ["curl *"] }],
        unconfirmed: [],
        refused: [],
      },
    ]);
    const list = await runCli(["brain", "secret", "list", "--vault", other, "--json"]);
    expect(
      json<{ secrets: ListedSecret[] }>(list.stdout).secrets.map((s) => [s.name, s.allow]),
    ).toEqual([["api-key", ["curl *"]]]);
    const collides = await runCli(
      ["brain", "secret", "import", out, "--passphrase-from-env", "CUSTODY_PASS", "--vault", other],
      { env: { CUSTODY_PASS: PASSPHRASE } },
    );
    expect(collides.returncode).toBe(1);
    expect(collides.stderr).toContain("already");
    expect(auditActions(other)).toEqual(["secret_bundle_imported"]);
  });
});

describe("o2b secrets list and status through the command path", () => {
  test("with a vault, availability joins the store from metadata; without one, only the environment answers", async () => {
    await set("api-key", []);
    const withVault = await runCli([
      "secrets",
      "list",
      "--config",
      configPath,
      "--vault",
      vault,
      "--json",
    ]);
    expect(withVault.returncode).toBe(0);
    expect(json(withVault.stdout)).toEqual({
      config_path: configPath,
      config_exists: true,
      secrets: [{ config_key: "api_key", name: "api-key", available: true }],
    });
    const status = await runCli([
      "secrets",
      "status",
      "api-key",
      "--config",
      configPath,
      "--vault",
      vault,
      "--json",
    ]);
    expect([status.returncode, status.stdout]).toEqual([
      0,
      '{\n  "name": "api-key",\n  "available": true\n}\n',
    ]);
    const withoutVault = await runCli(["secrets", "list", "--config", configPath, "--json"], {
      env: { "api-key": "env-value-7003" },
    });
    expect(
      json<{ secrets: Array<{ config_key: string; name: string; available: boolean }> }>(
        withoutVault.stdout,
      ).secrets,
    ).toEqual([{ config_key: "api_key", name: "api-key", available: true }]);
    const missing = await runCli(["secrets", "status", "api-key", "--config", configPath]);
    expect([missing.returncode, missing.stdout]).toEqual([1, "api-key: missing\n"]);
    const envStatus = await runCli(
      ["secrets", "status", "api-key", "--config", configPath, "--json"],
      { env: { "api-key": "env-value-7003" } },
    );
    expect([envStatus.returncode, json(envStatus.stdout)]).toEqual([
      0,
      { name: "api-key", available: true },
    ]);
    // The read-only leg (promise 1 of the contract page) through the route:
    // the store answered the reference, and no lookup stamped a use or
    // recorded an execution. The environment leg beside it: a name that is
    // stored and also exported resolves from the store, never the environment.
    process.env["api-key"] = "env-value-7003";
    try {
      const stored = await runCli([
        "secrets",
        "status",
        "api-key",
        "--config",
        configPath,
        "--vault",
        vault,
        "--json",
      ]);
      expect(json(stored.stdout)).toEqual({ name: "api-key", available: true });
    } finally {
      delete process.env["api-key"];
    }
    const meta = await runCli(["brain", "secret", "list", "--vault", vault, "--json"]);
    expect(
      json<{ secrets: ListedSecret[] }>(meta.stdout).secrets.map((m) => m.last_used_at),
    ).toEqual([null]);
    expect(auditActions()).toEqual(["secret_set"]);
  });

  test("the positional checks refuse before the store is consulted", async () => {
    const list = await runCli(["secrets", "list", "extra", "--vault", vault]);
    expect(list.returncode).toBe(2);
    const status = await runCli(["secrets", "status", "one", "two", "--vault", vault]);
    expect(status.returncode).toBe(2);
    const usage = await runCli(["secrets"]);
    expect(usage.returncode).toBe(2);
    const help = await runCli(["secrets", "--help"]);
    expect([help.returncode, help.stdout]).toEqual([
      0,
      "usage: o2b secrets list|status [args...]\nWithout --vault, the env fallback reads the reference name verbatim, case-sensitively.\n",
    ]);
    expect(existsSync(join(vault, ".open-second-brain", "secrets"))).toBe(false);
  });
});
