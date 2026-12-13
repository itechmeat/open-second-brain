/**
 * The `vault_path` field of the OpenClaw plugin's own tools.
 *
 * The plugin emits the field from the same producer the MCP tools call,
 * `vaultPathField` in `src/core/runtime/vault-path-field.ts`, which lies
 * below both entry units. These cases pin the three outcomes on the
 * plugin's tools: withheld (the opaque store reference) and disclosed
 * (the raw path behind `expose_host_paths`) on `second_brain_status`, and
 * unresolved (the named reason when the device config cannot be read) on
 * `second_brain_query`; the status tool refuses an unreadable config
 * before it renders the field.
 */

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CONFIG_UNREADABLE_REASON } from "../../src/core/runtime/vault-path-field.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";

/** The plugin SDK is an external at build time and absent at test time. */
mock.module("openclaw/plugin-sdk/plugin-entry", () => ({
  definePluginEntry: (entry: unknown) => entry,
}));

interface RegisteredTool {
  readonly name: string;
  execute(id: string, params: Record<string, unknown>): Promise<unknown>;
}

const STATUS_TOOL = "second_brain_status";
const QUERY_TOOL = "second_brain_query";
const CONFIG_ENV = "OPEN_SECOND_BRAIN_CONFIG";
const EXPOSE_ENV = "OPEN_SECOND_BRAIN_EXPOSE_HOST_PATHS";
const STORE_REFERENCE = /^vault:\/\/[0-9a-f]{32}$/;

let tmp: string;
let vault: string;
let configPath: string;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-openclaw-vault-path-"));
  vault = join(tmp, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  configPath = join(tmp, "config.yaml");
  writeFileSync(configPath, `vault: "${vault}"\n`, "utf8");
  for (const key of [CONFIG_ENV, EXPOSE_ENV]) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  process.env[CONFIG_ENV] = configPath;
});

afterEach(() => {
  chmodSync(configPath, 0o600);
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(tmp, { recursive: true, force: true });
});

async function toolVaultPath(name: string): Promise<unknown> {
  const tools: RegisteredTool[] = [];
  const entry = (await import("../../src/openclaw/index.ts")).default as {
    register(api: unknown): void;
  };
  entry.register({
    pluginConfig: { vault },
    on: () => undefined,
    registerTool: (tool: RegisteredTool) => tools.push(tool),
  });
  const tool = tools.find((t) => t.name === name);
  if (tool === undefined) throw new Error(`${name} was not registered`);
  const out = (await tool.execute("1", {})) as {
    content: ReadonlyArray<{ readonly text: string }>;
  };
  const text = out.content[0]?.text;
  if (text === undefined) throw new Error(`${name} returned no text content`);
  return (JSON.parse(text) as { vault_path: unknown }).vault_path;
}

describe("the vault_path field of the OpenClaw plugin", () => {
  test("withholds the host path behind the opaque store reference by default", async () => {
    const field = await toolVaultPath(STATUS_TOOL);
    expect(field).toMatch(STORE_REFERENCE);
    expect(JSON.stringify(field)).not.toContain(vault);
  });

  test("discloses the host path when the operator turns expose_host_paths on", async () => {
    process.env[EXPOSE_ENV] = "true";
    expect(await toolVaultPath(STATUS_TOOL)).toBe(vault);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "reports the named reason, not the config path, when the config cannot be read",
    async () => {
      chmodSync(configPath, 0o000);
      const field = await toolVaultPath(QUERY_TOOL);
      expect(field).toEqual({ error: CONFIG_UNREADABLE_REASON });
      expect(JSON.stringify(field)).not.toContain(configPath);
    },
  );
});
