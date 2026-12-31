/**
 * The last-good copy of a start text serves only the receiver it was made
 * for (change lighter-faster-context, design D13): a failed assembly in
 * another project, for another receiver or another reach replays nothing of
 * it, and neither does the copy release 2.7.1 kept, which held the rules of
 * every project.
 */
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";

import {
  injectCopyKey,
  readInjectCache,
  writeInjectCache,
} from "../../src/core/delivery/inject-failopen.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { withPrivateWithheld } from "../../src/core/store/caller-reach.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { activePath, ruledBrain, type RuledBrain } from "../helpers/ruled-brain.ts";
import { waitForSelfHealChildren } from "../helpers/self-heal-children.ts";

const { rulesIn } = await openRules().groups("choice");

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let brain: RuledBrain;
beforeEach(() => {
  brain = ruledBrain();
});
afterEach(async () => {
  await waitForSelfHealChildren(brain.vault);
  rmSync(brain.parent, { recursive: true, force: true });
});

const start = (cwd: string, env?: Record<string, string>) =>
  brain.runHook("active-inject", { hook_event_name: "SessionStart", source: "startup", cwd }, env);

/** A digest that cannot be read: a folder in its place. */
function breakAssembly(): void {
  rmSync(activePath(brain));
  mkdirSync(activePath(brain));
}

test("only the session it was made for gets the copy again", async () => {
  const made = await start(brain.project("alpha"));
  expect(rulesIn(made)).toContain("pref-of-alpha");
  breakAssembly();
  expect(await start(brain.project("alpha"))).toBe(made);
  expect(rulesIn(await start(brain.project("beta")))).toEqual([]);
  expect(rulesIn(await start(brain.parent))).toEqual([]);
  const child = { OPEN_SECOND_BRAIN_SESSION_ROLE: "child" };
  expect(rulesIn(await start(brain.project("alpha"), child))).toEqual([]);
});

test("a copy of release 2.7.1 is given to nobody", async () => {
  const context = "- `pref-of-beta` — Of every project.";
  const cuts: unknown[] = [];
  writeInjectCache(brain.vault, "active", JSON.stringify({ version: 1, context, cuts }));
  expect(readInjectCache(brain.vault, "active")).toContain("pref-of-beta");
  breakAssembly();
  expect(await start(brain.project("alpha"))).not.toContain("pref-of-beta");
});

test("project, receiver, reach and the version of the choice each make another key", () => {
  const copy = { project: "alpha", receiver: "main", choiceVersion: 1 } as const;
  const keys = [
    injectCopyKey("active", copy),
    injectCopyKey("active", { ...copy, project: "beta" }),
    injectCopyKey("active", { ...copy, project: null }),
    injectCopyKey("active", { ...copy, project: undefined }),
    injectCopyKey("active", { ...copy, project: "unknown" }),
    injectCopyKey("active", { ...copy, receiver: "child" }),
    injectCopyKey("active", { ...copy, choiceVersion: 2 }),
    withPrivateWithheld(true, () => injectCopyKey("active", copy)),
  ];
  expect(new Set(keys).size).toBe(keys.length);
  expect(injectCopyKey("active", { ...copy })).toBe(keys[0]!);
  // The name of a file: it tells no project.
  for (const key of keys) expect(key).toMatch(/^active-[0-9a-f]{32}$/);
});
