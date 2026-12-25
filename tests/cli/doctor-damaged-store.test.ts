/**
 * A store that is there and cannot be opened is reported as that, never as
 * "there is no brain store" with the advice to initialise one.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { STORE_IDENTITY_FILE } from "../../src/core/store-engine/index.ts";
import { recordSwitchMarker } from "../../src/core/store/store-only.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { preferencePage } from "../helpers/private-entry-pair.ts";
import { runCli } from "../helpers/run-cli.ts";
import { digestVaultTree } from "../helpers/vault-digest.ts";

let env: StoreEnv | null = null;

afterEach(() => {
  env?.cleanup();
  env = null;
});

interface Report {
  readonly codes: ReadonlyArray<string>;
  readonly text: string;
  readonly errors: ReadonlyArray<string>;
  readonly exit: number;
}

/** `o2b brain doctor --json` with `flags` over the machine of `at`. */
const runOn = (at: StoreEnv, flags: ReadonlyArray<string> = []): ReturnType<typeof runCli> =>
  runCli(["brain", "doctor", "--json", ...flags], {
    env: {
      OPEN_SECOND_BRAIN_CONFIG: at.configPath,
      OPEN_SECOND_BRAIN_STORE_ROOT: at.storeRoot,
      XDG_STATE_HOME: process.env["XDG_STATE_HOME"] ?? "",
    },
  });

async function doctor(at: StoreEnv): Promise<Report> {
  const run = await runOn(at);
  if (run.stdout === "") throw new Error(run.stderr);
  const report = JSON.parse(run.stdout) as Record<string, Array<{ code: string }> | undefined>;
  const issues = [
    ...(report["errors"] ?? []),
    ...(report["warnings"] ?? []),
    ...(report["uncertain"] ?? []),
  ];
  return {
    codes: issues.map((issue) => issue.code),
    text: run.stdout,
    errors: (report["errors"] ?? []).map((issue) => issue.code),
    exit: run.returncode,
  };
}

const DAMAGE: ReadonlyArray<readonly [string, string, (identity: string) => void]> = [
  ["a broken identity", "store-root-invalid", (identity) => writeFileSync(identity, "{ cut")],
  ["a lost identity", "store-partition-lost", (identity) => rmSync(identity)],
];

for (const [name, code, damage] of DAMAGE) {
  describe(name, () => {
    test("is named on a machine with no vault", async () => {
      env = makeStoreEnv("o2b-damaged-store-", {
        legacyTree: false,
        configureVault: false,
        dualWrite: false,
      });
      damage(join(env.storeRoot, "shared", STORE_IDENTITY_FILE));
      const answer = await new MCPServer({ vault: null, configPath: env.configPath }).callTool(
        "brain_doctor",
        {},
      );
      expect(JSON.stringify(answer)).toContain(code);

      const report = await doctor(env);
      expect(report.errors).toContain(code);
      expect(report.exit).toBe(1);
      expect(report.codes).not.toContain("brain-root-absent");
      expect(report.text).not.toContain("there is no brain store");
    });

    test("is named on a switched machine whose vault holds no legacy tree", async () => {
      env = makeStoreEnv("o2b-damaged-store-", { legacyTree: false, dualWrite: false });
      recordSwitchMarker(env.storeRoot, "dev-a");
      damage(join(env.storeRoot, "shared", STORE_IDENTITY_FILE));
      const report = await doctor(env);
      expect(report.errors).toContain(code);
      expect(report.exit).toBe(1);
      expect(report.text).not.toContain("run `o2b brain init`");
    });

    test("is named when the machine has not switched and nothing binds the vault to the store", async () => {
      env = makeStoreEnv("o2b-damaged-store-", { legacyTree: false, dualWrite: false });
      damage(join(env.storeRoot, "shared", STORE_IDENTITY_FILE));
      const report = await doctor(env);
      expect(report.errors).toContain(code);
      expect(report.exit).toBe(1);
      expect(report.codes).not.toContain("brain-root-absent");
    });

    test("is named by a repair, which writes nothing to the legacy pages", async () => {
      env = makeStoreEnv("o2b-damaged-store-", { dualWrite: false });
      const page = join(env.vault, "Brain/preferences/pref-worn.md");
      mkdirSync(dirname(page), { recursive: true });
      writeFileSync(page, preferencePage("pref-worn", { body: "See [[pref-gone]]." }));
      // Two findings a repair fixes by itself where the pages are the records.
      const run = join(env.vault, "Brain/log/dream-runs/run-cut.jsonl");
      mkdirSync(dirname(run), { recursive: true });
      writeFileSync(
        run,
        `${JSON.stringify({ phase: "started", at: "2026-07-18T00:00:00.000Z", run_id: "run-cut" })}\n`,
      );
      recordSwitchMarker(env.storeRoot, "dev-a");
      damage(join(env.storeRoot, "shared", STORE_IDENTITY_FILE));
      const before = digestVaultTree(env.vault, { mtime: true });
      const server = new MCPServer(
        { vault: env.vault, configPath: env.configPath },
        { reach: TRANSPORT_REACH.local },
      );
      for (const apply of [false, true]) {
        const answer = await server.callTool("brain_doctor", { repair: true, apply });
        expect(JSON.stringify(answer)).toContain(code);
        const cli = await runOn(env, ["--repair", ...(apply ? ["--apply", "--yes"] : [])]);
        expect(cli.stdout).toContain(code);
        expect(cli.returncode).toBe(0);
      }
      expect(digestVaultTree(env.vault, { mtime: true })).toBe(before);
    });
  });
}

test("a damaged store does not cut the report short, and a sound one exits 0", async () => {
  env = makeStoreEnv("o2b-damaged-store-", { dualWrite: false });
  const page = join(env.vault, "Brain/preferences/pref-worn.md");
  mkdirSync(dirname(page), { recursive: true });
  writeFileSync(page, preferencePage("pref-worn", { body: "See [[pref-gone]]." }));
  const sound = await doctor(env);
  expect({ errors: sound.errors, exit: sound.exit }).toEqual({ errors: [], exit: 0 });
  writeFileSync(join(env.storeRoot, "shared", STORE_IDENTITY_FILE), "{ cut");
  const damaged = await doctor(env);
  expect(damaged.exit).toBe(1);
  expect(damaged.errors).toEqual(["store-root-invalid"]);
  // What the pass finds besides the store is still reported.
  expect(sound.codes).toContain("broken-backlinks");
  expect(damaged.codes).toContain("broken-backlinks");
});

test("a machine with no vault and no store is still told to create one", async () => {
  env = makeStoreEnv("o2b-damaged-store-", {
    legacyTree: false,
    configureVault: false,
    dualWrite: false,
    partitions: [],
  });
  await expect(doctor(env)).rejects.toThrow("no brain store is in use");
});
