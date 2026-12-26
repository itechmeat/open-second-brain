/**
 * `o2b aider wrap` writes its context file into a folder of the vault. A link
 * at that folder leads the write elsewhere, and into the folder of version
 * control it must not go.
 */
import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { homeEnv } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();

/** Wrap a program that ends at once, in a vault whose folder of ours is `made`. */
async function wrapped(made: (vault: string) => void) {
  const root = mkTemp("o2b-aider-wrap-");
  const vault = join(root, "vault");
  mkdirSync(join(vault, ".git"), { recursive: true });
  made(vault);
  const result = await runCli(
    ["aider", "wrap", "--vault", vault, "--aider-bin", process.execPath, "--", "--version"],
    {
      cwd: root,
      env: { ...homeEnv(root), OPEN_SECOND_BRAIN_STORE_ROOT: join(root, "store"), VAULT_DIR: "" },
    },
  );
  return { vault, result };
}

test("the context file of a session is not written into the version control folder", async () => {
  const { vault, result } = await wrapped((at) =>
    symlinkSync(join(at, ".git"), join(at, ".open-second-brain"), "junction"),
  );
  expect(readdirSync(join(vault, ".git"))).toEqual([]);
  expect(result.returncode).toBe(1);
  expect(result.stderr).toMatch(/^error: .*version control/);
});

test("a folder of our own takes it", async () => {
  const { vault } = await wrapped(() => {});
  const page = join(vault, ".open-second-brain", "aider-context.md");
  expect(existsSync(page)).toBe(true);
  expect(readFileSync(page, "utf8")).toContain(vault);
});
