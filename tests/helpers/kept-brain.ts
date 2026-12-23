/**
 * Test helper: a brain several runs of one file start from, built once.
 *
 * Building a brain costs dozens of flushed writes, and a crash matrix or a
 * table of owner changes needs the same brain for every run. The first
 * `next()` builds it and keeps a copy of its files; every later one puts
 * that copy back at the same path, since the configuration and the stored
 * records name it, and sets the environment the build had set. What a run
 * did to its brain never reaches the next one: its files are removed first.
 */
import { cpSync, rmSync } from "node:fs";

import type { DreamReplayFixture } from "./dream-replay-fixtures.ts";

const REMOVE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;

export interface KeptBrain {
  /** The brain as it was built. The one handed out before must be cleaned up by then. */
  next(): DreamReplayFixture;
  /** Remove the kept copy, after the last test of the file. */
  discard(): void;
}

export function keptBrain(build: () => DreamReplayFixture): KeptBrain {
  let kept:
    | {
        readonly brain: DreamReplayFixture;
        readonly copy: string;
        readonly set: ReadonlyMap<string, string | undefined>;
      }
    | undefined;
  let inUse = false;
  const handOut = (brain: DreamReplayFixture, cleanup: () => void): DreamReplayFixture => {
    inUse = true;
    return {
      ...brain,
      cleanup: () => {
        inUse = false;
        cleanup();
      },
    };
  };
  return {
    next() {
      if (inUse) throw new Error("the kept brain is still in use: clean it up first");
      const before = { ...process.env };
      if (kept === undefined) {
        const brain = build();
        const names = new Set([...Object.keys(before), ...Object.keys(process.env)]);
        const set = new Map(
          [...names]
            .filter((name) => before[name] !== process.env[name])
            .map((name) => [name, process.env[name]]),
        );
        const copy = `${brain.parent}-kept`;
        cpSync(brain.parent, copy, { recursive: true, preserveTimestamps: true });
        kept = { brain, copy, set };
        return handOut(brain, brain.cleanup);
      }
      const { brain, copy, set } = kept;
      rmSync(brain.parent, REMOVE);
      cpSync(copy, brain.parent, { recursive: true, preserveTimestamps: true });
      const put = (name: string, value: string | undefined): void => {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      };
      for (const [name, value] of set) put(name, value);
      return handOut(brain, () => {
        for (const name of set.keys()) put(name, before[name]);
        rmSync(brain.parent, REMOVE);
      });
    },
    discard() {
      if (kept !== undefined) rmSync(kept.copy, REMOVE);
      kept = undefined;
    },
  };
}
