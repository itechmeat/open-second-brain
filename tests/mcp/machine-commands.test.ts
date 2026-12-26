/**
 * `brain_hygiene` runs the resolver this machine names and no other, and says
 * in its answer that one the brain names was not run; `brain_settings` gives
 * an agent no way to set one.
 */
import { afterEach, expect, test } from "bun:test";
import { appendFileSync, readFileSync } from "node:fs";

import { brainConfigPath } from "../../src/core/brain/paths.ts";
import { HYGIENE_TOOLS } from "../../src/mcp/brain/hygiene-tools.ts";
import { SETTINGS_TOOLS } from "../../src/mcp/brain/settings-tools.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import {
  contest,
  markingCommand,
  resolverBlock,
  resolverLine,
} from "../helpers/resolver-command.ts";

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

const context = (reach: "local" | "remote" = "local") =>
  ({ vault: env!.vault, configPath: env!.configPath, reach }) as never;

const hygiene = async (args: Record<string, unknown>, reach?: "local" | "remote") =>
  (await HYGIENE_TOOLS.find((tool) => tool.name === "brain_hygiene")!.handler(context(reach), {
    detectors: ["conflicts"],
    ...args,
  })) as Record<string, unknown> & { findings: Array<{ id: string }> };

test("a resolver the brain names is not run, and scan and apply say so", async () => {
  env = makeStoreEnv("o2b-command-tool-", { dualWrite: false });
  const command = markingCommand(env.parent, "of-the-brain");
  appendFileSync(brainConfigPath(env.vault), resolverBlock(command.line));
  expect((await hygiene({ mode: "scan" }))["resolver_notice"]).toBeUndefined();

  contest(env.vault);
  for (const reach of ["local", "remote"] as const) {
    const scanned = await hygiene({ mode: "scan" }, reach);
    const notice = scanned["resolver_notice"] as string;
    expect(notice).toContain("hygiene.resolver_cmd");
    expect(notice).toContain("o2b brain settings set");
    expect(notice).not.toContain("of-the-brain");
    expect(notice).not.toContain(env.parent);
  }
  const { findings } = await hygiene({ mode: "scan" });
  const applied = await hygiene({ mode: "apply", ids: [findings[0]!.id], dry_run: true });
  expect(applied["resolver_notice"]).toContain("hygiene.resolver_cmd");
  // An apply that names no conflict would not have asked the resolver.
  const other = await hygiene({ mode: "apply", ids: ["another"], dry_run: true });
  expect(other["resolver_notice"]).toBeUndefined();
  expect(command.ran()).toBe(false);
});

test("the resolver of the configuration this server was started with runs", async () => {
  env = makeStoreEnv("o2b-command-tool-own-", { dualWrite: false });
  const own = markingCommand(env.parent, "of-this-machine");
  appendFileSync(env.configPath, resolverLine(own.line));
  contest(env.vault);
  const scanned = await hygiene({ mode: "scan" });
  expect(own.ran()).toBe(true);
  expect(scanned["resolver_notice"]).toBeUndefined();
});

test("brain_settings refuses to get, set or unset the command and changes nothing", async () => {
  env = makeStoreEnv("o2b-command-tool-settings-", { dualWrite: false });
  const files = [env.configPath, brainConfigPath(env.vault)];
  const before = files.map((path) => readFileSync(path, "utf8"));
  const tool = SETTINGS_TOOLS.find(({ name }) => name === "brain_settings")!;
  for (const args of [
    { action: "set", name: "hygiene.resolver_cmd", value: "./resolve.sh" },
    { action: "unset", name: "hygiene.resolver_cmd" },
    { action: "get", name: "hygiene.resolver_cmd" },
  ]) {
    const refused = await (async () => tool.handler(context(), args))().then(
      () => null,
      (error: unknown) => error,
    );
    expect(refused).toMatchObject({
      data: { code: "machine_command", config_key: "brain_hygiene_resolver_cmd" },
    });
  }
  expect(files.map((path) => readFileSync(path, "utf8"))).toEqual(before);
});
