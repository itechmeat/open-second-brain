/**
 * A store write whose lines are on disk stands when the lock it took cannot
 * be released afterwards (`withLocalLock`): the shard append is written and
 * flushed under the lock, so a removal of the lock directory that fails
 * (refused on Windows, or a directory something else put a file in) is
 * reported apart and the write is returned as written, never as refused.
 * The lock directory it leaves stays in place: an empty one may be taken
 * over by the age rule, but one holding a file, as here, cannot be, and
 * the report says it has to be removed by hand.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appendRecord } from "../../../src/core/store/appender.ts";
import { withLocalLock } from "../../../src/core/store/local-lock.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import { shardLockTarget } from "../../../src/core/store/store-paths.ts";
import { makeTempStore, type TempStore } from "./fixtures/temp-store.ts";

let temp: TempStore | null = null;
afterEach(() => {
  temp?.cleanup();
  temp = null;
});

describe("a committed append whose lock cannot be released", () => {
  test("is returned as written, its record is in the store, and the failure is reported", () => {
    temp = makeTempStore("o2b-append-release-");
    const store = temp.open("dev-a");
    const realFsync = fs.fsyncSync;
    const planted: string[] = [];
    // While the shard lock is held (the line's flush), something puts a
    // file in the lock directory, so its removal at the release fails.
    const fsync = spyOn(fs, "fsyncSync").mockImplementation((fd: number) => {
      realFsync(fd);
      if (planted.length > 0) return;
      const locks = join(store.deviceStateDir, "locks");
      for (const dir of walk(locks).filter((path) => path.endsWith(".lock"))) {
        const file = join(dir, "stray");
        writeFileSync(file, "");
        planted.push(file);
      }
    });
    const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
    let result: ReturnType<typeof appendRecord>;
    let said: string;
    try {
      result = appendRecord(store, {
        partition: "shared",
        stream: "log",
        kind: "note",
        agent: "tester",
        body: { authority: "agent", text: "kept" },
      });
      said = stderr.mock.calls.map((call) => String(call[0])).join("");
    } finally {
      fsync.mockRestore();
      stderr.mockRestore();
    }
    expect(planted.length).toBeGreaterThan(0);
    expect(result.record.kind).toBe("note");
    const records = readPartition(join(store.root, "shared")).flatMap((shard) => shard.all);
    expect(records.map((r) => r.id)).toContain(result.record.id);
    expect(said).toContain("could not be released");
    // A file inside the lock blocks a takeover as well: the report names
    // the removal by hand instead of the age rule.
    expect(said).toContain("removed by hand");
    expect(said).not.toContain("take it over");
    // The lock directory is left in place.
    const lockDir = `${shardLockTarget(store.deviceStateDir, "shared", result.rel)}.lock`;
    expect(existsSync(lockDir)).toBe(true);
  });
});

describe("a lock that cannot be released", () => {
  test("is reported once per lock: a second lock left behind is reported too", () => {
    const dir = mkdtempSync(join(tmpdir(), "o2b-release-report-"));
    const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      // A file put in each lock directory while it is held keeps its removal from going through.
      const leave = (name: string): void => {
        const target = join(dir, name);
        withLocalLock(target, () => writeFileSync(join(`${target}.lock`, "stray"), ""), 0);
      };
      leave("first.json");
      leave("second.json");
      const said = stderr.mock.calls.map((call) => String(call[0])).join("");
      expect(said).toContain(`${join(dir, "first.json")}.lock could not be released`);
      expect(said).toContain(`${join(dir, "second.json")}.lock could not be released`);
    } finally {
      stderr.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? [path, ...walk(path)] : [];
  });
}
