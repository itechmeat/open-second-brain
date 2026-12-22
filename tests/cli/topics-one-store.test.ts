/**
 * `o2b topic --config` reads and writes the store its configuration names,
 * while the environment names another configuration with another store:
 * that one is unchanged, byte for byte, after every verb.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { initStore } from "../../src/core/store/store-init.ts";
import { fileContents } from "../core/topics/fixtures/store-files.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
const mkTemp = tempDirs();

const savedRoot = process.env["OPEN_SECOND_BRAIN_STORE_ROOT"];
afterEach(() => {
  if (savedRoot === undefined) delete process.env["OPEN_SECOND_BRAIN_STORE_ROOT"];
  else process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = savedRoot;
});

/** One configuration with a store of its own, under `parent`. */
function machine(parent: string, name: string): { config: string; root: string } {
  const root = join(parent, name, "store");
  mkdirSync(join(parent, name), { recursive: true });
  const config = join(parent, name, "config.yaml");
  writeFileSync(config, `store_root: ${root}\ndevice_id: dev-${name}\nagent_name: agent-${name}\n`);
  initStore({ root });
  return { config, root };
}

test("each verb of `o2b topic` acts on the store of the configuration it names alone", async () => {
  // The store of the environment is named by its configuration here, not by
  // the variable that overrides every configuration.
  delete process.env["OPEN_SECOND_BRAIN_STORE_ROOT"];
  const parent = mkTemp("o2b-topics-one-store-");
  const named = machine(parent, "named");
  const other = machine(parent, "other");
  const run = async (args: ReadonlyArray<string>, config: string) => {
    const result = await runCli(["topic", ...args, "--config", config, "--json"], {
      env: {
        OPEN_SECOND_BRAIN_CONFIG: other.config,
        OPEN_SECOND_BRAIN_STORE_ROOT: "",
        HOME: join(parent, "home"),
        XDG_STATE_HOME: join(parent, "state"),
        LOCALAPPDATA: join(parent, "state"),
        VAULT_DIR: "",
      },
      cwd: parent,
    });
    expect({ args, code: result.returncode, err: result.stderr }).toEqual({
      args,
      code: 0,
      err: "",
    });
    return JSON.parse(result.stdout) as Record<string, unknown>;
  };
  const theirs = String(
    (await run(["create", "Topic of the other store", "--scope", "project:o2b"], other.config))[
      "topic"
    ],
  );
  const before = fileContents(other.root);
  const mine = String(
    (await run(["create", "Named topic", "--scope", "project:o2b"], named.config))["topic"],
  );
  await run(["goal", mine, "Reach the named goal"], named.config);
  await run(["status", mine, "waiting"], named.config);
  const list = await run(["list"], named.config);
  expect((list["topics"] as Array<{ id: string }>).map((t) => t.id)).toEqual([mine]);
  const shown = (await run(["show", mine], named.config))["topic"] as Record<string, unknown>;
  expect(shown).toMatchObject({ goal: "Reach the named goal", status: "waiting" });
  await run(["review"], named.config);
  expect(fileContents(other.root)).toEqual(before);
  const files = fileContents(named.root);
  expect(Object.keys(files).filter((path) => files[path]!.includes(theirs))).toEqual([]);
});
