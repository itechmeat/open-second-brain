/**
 * Brains do not affect each other. Passes, edits and recoveries of two
 * brains alternate in one process, and each ends with what a process that
 * saw that brain alone leaves. The environment names a third brain all the
 * while: the configuration of the pass decides, and nothing of the third is
 * read or written.
 */
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { cpSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { resetFreezeMarkerCache } from "../../src/core/store/freeze-gate.ts";
import { resetVaultIdentityPins } from "../../src/core/brain/vault-identity.ts";
import { sha256Hex } from "../../src/core/integrity/index.ts";
import { forgetMachineStateCache } from "../../src/core/state/machine-state.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import {
  BRAIN_ENV,
  brainAt,
  configure,
  files,
  held,
  runInTurn,
  seedBrain,
  type Brain,
} from "./view-two-brains.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// Each case starts one process for each brain; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
const HOME_ENV = ["HOME", "XDG_STATE_HOME", "LOCALAPPDATA"] as const;
const saved = new Map<string, string | undefined>();

function forget(): void {
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
}

beforeEach(() => {
  for (const key of [...BRAIN_ENV, ...HOME_ENV]) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
});
afterEach(() => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  saved.clear();
  forget();
});

/** Points the home and the device-local state of this process at `parent`. */
function useHome(parent: string): Record<string, string> {
  const env = {
    HOME: join(parent, "home"),
    XDG_STATE_HOME: join(parent, "state"),
    LOCALAPPDATA: join(parent, "state"),
  };
  mkdirSync(env.HOME, { recursive: true });
  Object.assign(process.env, env);
  forget();
  return env;
}

/** Copies the seeded stores to a fresh parent and configures each brain there. */
function placed(seeded: string, names: ReadonlyArray<string>): { parent: string; brains: Brain[] } {
  const parent = mkTemp("o2b-view-brains-");
  cpSync(seeded, parent, { recursive: true });
  const brains = names.map((name) => brainAt(parent, name));
  for (const brain of brains) configure(brain);
  return { parent, brains };
}

const digest = (dir: string): string[] =>
  files(dir).map((rel) => `${rel} ${sha256Hex(readFileSync(join(dir, rel)))}`);

test.each([
  ["both partitions", ["shared", "private"]],
  ["the shared partition alone", ["shared"]],
] as const)(
  "two brains with %s in turn end as each alone, and a third the environment names stays untouched",
  (_name, partitions) => {
    const seeded = mkTemp("o2b-view-brains-seed-");
    useHome(seeded);
    for (const name of ["birch", "maple", "aspen"]) seedBrain(brainAt(seeded, name), partitions);

    const together = placed(seeded, ["birch", "maple", "aspen"]);
    useHome(together.parent);
    const [first, second, third] = together.brains as [Brain, Brain, Brain];
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = third.config;
    const untouched = digest(third.dir);
    const answers = runInTurn([first, second]);
    expect(answers.get("birch")!.at(-1)).toBe("rendered");
    expect(digest(third.dir)).toEqual(untouched);

    for (const brain of [first, second]) {
      const other = brain === first ? second : first;
      const now = held(brain);
      const text = JSON.stringify([now, answers.get(brain.name)]);
      expect(text).toContain(`Only in ${brain.name}, shorter`);
      expect(text).toContain(`agent-${brain.name}`);
      expect(text).toContain(brain.device);
      for (const stranger of [other.name, third.name]) expect(text).not.toContain(stranger);

      const alone = placed(seeded, [brain.name]);
      const env: Record<string, string | undefined> = { ...process.env, ...useHome(alone.parent) };
      delete env["OPEN_SECOND_BRAIN_CONFIG"];
      const child = Bun.spawnSync(
        [process.execPath, join(import.meta.dir, "view-two-brains.ts"), alone.parent, brain.name],
        { env, stdout: "pipe", stderr: "pipe" },
      );
      expect(child.stderr.toString()).toBe("");
      expect(child.exitCode).toBe(0);
      expect(JSON.parse(child.stdout.toString())).toEqual({
        answers: answers.get(brain.name),
        held: JSON.parse(JSON.stringify(now)),
      });
      useHome(together.parent);
    }
  },
);
