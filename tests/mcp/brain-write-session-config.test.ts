/**
 * `brain_write_session` commits under the machine configuration the
 * server was given, on submit and on approve alike: a server started
 * with a configuration other than the default enforces the write binding
 * that configuration's store declares, even where the default
 * configuration declares none.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { defaultConfigPath } from "../../src/core/config.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { buildToolTable, findTool } from "../../src/mcp/tools.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { lanePageExists } from "../../src/core/store/lane-pages.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";

const TARGET = "Brain/notes/config-pin.md";
const GOOD = "---\nkind: note\n---\n\n# Config pin\n\nBody.\n";

/** The write binding check, through the policy door. */
const { checkWriteBinding } = await openPolicy({ vault: null, configPath: "unused" }).binding();

let env: StoreEnv | null = null;
/** The configuration the server is started with; not the default one. */
let configured: string;

beforeEach(async () => {
  env = makeStoreEnv("o2b-ws-config-");
  switchDevice(env.storeRoot);
  configured = join(env.parent, "configured.yaml");
  writeFileSync(configured, `vault: ${env.vault}\nstore_root: ${env.storeRoot}\n`);
  // The operator declares the binding in the store the configured file names.
  const operator = openPolicy({ vault: env.vault, configPath: configured, warn: () => {} });
  const { setBrainSetting } = await operator.settings();
  setBrainSetting(
    { authority: "human", agent: "operator", forgetDreamOwnerCheck: () => {} },
    "write_binding.path_prefixes",
    ["Brain/reports/"],
  );
  operator.close();
  // From here only the configured file names the store: the default
  // configuration resolves no store and so declares no write binding.
  delete process.env[STORE_ROOT_ENV];
});

afterEach(() => {
  env?.cleanup();
  env = null;
});

function ctx(): ServerContext {
  return {
    protectToOwner: restrictToOwner,
    vault: env!.vault,
    configPath: configured,
    repoRoot: null,
  };
}

function tool() {
  return findTool(buildToolTable("full"), "brain_write_session");
}

test("the two configurations disagree about the target", () => {
  expect(defaultConfigPath()).not.toBe(configured);
  expect(checkWriteBinding(env!.vault, TARGET, defaultConfigPath())).toBeNull();
  expect(checkWriteBinding(env!.vault, TARGET, configured)?.message).toContain(
    "outside the write binding",
  );
});

test("approve enforces the write binding of the server's configuration", async () => {
  const opened = (await tool().handler(ctx(), {
    op: "open",
    kind: "artifact",
    target: TARGET,
    require_review: true,
  })) as Record<string, unknown>;
  const id = opened["session_id"] as string;
  const parked = (await tool().handler(ctx(), {
    op: "submit",
    session_id: id,
    text: GOOD,
  })) as Record<string, unknown>;
  expect(parked["status"]).toBe("needs-review");

  await expect(tool().handler(ctx(), { op: "approve", session_id: id })).rejects.toThrow(
    /outside the write binding/,
  );
  expect(existsSync(join(env!.vault, TARGET))).toBe(false);
  expect(lanePageExists(env!.vault, join(env!.vault, TARGET))).toBe(false);
});

test("submit enforces the write binding of the server's configuration", async () => {
  const opened = (await tool().handler(ctx(), {
    op: "open",
    kind: "artifact",
    target: TARGET,
  })) as Record<string, unknown>;
  await expect(
    tool().handler(ctx(), { op: "submit", session_id: opened["session_id"], text: GOOD }),
  ).rejects.toThrow(/outside the write binding/);
  expect(existsSync(join(env!.vault, TARGET))).toBe(false);
  expect(lanePageExists(env!.vault, join(env!.vault, TARGET))).toBe(false);
});
