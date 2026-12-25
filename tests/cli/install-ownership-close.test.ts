/**
 * When the ownership close fires, and when it must not.
 *
 * `o2b install --check` exits 0 for `not-installed` by design - the
 * operator never asked for that runtime - so "exit 0" is the wrong trigger
 * for a statement congratulating them on owning their brain: on a machine
 * where the install did nothing, it would be the only output. The close is
 * bound to a target that verified `ok`, and to an apply that ran, which are
 * the two states where something was actually established.
 *
 * The second thing pinned here is PARITY. The human `--check` table is
 * pinned byte-for-byte against the install documents and the JSON twin is
 * pinned by this file; nothing else would notice a close that reached one
 * surface and not the other, which is exactly how the two drifted before.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runCli as baseRunCli, type RunCliOptions, type RunResult } from "../helpers/run-cli.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { pathWithLauncher } from "../helpers/launcher-path.ts";
import { traceCliRoute } from "../helpers/route-load-trace.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

function runCli(args: ReadonlyArray<string>, opts: RunCliOptions = {}): Promise<RunResult> {
  return baseRunCli(args, { ...opts, subprocess: true });
}

let vault: string;
let home: string;
let configPath: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-ioc-v-"));
  home = mkdtempSync(join(tmpdir(), "o2b-ioc-h-"));
  configPath = join(home, "config.yaml");
  writeFileSync(configPath, `vault: "${vault}"\nagent_name: "claude-vps"\ntimezone: "UTC"\n`);
});

afterEach(() => {
  for (const p of [vault, home]) {
    try {
      rmSync(p, { recursive: true, force: true });
    } catch {}
  }
});

function envBase() {
  return {
    HOME: home,
    PATH: pathWithLauncher(),
    OPEN_SECOND_BRAIN_CONFIG: configPath,
    VAULT_DIR: vault,
    VAULT_AGENT_NAME: "claude-vps",
    VAULT_TIMEZONE: "UTC",
  };
}

/** The heading the composed statement always opens with. */
const CLOSE_HEADING = "Your data, and where it is:";

describe("a successful apply closes by saying what the operator owns", () => {
  test("the human surface names the resolved vault and the exceptions", async () => {
    const r = await runCli(["install", "--target", "cursor", "--apply", "--yes"], {
      env: envBase(),
    });
    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain(CLOSE_HEADING);
    expect(r.stdout).toContain(vault);
    // The counterexample is named rather than omitted.
    expect(r.stdout).toContain("opencode session spool");
  });

  test("the machine surface carries the same value under data_ownership", async () => {
    const r = await runCli(["install", "--target", "cursor", "--apply", "--yes", "--json"], {
      env: envBase(),
    });
    expect(r.returncode).toBe(0);
    const payload = JSON.parse(r.stdout) as Record<string, unknown>;
    const ownership = payload["data_ownership"] as Record<string, unknown>;
    expect(ownership).toBeDefined();
    expect(ownership["vault"]).toBe(vault);
    // A verdict is always present, and it is allowed to be `undetermined`.
    expect(typeof (ownership["backing"] as Record<string, unknown>)["state"]).toBe("string");
    expect((ownership["outside_vault"] as ReadonlyArray<unknown>).length).toBeGreaterThan(0);
  });
});

describe("a verify only closes when something verified ok", () => {
  test("with nothing installed the close stays silent on both surfaces", async () => {
    const human = await runCli(["install", "--check"], { env: envBase() });
    expect(human.returncode).toBe(0);
    expect(human.stdout).toContain("not-installed");
    expect(human.stdout).not.toContain(CLOSE_HEADING);

    const machine = await runCli(["install", "--check", "--json"], { env: envBase() });
    expect(machine.returncode).toBe(0);
    expect(JSON.parse(machine.stdout)["data_ownership"]).toBeUndefined();
  });

  test("after an install, a passing check closes on both surfaces", async () => {
    await runCli(["install", "--target", "cursor", "--apply", "--yes"], { env: envBase() });

    const human = await runCli(["install", "--check", "--target", "cursor"], { env: envBase() });
    expect(human.returncode).toBe(0);
    expect(human.stdout).toContain(CLOSE_HEADING);

    const machine = await runCli(["install", "--check", "--target", "cursor", "--json"], {
      env: envBase(),
    });
    expect(machine.returncode).toBe(0);
    const ownership = JSON.parse(machine.stdout)["data_ownership"] as Record<string, unknown>;
    expect(ownership["vault"]).toBe(vault);
    // Three subprocess CLI runs: an apply plus both check surfaces.
  });
});

describe("the onboarding checklist carries the same field", () => {
  test("o2b onboarding --json exposes data_ownership beside the steps", async () => {
    const r = await runCli(["onboarding", "--json"], { env: envBase() });
    expect(r.returncode).toBe(0);
    const payload = JSON.parse(r.stdout) as Record<string, unknown>;
    expect(payload["steps"]).toBeDefined();
    const ownership = payload["data_ownership"] as Record<string, unknown>;
    expect(ownership["vault"]).toBe(vault);
    expect(ownership["backing"]).toBeDefined();
  });
});

describe("the statement opens secret custody only for a key kept in the store", () => {
  /** The files that hold, read or decrypt the store of secrets, and its door. */
  const CUSTODY = [
    "src/core/brain/secrets/crypto.ts",
    "src/core/brain/secrets/envelope.ts",
    "src/core/brain/secrets/index.ts",
    "src/core/brain/secrets/store.ts",
    "src/core/brain/secrets/value-cipher.ts",
  ];

  /** The custody files an apply loads, which ends by making the statement. */
  function custodyOfAnApply(key: string): string[] {
    const env = { ...envBase(), TAVILY_API_KEY: key };
    const args = ["install", "--target", "cursor", "--apply", "--yes"];
    const trace = traceCliRoute(args, env, home, "2026-11-15T12:00:00.000Z");
    expect([trace.exitCode, trace.stdout.includes(CLOSE_HEADING)]).toEqual([0, true]);
    return trace.files.filter((file) => CUSTODY.includes(file));
  }

  test("a key given in the environment loads no custody file", () => {
    expect(custodyOfAnApply(fakeCredential("tvly-", "fixture-key"))).toEqual([]);
  });

  test("a key that refers to the store opens the door of custody", () => {
    expect(custodyOfAnApply(fakeCredential("$", "secret:", "research-key"))).toEqual(CUSTODY);
  });
});
