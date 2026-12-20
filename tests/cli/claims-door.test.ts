/**
 * The claims commands through the CLI in process on the head: the
 * handlers reach the claims door and return their results.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { main } from "../../src/cli/main.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runInProcess } from "../helpers/in-process-cli.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function setup(): { root: string; vault: string; configPath: string; env: Record<string, string> } {
  const root = mkdtempSync(join(tmpdir(), "o2b-claims-cli-door-"));
  roots.push(root);
  const vault = join(root, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(join(vault, "Notes"), { recursive: true });
  writeFileSync(join(vault, "Brain", "_brain.yaml"), "schema_version: 1\n", "utf8");
  writeFileSync(
    join(vault, "Notes", "rollout.md"),
    "---\ntitle: Rollout\n---\n\n# Rollout\n",
    "utf8",
  );
  const configPath = join(root, "config.yaml");
  writeFileSync(configPath, `vault: ${vault}\nagent_name: tester\n`, "utf8");
  const env: Record<string, string> = {
    PATH: process.env["PATH"] ?? "",
    HOME: join(root, "home"),
    XDG_CONFIG_HOME: join(root, "config-home"),
    XDG_STATE_HOME: join(root, "state"),
    XDG_DATA_HOME: join(root, "data"),
    LOCALAPPDATA: join(root, "state"),
    OPEN_SECOND_BRAIN_CONFIG: configPath,
    O2B_TEST_PRELOAD: process.env["O2B_TEST_PRELOAD"] ?? "1",
  };
  return { root, vault, configPath, env };
}

describe("claims commands through the CLI in process", () => {
  test("brain claims, entity list, schema report, label show, dead-end list and tension list run", async () => {
    const { root, env } = setup();
    const runs: Array<[string[], (stdout: string) => void]> = [
      [
        ["brain", "claims", "--json"],
        (stdout) => expect(JSON.parse(stdout)).toMatchObject({ claims: [] }),
      ],
      [
        ["brain", "entity", "list", "--json"],
        (stdout) => expect(JSON.parse(stdout)).toMatchObject({ entities: [] }),
      ],
      [
        ["brain", "schema", "report", "--json"],
        (stdout) => expect(JSON.parse(stdout)).toBeDefined(),
      ],
      [
        ["brain", "label", "Notes/rollout.md", "--show", "--json"],
        (stdout) => expect(JSON.parse(stdout)).toBeDefined(),
      ],
      [
        ["brain", "dead-end", "list", "--json"],
        (stdout) => expect(JSON.parse(stdout)).toBeDefined(),
      ],
      [
        ["brain", "tension", "list", "--json"],
        (stdout) => expect(JSON.parse(stdout)).toBeDefined(),
      ],
      [
        ["brain", "facts", "decompose", "--text", "The sky is blue.", "--json"],
        (stdout) => expect(JSON.parse(stdout)).toBeDefined(),
      ],
    ];
    for (const [args, check] of runs) {
      const result = await runInProcess(main, args, { env, cwd: root });
      expect([args.join(" "), result.returncode]).toEqual([args.join(" "), 0]);
      check(result.stdout);
    }
  });
});
