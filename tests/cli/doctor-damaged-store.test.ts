/**
 * A store that is there and cannot be opened is reported as that, never as
 * "there is no brain store" with the advice to initialise one.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { STORE_IDENTITY_FILE } from "../../src/core/store/constants.ts";
import { recordSwitchMarker } from "../../src/core/store/store-only.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { runCli } from "../helpers/run-cli.ts";

let env: StoreEnv | null = null;

afterEach(() => {
  env?.cleanup();
  env = null;
});

interface Report {
  readonly codes: ReadonlyArray<string>;
  readonly text: string;
}

/** `o2b brain doctor --json` over the machine of `at`. */
async function doctor(at: StoreEnv): Promise<Report> {
  const run = await runCli(["brain", "doctor", "--json"], {
    env: {
      OPEN_SECOND_BRAIN_CONFIG: at.configPath,
      OPEN_SECOND_BRAIN_STORE_ROOT: at.storeRoot,
      XDG_STATE_HOME: process.env["XDG_STATE_HOME"] ?? "",
    },
  });
  if (run.stdout === "") throw new Error(run.stderr);
  const report = JSON.parse(run.stdout) as Record<string, Array<{ code: string }> | undefined>;
  const issues = [
    ...(report["errors"] ?? []),
    ...(report["warnings"] ?? []),
    ...(report["uncertain"] ?? []),
  ];
  return { codes: issues.map((issue) => issue.code), text: run.stdout };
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
      expect(report.codes).toContain(code);
      expect(report.codes).not.toContain("brain-root-absent");
      expect(report.text).not.toContain("there is no brain store");
    });

    test("is named on a switched machine whose vault holds no legacy tree", async () => {
      env = makeStoreEnv("o2b-damaged-store-", { legacyTree: false, dualWrite: false });
      recordSwitchMarker(env.storeRoot, "dev-a");
      damage(join(env.storeRoot, "shared", STORE_IDENTITY_FILE));
      const report = await doctor(env);
      expect(report.codes).toContain(code);
      expect(report.text).not.toContain("run `o2b brain init`");
    });
  });
}

test("a machine with no vault and no store is still told to create one", async () => {
  env = makeStoreEnv("o2b-damaged-store-", {
    legacyTree: false,
    configureVault: false,
    dualWrite: false,
    partitions: [],
  });
  await expect(doctor(env)).rejects.toThrow("no brain store is in use");
});
