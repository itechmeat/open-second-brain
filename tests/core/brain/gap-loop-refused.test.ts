/**
 * A gap task whose write is refused because its lock stayed busy (the
 * session-end hook's shared lock wait budget spent, or another writer
 * holding it) is skipped, counted apart from the created and skipped ones,
 * and the run goes on with the next gaps: one busy lock no longer ends the
 * whole promotion. Any other failure still ends it.
 */
import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { gapTaskKey, promoteGapsToTasks } from "../../../src/core/search/gaps/gap-loop.ts";
import { brainGapTasksDir } from "../../../src/core/brain/paths.ts";
import { emitRecallTelemetry } from "../../../src/core/search/recall-telemetry.ts";
import { RECALL_CHANNEL } from "../../../src/core/audit/gate-telemetry.ts";
import * as lanePages from "../../../src/core/store/lane-pages.ts";
import { LockBusyError } from "../../../src/core/store-engine/index.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-gap-refused-"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function seedGap(topic: string, times: number): void {
  for (let i = 0; i < times; i++) {
    emitRecallTelemetry(vault, {
      host: "test",
      channel: RECALL_CHANNEL.cli,
      mode: "search",
      status: "empty",
      durationMs: 0,
      resultCount: 0,
      gaps: [topic],
      createdAt: `2026-05-2${i}T09:00:00.000Z`,
    });
  }
}

const NOW = new Date("2026-06-01T12:00:00.000Z");

describe("a gap task refused by a busy lock", () => {
  test("is skipped and counted, and the other gaps are still promoted", () => {
    seedGap("alpha", 3);
    seedGap("beta", 3);
    const busyPath = join(brainGapTasksDir(vault), `${gapTaskKey("alpha")}.md`);
    const real = lanePages.writeLanePage;
    const write = spyOn(lanePages, "writeLanePage").mockImplementation(((
      v: string,
      path: string,
      ...rest: unknown[]
    ) => {
      if (path === busyPath) {
        throw new LockBusyError(`store lock busy: ${path}: still held`, path, null, undefined);
      }
      return (real as (...a: unknown[]) => boolean)(v, path, ...rest);
    }) as typeof lanePages.writeLanePage);
    let result: ReturnType<typeof promoteGapsToTasks>;
    try {
      result = promoteGapsToTasks(vault, SNAPSHOT_GATE, { now: NOW });
    } finally {
      write.mockRestore();
    }
    expect(result.created).toEqual([gapTaskKey("beta")]);
    expect(result.refused).toBe(1);
    expect(result.skipped).toEqual([]);
    expect(existsSync(busyPath)).toBe(false);
  });

  test("any other failure still ends the run", () => {
    seedGap("alpha", 3);
    const write = spyOn(lanePages, "writeLanePage").mockImplementation((() => {
      throw new Error("disk full");
    }) as typeof lanePages.writeLanePage);
    try {
      expect(() => promoteGapsToTasks(vault, SNAPSHOT_GATE, { now: NOW })).toThrow("disk full");
    } finally {
      write.mockRestore();
    }
  });
});
