/**
 * The commands of the human view, and of the topics it shows, under
 * `--config`: every page, record and mark lands in the brain the file names,
 * whichever brain the process environment names (change `given-config-path`).
 * Over a damaged clock a render is refused as every write is, before a byte
 * of the brain changes.
 */
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { clockFilePath } from "../../src/core/store/clock-store.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli, type RunResult } from "../helpers/run-cli.ts";
import {
  anyFileHolding,
  brainEntries,
  makeTwoBrains,
  type Brain,
  type TwoBrains,
} from "../helpers/two-brains.ts";
import { seedPreference } from "../core/view/fixtures/seed.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let b: TwoBrains;

beforeEach(() => {
  b = makeTwoBrains();
  for (const brain of [b.given, b.other]) {
    appendFileSync(brain.configPath, `view_target: ${viewDir(brain)}\n`);
    const store = openStore({ root: brain.store, device: "dev-a" });
    seedPreference(store, Date.now(), "pref-seen", {
      principle: `${brain.text}, shown on the page.`,
      status: "confirmed",
    });
  }
});
afterEach(() => b.cleanup());

const viewDir = (brain: Brain): string => join(dirname(brain.configPath), "pages");
const page = (brain: Brain): string => join(viewDir(brain), "about-me.md");

/** Run a view command on the given brain; the brain of the environment keeps every byte. */
const onGiven = (...args: string[]): Promise<RunResult> => given("view", ...args);

async function given(...args: string[]): Promise<RunResult> {
  const before = brainEntries(b.other);
  const run = await runCli([...args, "--config", b.given.configPath], {
    env: { OPEN_SECOND_BRAIN_CONFIG: b.other.configPath },
  });
  expect(brainEntries(b.other)).toEqual(before);
  expect(run.stdout).not.toContain(b.other.text);
  expect(anyFileHolding(b.given, b.other.text)).toEqual([]);
  return run;
}

/** Take the role on the given brain and render its pages. */
async function rendered(): Promise<void> {
  for (const args of [["writer", "--here"], ["render"], ["render"]]) {
    const run = await onGiven(...args);
    expect({ args, code: run.returncode, stderr: run.stderr }).toMatchObject({ args, code: 0 });
  }
}

test("the role, the pages and an edit of them stay in the given brain", async () => {
  await rendered();
  const text = readFileSync(page(b.given), "utf8");
  expect(text).toContain(b.given.text);
  writeFileSync(page(b.given), text.replace("shown on the page", "reworded on the page"));
  expect(await onGiven("render")).toMatchObject({ returncode: 0 });
  expect(readFileSync(page(b.given), "utf8")).toContain("reworded on the page");
  const kept = await onGiven("recover", "about-me.md", "--json");
  expect(JSON.parse(kept.stdout).versions).toHaveLength(1);
});

test("over a damaged clock a render and a claim of the role change nothing and name the way out", async () => {
  await rendered();
  const store = openStore({ root: b.given.store, device: "dev-a" });
  writeFileSync(clockFilePath(store.deviceStateDir, store.device), "half a clo");
  const before = brainEntries(b.given);
  for (const args of [["render"], ["writer", "--here", "--force"]]) {
    const run = await onGiven(...args, "--json");
    if (args[0] === "writer" && run.returncode === 0) {
      // The holder of the role has nothing to write.
      expect(JSON.parse(run.stdout)).toMatchObject({ status: "already-writer" });
    } else {
      expect({ args, code: run.returncode }).toEqual({ args, code: 1 });
      expect(JSON.parse(run.stdout)).toMatchObject({
        ok: false,
        code: "store_clock_damaged",
        next_command: `o2b store clock restore --config ${b.given.configPath}`,
      });
      expect(run.stderr).toContain("the saved clock of this device is damaged");
    }
    expect(brainEntries(b.given)).toEqual(before);
  }
});

test("a topic is created, listed and shown in the given brain", async () => {
  await rendered();
  expect(await given("topic", "create", "Given topic")).toMatchObject({ returncode: 0 });
  const listed = await given("topic", "list", "--json");
  expect(listed.stdout).toContain("Given topic");
  const id = /\b[0-7][0-9A-HJKMNP-TV-Z]{25}\b/u.exec(listed.stdout)![0];
  expect(await given("topic", "show", id)).toMatchObject({
    returncode: 0,
    stdout: expect.stringContaining("Given topic"),
  });
});
