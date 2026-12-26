/**
 * Which running processes a test started, told from the process table of
 * Windows: the rule runs on every system over tables written here, the
 * table itself is read on Windows alone.
 */
import { describe, expect, test } from "bun:test";

import { IS_WINDOWS } from "./platform.ts";
import { runningDescendants, windowsProcesses, windowsStartOf } from "./windows-processes.ts";

/** One running process: its number, the number of the one that started it, and its start. */
type Row = readonly [pid: number, parent: number, start: bigint | null];

function look(known: Map<number, bigint>, rows: ReadonlyArray<Row>): number[] {
  const starts = new Map(rows.map(([pid, , start]) => [pid, start]));
  const table = rows.map(([pid, parent]) => ({ pid, parent, program: `${pid}.exe` }));
  return runningDescendants(known, table, (pid) => starts.get(pid) ?? null).map(({ pid }) => pid);
}

describe("the running processes a test started", () => {
  test("are found however deep and in whatever order the table lists them", () => {
    const rows: Row[] = [
      [30, 20, 3n],
      [99, 1, 2n],
      [20, 10, 2n],
      [10, 5, 1n],
    ];
    expect(look(new Map([[10, 1n]]), rows)).toEqual([30, 20, 10]);
  });

  test("are found from one that has ended since an earlier look", () => {
    const known = new Map([[10, 1n]]);
    look(known, [[20, 10, 2n]]);
    expect(look(known, [[30, 20, 3n]])).toEqual([30]);
  });

  test("do not hold a process older than the one that has its parent's number now", () => {
    expect(look(new Map([[10, 5n]]), [[40, 10, 2n]])).toEqual([]);
  });

  test("do not hold another process that got the number of one that ended", () => {
    const known = new Map([[10, 1n]]);
    expect(look(known, [[20, 10, 2n]])).toEqual([20]);
    expect(look(known, [[20, 7, 9n]])).toEqual([]);
    // Unless it is one of them again.
    expect(look(known, [[20, 10, 9n]])).toEqual([20]);
  });

  test("hold one that got the number of another of them since the last look", () => {
    const known = new Map([
      [10, 1n],
      [20, 2n],
    ]);
    expect(look(known, [[20, 10, 9n]])).toEqual([20]);
    expect(look(known, [[30, 20, 10n]])).toEqual([30]);
  });

  test("do not hold what another process started that has the number of an ended one", () => {
    const rows: Row[] = [
      [10, 7, 5n],
      [40, 10, 6n],
      [30, 10, 3n],
    ];
    expect(look(new Map([[10, 1n]]), rows)).toEqual([30]);
  });

  test("do not hold a child of the other process after it has ended too", () => {
    const known = new Map([[10, 1n]]);
    expect(
      look(known, [
        [10, 7, 5n],
        [40, 10, 6n],
        [30, 10, 3n],
      ]),
    ).toEqual([30]);
    expect(
      look(known, [
        [40, 10, 6n],
        [30, 10, 3n],
      ]),
    ).toEqual([30]);
  });

  test("do not hold a child of the other process when it was seen before the child", () => {
    const known = new Map([[10, 1n]]);
    expect(look(known, [[10, 7, 5n]])).toEqual([]);
    expect(look(known, [[40, 10, 6n]])).toEqual([]);
  });

  test("are found through starts that were read alone, so nothing foreign is held", () => {
    const rows: Row[] = [
      [10, 7, 5n],
      [20, 10, null],
      [30, 20, 7n],
    ];
    expect(look(new Map([[10, 1n]]), rows)).toEqual([]);
  });
});

test.skipIf(!IS_WINDOWS)(
  "the table of Windows names this process, its parent and its program",
  () => {
    const own = windowsProcesses().find(({ pid }) => pid === process.pid);
    expect(own?.parent).toBe(process.ppid);
    expect(own?.program).toMatch(/\.exe$/i);
    expect(windowsStartOf(process.pid)).not.toBeNull();
  },
);
