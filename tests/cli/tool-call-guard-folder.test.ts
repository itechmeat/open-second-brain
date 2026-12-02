/**
 * `o2b tool-call` judges the installed version for the shell's working
 * folder, for every tool (change stale-session-after-update, design D3.1 and
 * D7.3; spec `outdated-server-guard`). The bridge runs from a copy of this
 * repository's code inside a temporary Claude Code plugin cache at 2.3.1,
 * whose record names one version for the user and another for a project:
 * a write tool run from that project is refused exactly when the project's
 * entry names another version, whatever the user's entry says. Only
 * `brain_pulse` also gets the folder as the caller's folder; that half is
 * pinned by `tests/cli/tool-call-pulse.test.ts`. No test reads the real
 * home, record or data folder.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { STALE_SERVER_REFUSAL } from "../../src/mcp/stale-server.ts";
import { STORE_DUAL_WRITE_ENV, STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import {
  copyCodeInto,
  makeInstalledCache,
  projectEntry,
  userEntry,
  type PluginCache,
} from "../helpers/installed-cache.ts";

let machine: string;
let cache: PluginCache;
let v231: string;
let v232: string;

beforeAll(() => {
  machine = mkdtempSync(join(tmpdir(), "o2b-tool-call-guard-"));
  cache = makeInstalledCache(machine);
  v231 = join(cache.pluginFolder, "2.3.1");
  copyCodeInto(v231, "2.3.1");
  v232 = cache.install("2.3.2");
});
afterAll(() => rmSync(machine, { recursive: true, force: true }));

let env: StoreEnv;
let project: string;
beforeEach(() => {
  env = makeStoreEnv("o2b-tool-call-guard-run-", { legacyTree: false });
  project = join(env.parent, "work", "alpha");
  mkdirSync(join(project, ".git"), { recursive: true });
});
afterEach(() => env.cleanup());

/** `o2b tool-call brain_note` of the 2.3.1 cache folder, run from `cwd`. */
async function note(cwd: string): Promise<{ exit: number; stderr: string }> {
  const home = join(env.parent, "home");
  const proc = Bun.spawn(
    [
      "bun",
      join(v231, "src", "cli", "main.ts"),
      "tool-call",
      "brain_note",
      "--tool-arg",
      "text=A note from the bridge.",
    ],
    {
      cwd,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        PATH: process.env["PATH"] ?? "",
        HOME: home,
        XDG_CONFIG_HOME: join(home, ".config"),
        XDG_CACHE_HOME: join(home, ".cache"),
        XDG_STATE_HOME: join(env.parent, "state"),
        XDG_DATA_HOME: join(env.parent, "data"),
        LOCALAPPDATA: join(env.parent, "state"),
        OPEN_SECOND_BRAIN_CONFIG: env.configPath,
        [STORE_ROOT_ENV]: env.storeRoot,
        [STORE_DUAL_WRITE_ENV]: "1",
        O2B_DEVICE_ID: "dev-a",
        OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
      },
    },
  );
  const [stderr, exit] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  await new Response(proc.stdout).text();
  return { exit, stderr };
}

describe("o2b tool-call judges the version installed for the shell's folder", () => {
  test(
    "a write from a project whose entry names 2.3.2 is refused, though the user's entry names 2.3.1",
    async () => {
      cache.record([userEntry(v231), projectEntry(v232, project)]);
      const run = await note(project);
      expect(run.stderr).toContain(STALE_SERVER_REFUSAL);
      expect(run.stderr).toContain("Open Second Brain 2.3.2 is installed");
      expect(run.exit).toBe(1);
    },
    CLI_SPAWN_BUDGET_MS,
  );

  test(
    "a write from a project whose entry names 2.3.1 runs, though the user's entry names 2.3.2",
    async () => {
      cache.record([userEntry(v232), projectEntry(v231, project)]);
      const run = await note(project);
      expect(run.stderr).not.toContain(STALE_SERVER_REFUSAL);
      expect(run.exit).toBe(0);
    },
    CLI_SPAWN_BUDGET_MS,
  );
});
