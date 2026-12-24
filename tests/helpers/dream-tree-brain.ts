/**
 * A brain that is not on the store, for the safety tests of the daily pass:
 * a vault with its `Brain/` tree and three signals of one topic, enough for
 * one new rule, and what a pass leaves behind in it.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readDeviceId } from "../../src/core/config.ts";
import { brainDirs } from "../../src/core/brain/paths.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { testRulePolicy } from "./rule-policy.ts";
import { treeEntries } from "./vault-digest.ts";

const { bootstrapBrain } = await openInstall().brain();

const { writeSignal } = await openRules().signals();

/** The day the signals were written, and the instants of the passes over them. */
export const SIGNAL_DAY = "2026-05-14";
export const PASS_AT = new Date(`${SIGNAL_DAY}T20:00:00Z`);
export const NEXT_PASS_AT = new Date(`${SIGNAL_DAY}T21:00:00Z`);

export interface TreeBrain {
  readonly vault: string;
  readonly configPath: string;
  cleanup(): void;
}

/** A fresh brain whose inbox holds three signals of `topic`. */
export function makeTreeBrain(topic: string): TreeBrain {
  const root = mkdtempSync(join(tmpdir(), "dream-tree-brain-"));
  const vault = join(root, "vault");
  const configPath = join(root, "config.yaml");
  mkdirSync(vault);
  writeFileSync(configPath, `vault: ${vault}\nagent_name: tester\n`);
  bootstrapBrain(vault, { configPath });
  for (const slug of ["a", "b", "c"]) {
    writeSignal(
      vault,
      {
        topic,
        signal: "negative",
        agent: "tester",
        principle: `Rule of ${topic}`,
        created_at: `${SIGNAL_DAY}T10:00:00Z`,
        date: SIGNAL_DAY,
        slug: `${topic}-${slug}`,
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    );
  }
  return {
    vault,
    configPath,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

function pagesIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .toSorted();
}

/** The names of the rules, retired rules and signals of a brain, by folder. */
export function memoryPages(vault: string): Record<string, ReadonlyArray<string>> {
  const dirs = brainDirs(vault);
  return {
    preferences: pagesIn(dirs.preferences),
    retired: pagesIn(dirs.retired),
    inbox: pagesIn(dirs.inbox),
    processed: pagesIn(dirs.processed),
  };
}

/** What a snapshot does not hold: the archives and the artifacts. */
const NOT_IN_A_SNAPSHOT = [/^\.snapshots(\/|$)/, /^\.artifacts(\/|$)/];

/** Every file of the `Brain/` tree a snapshot holds, with its digest. */
export function brainFiles(vault: string): Map<string, string> {
  return new Map(
    [...treeEntries(brainDirs(vault).brain)].filter(
      ([rel, entry]) => entry.startsWith("f ") && !NOT_IN_A_SNAPSHOT.some((re) => re.test(rel)),
    ),
  );
}
