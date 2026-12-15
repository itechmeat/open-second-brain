/**
 * The named-secret resolver is installed into the configuration's port by
 * entry code: every route that loads the resolver (the command line's
 * dispatch, the MCP server, its tool table and the OpenClaw bridge)
 * installs it when its entry module loads, before any configuration use.
 * A process that loads none of them keeps the port empty, and a `$secret:`
 * reference then refuses by name instead of being read as literal text.
 *
 * Each case runs in a fresh process, so the module cache of one entry
 * cannot install the resolver for another.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const ROOT = resolve(import.meta.dir, "..", "..");
const CHILD = join(import.meta.dir, "secret-resolver-install-child.ts");
const PROBE_NAME = "O2B_RESOLVER_INSTALL_PROBE";
const PROBE_VALUE = "resolver-install-probe-value";

let scratch: string;
let vault: string;

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), "o2b-resolver-install-"));
  vault = join(scratch, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** The report line of one child run that loads `entry` first. */
function run(entry: string): string {
  const env: Record<string, string | undefined> = {
    ...process.env,
    HOME: join(scratch, "home"),
    XDG_CONFIG_HOME: join(scratch, "config"),
    XDG_DATA_HOME: join(scratch, "data"),
    XDG_STATE_HOME: join(scratch, "state"),
    TELEGRAM_BOT_TOKEN: `$secret:${PROBE_NAME}`,
    [PROBE_NAME]: PROBE_VALUE,
  };
  delete env["OPEN_SECOND_BRAIN_CONFIG"];
  const child = spawnSync(process.execPath, [CHILD, ROOT, entry, vault], {
    env: env as NodeJS.ProcessEnv,
    encoding: "utf8",
  });
  expect(child.status).toBe(0);
  return child.stdout.trim();
}

describe("the entry routes install the named-secret resolver", () => {
  for (const entry of [
    "src/cli/dispatch.ts",
    "src/mcp/server.ts",
    "src/mcp/tools.ts",
    "src/openclaw/index.ts",
  ]) {
    test(`${entry} resolves a $secret: reference once it is loaded`, () => {
      expect(run(entry)).toBe(`resolved:${PROBE_VALUE}`);
    });
  }

  test("a process that loads no entry refuses the reference by name", () => {
    expect(run("none")).toMatch(/^refused:no named-secret resolver is installed/);
  });
});
