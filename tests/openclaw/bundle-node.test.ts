/**
 * The OpenClaw bundle runs under Node, not Bun, from inside its package.
 *
 * `openclaw/index.js` is built with `--target=node`, and OpenClaw loads it
 * in a Node process where the `Bun` global does not exist. The bundle
 * therefore cannot call a Bun-only API on any path its tools reach, and a
 * Bun test process cannot notice when it does: `Bun` is defined there. So
 * this test loads the committed bundle in a real `node` and drives it.
 *
 * Two paths are driven:
 *
 *  - the contended first use of the installation secret:
 *    `second_brain_status` renders `vault_path` through the opaque store
 *    reference, which generates the secret under a directory lock and waits
 *    between attempts while another process holds it. That wait is the one
 *    place the bundle used to call `Bun.sleepSync`;
 *  - the reminder of the agent's name before a prompt, which reads the
 *    shipped templates. The bundle lies one folder below the package root
 *    and its source file two, so a path counted from the source's place
 *    misses the templates in the installed package.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildReminder } from "../../src/openclaw/identity-reminder.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BUNDLE = join(ROOT, "openclaw", "index.js");
const TEMPLATES = join(ROOT, "templates");
const NODE = Bun.which("node");

// The SDK is an external of the bundle. Its entry helper is the identity
// on the plugin definition, which is all the bundle needs from it here.
const SDK_STUB = "export function definePluginEntry(entry) { return entry; }\n";

const STATUS_DRIVER = `
import plugin from "./openclaw/index.js";
const tools = new Map();
plugin.register({
  pluginConfig: { vault: process.env.DRIVER_VAULT },
  on() {},
  registerTool(tool) { tools.set(tool.name, tool); },
});
const out = await tools.get("second_brain_status").execute();
process.stdout.write(out.content[0].text);
`;

const REMINDER_DRIVER = `
import plugin from "./openclaw/index.js";
const handlers = new Map();
plugin.register({
  pluginConfig: { vault: process.env.DRIVER_VAULT, agentName: "alice" },
  on(name, handler) { handlers.set(name, handler); },
  registerTool() {},
});
const out = await handlers.get("before_prompt_build")({}, {});
process.stdout.write(JSON.stringify(out));
`;

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-openclaw-node-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** The bundle and the templates where the package ships them, beside a stub of the host's SDK. */
function layOutPackage(driver: string, folder = "app"): string {
  const app = join(root, folder);
  const sdk = join(app, "node_modules", "openclaw");
  mkdirSync(join(sdk, "plugin-sdk"), { recursive: true });
  mkdirSync(join(app, "openclaw"));
  cpSync(BUNDLE, join(app, "openclaw", "index.js"));
  cpSync(TEMPLATES, join(app, "templates"), { recursive: true });
  writeFileSync(join(app, "package.json"), JSON.stringify({ type: "module" }));
  writeFileSync(
    join(sdk, "package.json"),
    JSON.stringify({
      name: "openclaw",
      type: "module",
      exports: { "./plugin-sdk/plugin-entry": "./plugin-sdk/plugin-entry.js" },
    }),
  );
  writeFileSync(join(sdk, "plugin-sdk", "plugin-entry.js"), SDK_STUB);
  writeFileSync(join(app, "driver.mjs"), driver);
  return app;
}

/** Runs the driver in Node with a scratch home, configuration and vault. */
function runInNode(app: string, configPath: string) {
  const vault = join(root, "vault");
  mkdirSync(vault);
  const env: Record<string, string> = {
    PATH: process.env["PATH"] ?? "",
    HOME: root,
    USERPROFILE: root,
    OPEN_SECOND_BRAIN_CONFIG: configPath,
    DRIVER_VAULT: vault,
  };
  if (process.env["SYSTEMROOT"]) env["SYSTEMROOT"] = process.env["SYSTEMROOT"];
  return Bun.spawnSync({
    cmd: [NODE as string, "driver.mjs"],
    cwd: app,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
}

describe("openclaw bundle under node", () => {
  test("a node binary is available (CI runners ship one)", () => {
    // A missing node would turn the tests below into a silent skip, which
    // reads as a pass on exactly the runtime they exist to cover.
    if (process.env["CI"]) expect(NODE).not.toBeNull();
  });

  test.skipIf(NODE === null)(
    "status generates the store reference while the config lock is held",
    () => {
      const app = layOutPackage(STATUS_DRIVER);
      const configDir = join(root, "config");
      mkdirSync(configDir);
      const configPath = join(configDir, "config.yaml");
      // A fresh lock directory is a live holder to proper-lockfile, so every
      // attempt reports ELOCKED and the bundle takes the wait between them.
      mkdirSync(`${configDir}.lock`);

      const proc = runInNode(app, configPath);
      const stderr = proc.stderr.toString();
      expect(stderr).not.toContain("Bun is not defined");
      expect(proc.exitCode).toBe(0);
      const status = JSON.parse(proc.stdout.toString()) as { vault_path: string };
      expect(status.vault_path).toMatch(/^vault:\/\/[0-9a-f]{32}$/);
      // The secret it was keyed by was persisted after the lock wait gave up.
      expect(readFileSync(configPath, "utf8")).toMatch(/installation_secret: ["]?[0-9a-f]{32}["]?/);
    },
    30_000,
  );

  test.skipIf(NODE === null).each(["app", "src"])(
    "the reminder of the agent's name finds the templates of a package in a folder %s",
    (folder) => {
      const app = layOutPackage(REMINDER_DRIVER, folder);
      // Beside the package lies a folder of the same name that is not the product's.
      mkdirSync(join(root, "templates"));
      writeFileSync(join(root, "templates", "identity-reminder.txt"), "foreign {agent}");

      const proc = runInNode(app, join(root, "config.yaml"));
      expect(proc.stderr.toString()).not.toContain("Failed to load identity reminder template");
      expect(proc.exitCode).toBe(0);
      const answer = JSON.parse(proc.stdout.toString()) as { prependContext: string };
      expect(answer.prependContext).toContain("@openclaw-alice");
      expect(answer.prependContext).toBe(buildReminder("openclaw-alice", "openclaw"));
    },
    30_000,
  );
});
