/**
 * The OpenClaw plugin's `second_brain_status` scrubs a value resolved
 * through the environment leg of a `$secret:` reference, exactly as the
 * primary runtime's status tool does: the plugin hands the device config
 * it discovered to the literal scan, so a credential echoed under a quiet
 * config key leaves the payload redacted even with no custody store.
 *
 * Every credential-shaped string below is assembled at runtime via the
 * fake-credentials helper.
 */

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { REDACTION_PLACEHOLDER } from "../../src/core/redactor.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";

/** The plugin SDK is an external at build time and absent at test time. */
mock.module("openclaw/plugin-sdk/plugin-entry", () => ({
  definePluginEntry: (entry: unknown) => entry,
}));

interface RegisteredTool {
  readonly name: string;
  execute(id: string, params: Record<string, unknown>): Promise<unknown>;
}

const CONFIG_ENV = "OPEN_SECOND_BRAIN_CONFIG";
const ENV_LEG_NAME = "OPENCLAW_STATUS_ENV_LEG";
// A quiet shape on purpose: no vendor prefix, no long digit run, so the
// structural passes alone leave the value untouched.
const ENV_LEG = fakeCredential("delta-zeta-", "lambda-sigma-phi-omega");

let tmp: string;
let vault: string;
let configPath: string;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-openclaw-env-leg-"));
  vault = join(tmp, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  configPath = join(tmp, "config.yaml");
  for (const key of [CONFIG_ENV, ENV_LEG_NAME]) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  process.env[CONFIG_ENV] = configPath;
});

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(tmp, { recursive: true, force: true });
});

async function statusText(): Promise<string> {
  const tools: RegisteredTool[] = [];
  const entry = (await import("../../src/openclaw/index.ts")).default as {
    register(api: unknown): void;
  };
  entry.register({
    pluginConfig: { vault },
    on: () => undefined,
    registerTool: (tool: RegisteredTool) => tools.push(tool),
  });
  const tool = tools.find((t) => t.name === "second_brain_status");
  if (tool === undefined) throw new Error("second_brain_status was not registered");
  const out = (await tool.execute("1", {})) as {
    content: ReadonlyArray<{ readonly text: string }>;
  };
  const text = out.content[0]?.text;
  if (text === undefined) throw new Error("second_brain_status returned no text content");
  return text;
}

describe("the OpenClaw status tool and the env legs of the config's references", () => {
  test("an env-resolved value under a quiet config key leaves the payload scrubbed", async () => {
    writeFileSync(
      configPath,
      `vault: ${JSON.stringify(vault)}\nquiet_ref: "$secret:${ENV_LEG_NAME}"\n` +
        `quiet_note: ${JSON.stringify(ENV_LEG)}\n`,
      "utf8",
    );
    process.env[ENV_LEG_NAME] = ENV_LEG;
    const text = await statusText();
    expect(text).toContain("quiet_note");
    expect(text).not.toContain(ENV_LEG);
    expect(text).toContain(REDACTION_PLACEHOLDER);
  });
});
