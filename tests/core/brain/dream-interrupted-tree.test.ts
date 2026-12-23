/**
 * A pass on a brain without a store that stops half way ends, after a
 * second pass, with the rules and the signals an uninterrupted pass leaves:
 * one rule for the topic, and each signal consumed once.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";

import type { Safeguard } from "../../../src/core/brain/policy/index.ts";
import { brainDirs, dreamRunsDir } from "../../../src/core/brain/paths.ts";
import { dream } from "../../helpers/dream.ts";
import {
  makeTreeBrain,
  memoryPages,
  NEXT_PASS_AT,
  PASS_AT,
  type TreeBrain,
} from "../../helpers/dream-tree-brain.ts";

const TOPIC = "interrupted";
const RULE = `pref-${TOPIC}`;
const STOP = "stopped by the test";

const brains: TreeBrain[] = [];

afterEach(() => {
  for (const brain of brains.splice(0)) brain.cleanup();
});

function brain(): TreeBrain {
  const made = makeTreeBrain(TOPIC);
  brains.push(made);
  return made;
}

/** A safeguard that stops the pass at its `at`th checkpoint, and counts them. */
function stopAt(at: number | null): { guard: Safeguard; seen: () => number } {
  let seen = 0;
  const guard: Safeguard = {
    operation: "dream",
    timeoutMs: null,
    checkpoint: () => {
      seen += 1;
      if (seen === at) throw new Error(STOP);
    },
  };
  return { guard, seen: () => seen };
}

/** The brain an uninterrupted pass leaves, and how many checkpoints it passes. */
function uninterrupted(): { pages: ReturnType<typeof memoryPages>; checkpoints: number } {
  const { vault, configPath } = brain();
  const counter = stopAt(null);
  dream(vault, { configPath, now: PASS_AT, safeguard: counter.guard });
  return { pages: memoryPages(vault), checkpoints: counter.seen() };
}

/** Every row of the daily log of the brain. */
function logText(vault: string): string {
  const dir = brainDirs(vault).log;
  return readdirSync(dir)
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => readFileSync(join(dir, name), "utf8"))
    .join("");
}

/** The journals of the runs that wrote no last line. */
function unfinishedJournals(vault: string): string[] {
  const dir = dreamRunsDir(vault);
  return readdirSync(dir).filter(
    (name) => !readFileSync(join(dir, name), "utf8").includes('"phase":"finalized"'),
  );
}

const REFERENCE = uninterrupted();
for (const made of brains.splice(0)) made.cleanup();

describe("a pass stopped on a brain without a store", () => {
  test("the uninterrupted pass writes the rule and consumes its signals", () => {
    expect(REFERENCE.pages["preferences"]).toEqual([`${RULE}.md`]);
    expect(REFERENCE.pages["inbox"]).toEqual([]);
    expect(REFERENCE.pages["processed"]).toHaveLength(3);
    expect(REFERENCE.checkpoints).toBeGreaterThan(1);
  });

  for (let at = 1; at <= REFERENCE.checkpoints; at++) {
    test(`stopped at checkpoint ${at} of ${REFERENCE.checkpoints}, a second pass finishes it`, () => {
      const { vault, configPath } = brain();
      expect(() => dream(vault, { configPath, now: PASS_AT, safeguard: stopAt(at).guard })).toThrow(
        STOP,
      );

      dream(vault, { configPath, now: NEXT_PASS_AT });

      expect(memoryPages(vault)).toEqual(REFERENCE.pages);
    });
  }

  test("stopped after the rule was written and before its signals moved", () => {
    const { vault, configPath } = brain();
    dream(vault, { configPath, now: PASS_AT });
    // The files as such a stop leaves them: the rule is there, its signals still wait.
    const { inbox, processed } = brainDirs(vault);
    for (const name of memoryPages(vault)["processed"]!) {
      renameSync(join(processed, name), join(inbox, name));
    }

    const again = dream(vault, { configPath, now: NEXT_PASS_AT });

    expect(again.new_unconfirmed).toEqual([]);
    expect(memoryPages(vault)).toEqual(REFERENCE.pages);
  });

  test("known limit: a stop after the writes and before the log is told by the run journal only", () => {
    const { vault, configPath } = brain();
    // The last checkpoint but one stands between the last write and the log.
    const guard = stopAt(REFERENCE.checkpoints - 1).guard;
    expect(() => dream(vault, { configPath, now: PASS_AT, safeguard: guard })).toThrow(STOP);
    expect(memoryPages(vault)).toEqual(REFERENCE.pages);

    dream(vault, { configPath, now: NEXT_PASS_AT });

    expect(logText(vault)).not.toContain(RULE);
    // The stopped run is the only one left without its last line.
    expect(unfinishedJournals(vault)).toHaveLength(1);
  });
});
