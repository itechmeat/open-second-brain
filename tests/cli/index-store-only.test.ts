/**
 * `o2b index` on a vault without a `Brain/` folder. The index is a file of
 * that folder, and an unswitched machine reads any `Brain/` as file memory
 * (`src/core/store/store-only.ts`): a folder made for the index alone set
 * the records already in the store aside, on this machine and on every
 * other unswitched machine the vault syncs to. So the command writes
 * nothing there and says so, and a vault with the folder keeps its index.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { BRAIN_INDEX_REL, BRAIN_ROOT_REL } from "../../src/core/brain/paths.ts";
import { storeOnlyMode } from "../../src/core/store/store-only.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import {
  makeStoreEnv,
  type StoreEnv,
  type StoreEnvOptions,
} from "../core/store/fixtures/store-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { treeSnapshot } from "../helpers/vault-digest.ts";

// The recovery case runs a whole store migration; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv;

function start(options: StoreEnvOptions = {}): void {
  env = makeStoreEnv("o2b-index-store-", { legacyTree: false, ...options });
  mkdirSync(join(env.vault, "notes"), { recursive: true });
  writeFileSync(join(env.vault, "notes", "alpha.md"), "---\ntitle: Alpha\n---\n\nBody.\n");
}

/** Run a verb on the test's vault, as a new command would. */
const o2b = (...args: string[]) => runCli([...args, "--vault", env.vault]);

const recordRule = (topic: string) =>
  o2b(
    ...["brain", "feedback", "--topic", topic, "--signal", "positive"],
    ...["--principle", `Prefer ${topic}`, "--force-confirmed"],
  );

const mode = () => storeOnlyMode({ vault: env.vault, configPath: env.configPath }).reason;

beforeEach(() => start());
afterEach(() => env.cleanup());

describe("o2b index on a vault without Brain/", () => {
  test("an unswitched machine keeps reading and writing the store", async () => {
    expect((await recordRule("tea")).stdout).toContain("preference: store:pref-tea");
    const before = treeSnapshot(env.vault);

    const index = await o2b("index");

    expect(index.returncode).toBe(0);
    expect(index.stdout).toContain(`no index written: ${env.vault} has no Brain/ folder`);
    expect(treeSnapshot(env.vault)).toEqual(before);
    expect(mode()).toBe("no-legacy-tree");
    expect((await o2b("brain", "query", "--topic", "tea")).stdout).toContain("pref-tea");
    expect((await recordRule("coffee")).stdout).toContain("preference: store:pref-coffee");
  });

  test("a switched machine makes no folder that would turn another machine of the vault", async () => {
    switchDevice(env.storeRoot);
    expect(mode()).toBe("device-switched");

    const index = await o2b("index");

    expect(index.returncode).toBe(0);
    expect(existsSync(join(env.vault, BRAIN_ROOT_REL))).toBe(false);
    process.env["O2B_DEVICE_ID"] = "dev-b";
    expect(mode()).toBe("no-legacy-tree");
  });

  test("a vault that has no store yet stays ready for one", async () => {
    env.cleanup();
    start({ partitions: [] });

    const index = await o2b("index");

    expect(index.returncode).toBe(0);
    expect(existsSync(join(env.vault, BRAIN_ROOT_REL))).toBe(false);
    expect(mode()).toBe("no-legacy-tree");
  });
});

test("a switched machine whose vault still has Brain/ gets its index as before", async () => {
  switchDevice(env.storeRoot);
  mkdirSync(join(env.vault, BRAIN_ROOT_REL));

  const index = await o2b("index");

  expect(index.returncode).toBe(0);
  expect(index.stdout).toContain("index regenerated: ");
  expect(readFileSync(join(env.vault, BRAIN_INDEX_REL), "utf8")).toContain(
    "[[Alpha]]  `notes/alpha.md`",
  );
});

test("a machine an earlier index turned is told how to come back, and the migration brings it back", async () => {
  await recordRule("tea");
  mkdirSync(join(env.vault, BRAIN_ROOT_REL));
  const list = "---\ntitle: Index\ntype: index\n---\n\n# Vault Index\n";
  writeFileSync(join(env.vault, BRAIN_INDEX_REL), list);
  expect(mode()).toBe("legacy");

  for (const automatic of ["true", "false"]) {
    // oxlint-disable-next-line no-await-in-loop -- one setting at a time
    const { stdout } = await runCli(["brain", "doctor", "--vault", env.vault], {
      env: {
        OPEN_SECOND_BRAIN_CONFIG: env.configPath,
        OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION: automatic,
      },
    });
    expect(stdout).toContain("migration-available");
    expect(stdout).toContain(`the brain store at ${env.storeRoot} holds records this machine`);
    expect(stdout.match(/^next: .*/gmu)?.[0]).toBe("next: o2b brain migrate-store");
    // A start leaves a tree without its settings file alone.
    expect(stdout).not.toContain("migrates it on its own: the next start");
  }
  expect((await o2b("brain", "migrate-store")).returncode).toBe(0);

  expect(mode()).toBe("device-switched");
  expect((await o2b("brain", "query", "--topic", "tea")).stdout).toContain("pref-tea");
  expect(readFileSync(join(env.vault, BRAIN_INDEX_REL), "utf8")).toBe(list);
});
