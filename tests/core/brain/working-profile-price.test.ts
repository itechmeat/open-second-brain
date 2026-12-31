/**
 * What the tool profile `working` costs is said wherever a user can choose
 * it: Open Second Brain 2.7.1 and earlier do not know the name and refuse
 * it. The answers of the commands that write a registration are held in
 * `tests/cli/install-verb.test.ts`, `setup.test.ts` and `mcp-http.test.ts`,
 * the answer of the settings writer in `policy-settings-write.test.ts`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, writeFileSync } from "node:fs";

import { DEFAULT_BRAIN_CONFIG_YAML } from "../../../src/core/brain/config-template.ts";
import { brainConfigPath } from "../../../src/core/brain/paths.ts";
import { INSTALL_TOOL_PROFILE_NAMES } from "../../../src/core/paths/index.ts";
import { toolProfilePrice } from "../../../src/core/text/index.ts";
import { pass } from "../../helpers/doctor-runs.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { switchDevice } from "./store-only/fixtures.ts";

const PRICE = toolProfilePrice("working")!;

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

/** What the doctor of this machine says about the profile. */
function findings(brain: StoreEnv) {
  const { errors, warnings } = pass(brain);
  return [...errors, ...warnings].filter(({ message }) => message.includes("tool_profile"));
}

const settingsFile = (profile: string): string =>
  `schema_version: 1\ninstall:\n  tool_profile: ${profile}\n`;

describe("the price of the profile `working`", () => {
  test("one sentence names the version, the way back and the shared file; no other profile has it", () => {
    expect(PRICE).toContain("2.7.1");
    expect(PRICE).toContain("`full`");
    expect(PRICE).toContain("shared vault");
    expect(PRICE.match(/[.](\s|$)/g)).toHaveLength(1);
    const priced = INSTALL_TOOL_PROFILE_NAMES.filter((name) => toolProfilePrice(name) !== null);
    expect(priced).toEqual(["working"]);
    expect([undefined, null, 3, "toString"].map(toolProfilePrice)).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  test("the settings file of a new vault says it beside the setting", () => {
    const text = DEFAULT_BRAIN_CONFIG_YAML.replace(/\n[\s#]*/g, " ");
    expect(text).toContain(PRICE);
  });

  test("the doctor warns of it in the settings file a neighbour may read", () => {
    env = makeStoreEnv("o2b-profile-price-");
    writeFileSync(brainConfigPath(env.vault), settingsFile("working"));
    const [finding, ...more] = findings(env);
    expect(more).toEqual([]);
    expect(finding).toMatchObject({
      severity: "warning",
      code: "config-warning",
      path: brainConfigPath(env.vault),
    });
    expect(finding!.message).toContain(PRICE);
  });

  test("the doctor is silent about another profile, and about a value that stays on this machine", () => {
    env = makeStoreEnv("o2b-profile-price-");
    writeFileSync(brainConfigPath(env.vault), settingsFile("catalog"));
    expect(findings(env)).toEqual([]);
    switchDevice(env.storeRoot);
    appendFileSync(env.configPath, 'brain_install_tool_profile: "working"\n');
    expect(findings(env)).toEqual([]);
  });
});
