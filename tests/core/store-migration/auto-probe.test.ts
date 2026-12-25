/**
 * The other-device migration mark (change auto-store-migration, design
 * D7): the synced Brain log shows that another device started migrating
 * this vault. The probe reads a fixed amount per start however many years
 * of log shards the vault holds: per other device, only its newest
 * {@link MARK_SHARDS_PER_DEVICE} shards, and of each only the last
 * {@link MARK_TAIL_BYTES}. A migrating device writes no legacy log line
 * after its switch, so its mark sits at the end of its newest shard; a
 * device that went on writing legacy shards on later days (its migration
 * did not switch it, or it was rolled back) no longer counts.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  MARK_SHARDS_PER_DEVICE,
  MARK_TAIL_BYTES,
  loggedMigrationRuns,
  ownTornShards,
  otherDeviceMigrationMark,
} from "../../../src/core/store-migration/auto-probe.ts";

let root: string;
let vault: string;
let logDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-auto-probe-"));
  vault = join(root, "vault");
  logDir = join(vault, "Brain", "log");
  mkdirSync(logDir, { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const MARK = (runId: string): string =>
  JSON.stringify({
    ts: "2026-11-17T10:00:00Z",
    kind: "snapshot",
    payload: { run_id: runId, reason: "store-migration" },
  });

const NOTE = JSON.stringify({ ts: "2026-11-17T10:00:00Z", kind: "note", payload: { t: "x" } });

/** The shard date of day `n` after 2020-01-01. */
function day(n: number): string {
  return new Date(Date.UTC(2020, 0, 1) + n * 86_400_000).toISOString().slice(0, 10);
}

function shard(n: number, device: string, lines: ReadonlyArray<string>): void {
  writeFileSync(join(logDir, `${day(n)}.${device}.jsonl`), lines.join("\n") + "\n");
}

/** The mark the scan found; the scan must have completed. */
function markOf(at: string) {
  const scan = otherDeviceMigrationMark(at, "dev-a");
  expect(scan.incomplete).toBeNull();
  return scan.mark;
}

describe("the other-device mark", () => {
  test("is found at the end of a device's newest shard among years of shards", () => {
    for (let n = 0; n < 1500; n++) shard(n, "dev-old", [NOTE]);
    for (let n = 0; n < 1200; n++) shard(n, "dev-z", [NOTE]);
    shard(1200, "dev-z", [NOTE, NOTE, MARK("store-migration-z")]);
    expect(markOf(vault)).toEqual({
      device: "dev-z",
      runId: "store-migration-z",
      at: Date.parse("2026-11-17T10:00:00Z"),
    });
  });

  test("is found in the newest shards of its device, not further back", () => {
    shard(10, "dev-z", [MARK("store-migration-z")]);
    for (let n = 1; n < MARK_SHARDS_PER_DEVICE; n++) shard(10 + n, "dev-z", [NOTE]);
    expect(markOf(vault)?.device).toBe("dev-z");
    // The device wrote legacy log lines on one more later day: the mark no
    // longer counts (its migration did not switch it, or it rolled back).
    shard(10 + MARK_SHARDS_PER_DEVICE, "dev-z", [NOTE]);
    expect(markOf(vault)).toBeNull();
  });

  test("is read only from the tail of a shard", () => {
    const filler = Array.from(
      { length: Math.ceil(MARK_TAIL_BYTES / NOTE.length) + 10 },
      () => NOTE,
    );
    shard(5, "dev-z", [MARK("early"), ...filler]);
    expect(markOf(vault)).toBeNull();
    shard(5, "dev-z", [...filler, MARK("late")]);
    expect(markOf(vault)?.runId).toBe("late");
  });

  test("of this device itself, or in a torn line, is not a mark", () => {
    shard(1, "dev-a", [MARK("own")]);
    shard(1, "dev-z", ['{"kind":"snapshot","payload":{"reason":"store-migration"', NOTE]);
    expect(markOf(vault)).toBeNull();
  });
});

describe("a scan that could not read everything", () => {
  test("a shard that cannot be opened makes the scan incomplete, not markless", () => {
    shard(1, "dev-z", [NOTE]);
    const real = fs.openSync;
    const refused = spyOn(fs, "openSync").mockImplementation(((
      path: fs.PathLike,
      flags?: fs.OpenMode,
      mode?: fs.Mode | null,
    ) => {
      if (String(path).includes("dev-z")) {
        throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
      }
      return real(path, flags ?? "r", mode);
    }) as typeof fs.openSync);
    try {
      const scan = otherDeviceMigrationMark(vault, "dev-a");
      expect(scan.mark).toBeNull();
      expect(scan.incomplete).toContain("EBUSY");
    } finally {
      refused.mockRestore();
    }
    expect(markOf(vault)).toBeNull();
  });

  test("a log folder that cannot be listed makes the scan incomplete", () => {
    const refused = spyOn(fs, "readdirSync").mockImplementation((() => {
      throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
    }) as unknown as typeof fs.readdirSync);
    try {
      expect(otherDeviceMigrationMark(vault, "dev-a").incomplete).toContain("EACCES");
    } finally {
      refused.mockRestore();
    }
  });
});

describe("the tail window", () => {
  test("keeps a complete mark that starts exactly where the window starts", () => {
    const mark = MARK("edge");
    // The window's first byte is the mark's first byte.
    const after = `${mark}\n`;
    const pad = MARK_TAIL_BYTES - after.length - 1;
    const padLine = JSON.stringify({
      ts: "2026-11-17T10:00:00Z",
      kind: "note",
      payload: { t: "" },
    });
    const fill = padLine.replace('"t":""', `"t":"${"x".repeat(pad - padLine.length)}"`);
    expect(Buffer.byteLength(after + fill + "\n")).toBe(MARK_TAIL_BYTES);
    writeFileSync(join(logDir, `${day(3)}.dev-z.jsonl`), `${NOTE}\n${after}${fill}\n`);
    expect(markOf(vault)?.runId).toBe("edge");
  });
});

/** A note line of exactly `bytes` bytes. */
function padTo(bytes: number): string {
  const line = JSON.stringify({ ts: "2026-11-17T10:00:00Z", kind: "note", payload: { t: "" } });
  return line.replace('"t":""', `"t":"${"x".repeat(bytes - line.length)}"`);
}

describe("the tail read", () => {
  test("reads a mark the window starts inside back to its start", () => {
    // The mark begins 40 bytes before the window: the window cuts it.
    const mark = MARK("cut");
    const tailAfterMark = padTo(MARK_TAIL_BYTES - (mark.length - 40) - 2);
    const text = `${NOTE}\n${mark}\n${tailAfterMark}\n`;
    expect(Buffer.byteLength(`${mark}\n${tailAfterMark}\n`) - MARK_TAIL_BYTES).toBe(40);
    writeFileSync(join(logDir, `${day(3)}.dev-z.jsonl`), text);
    expect(markOf(vault)?.runId).toBe("cut");
  });

  test("a line too long to read back to its start makes the scan incomplete", () => {
    // One line from the file's start runs far past the window's first byte.
    const long = padTo(MARK_TAIL_BYTES + 200 * 1024);
    writeFileSync(join(logDir, `${day(3)}.dev-z.jsonl`), `${long}\n${NOTE}\n`);
    const scan = otherDeviceMigrationMark(vault, "dev-a");
    expect(scan.mark).toBeNull();
    expect(scan.incomplete).toContain("too long");
  });

  test("a last line sync is still writing makes the scan incomplete", () => {
    const mark = MARK("torn");
    writeFileSync(join(logDir, `${day(3)}.dev-z.jsonl`), `${NOTE}\n${mark.slice(0, 40)}`);
    const scan = otherDeviceMigrationMark(vault, "dev-a");
    expect(scan.mark).toBeNull();
    expect(scan.incomplete).toContain("still writing");
  });

  test("every line of every device is told for the order of the runs, with what it leaves open", () => {
    const line = (ts: string, kind: string, payload: object) =>
      JSON.stringify({ ts, kind, payload });
    const mark = { reason: "store-migration", import_event: "store-migration-import" };
    shard(7, "dev-a", [MARK("own")]);
    shard(6, "dev-z", [NOTE, line("2026-11-17T09:00:00Z", "snapshot", mark)]);
    shard(7, "dev-z", [
      line("no time", "snapshot", mark),
      line("2026-11-17T12:00:00Z", "store-migration-import", {}),
      NOTE,
      "null",
    ]);
    shard(7, "dev-y", [NOTE]);

    // The order of `RUN_STAGE`: it began to import, its release does not say, it did not.
    const [importing, unsaid, prepared] = [0, 1, 2] as const;
    const runs = loggedMigrationRuns(vault).toSorted((x, y) => (x.device < y.device ? -1 : 1));
    expect(runs).toEqual([
      { device: "dev-a", lines: [{ at: Date.parse("2026-11-17T10:00:00Z"), stage: unsaid }] },
      {
        device: "dev-z",
        lines: [
          { at: Date.parse("2026-11-17T12:00:00Z"), stage: importing },
          { at: null, stage: prepared },
          { at: Date.parse("2026-11-17T09:00:00Z"), stage: prepared },
        ],
      },
    ]);
  });

  test("a snapshot counts as not importing yet unless a line after it may be on its way", () => {
    const at = "2026-11-17T10:00:00Z";
    const payload = { reason: "store-migration", import_event: "store-migration-import" };
    const snapshot = `${JSON.stringify({ ts: at, kind: "snapshot", payload })}\n`;
    const importing = JSON.stringify({ ts: at, kind: "store-migration-import", payload: {} });
    const cut = importing.slice(0, 40);
    const log = (n: number, text: string): string => {
      const path = join(logDir, `${day(n)}.dev-z.jsonl`);
      writeFileSync(path, text);
      return path;
    };
    const stages = (): number[] =>
      loggedMigrationRuns(vault).flatMap(({ lines }) => lines.map(({ stage }) => stage));
    const [unsaid, prepared] = [1, 2];

    log(7, snapshot);
    expect(stages()).toEqual([prepared]);
    const own = log(7, snapshot + cut);
    expect(stages()).toEqual([unsaid]);
    expect([ownTornShards(vault, "dev-z"), ownTornShards(vault, "dev-y")]).toEqual([[own], []]);
    // The machine that was cut there ended the line, or went on writing after it.
    log(7, `${snapshot}${cut}\n`);
    expect([stages(), ownTornShards(vault, "dev-z")]).toEqual([[prepared], []]);
    // A window that begins inside a line of any length hides nothing after the snapshot.
    log(7, `${JSON.stringify({ kind: "note", payload: { t: "x".repeat(600_000) } })}\n${snapshot}`);
    expect(stages()).toEqual([prepared]);

    // Only what is newer than the snapshot can hold its import line.
    log(7, `${NOTE}\n${cut}`);
    log(8, snapshot);
    expect(stages()).toEqual([prepared]);
    log(7, snapshot);
    log(8, `${NOTE}\n${cut}`);
    expect(stages()).toEqual([unsaid]);
  });

  test("a cut line at the end of a log counts only where it may begin a migration's snapshot", () => {
    const ts = "2026-11-17T10:00:00Z";
    const line = (kind: string, run_id: string, reason: string): string =>
      JSON.stringify({ ts, kind, payload: { run_id, reason } });
    const runs = (text: string, after?: string) => {
      const path = join(logDir, `${day(7)}.dev-z.jsonl`);
      writeFileSync(path, text);
      const later = join(logDir, `${day(8)}.dev-z.jsonl`);
      if (after === undefined) rmSync(later, { force: true });
      else writeFileSync(later, after);
      return loggedMigrationRuns(vault);
    };
    const one: ReturnType<typeof loggedMigrationRuns> = [
      { device: "dev-z", cutLine: true, lines: [{ at: null, stage: 1 }] },
    ];
    const mark = line("snapshot", "store-migration-20261117T100000Z", "store-migration");
    for (let end = 1; end < mark.length; end++) {
      expect([mark.slice(0, end), runs(`${NOTE}\n${mark.slice(0, end)}`)]).toEqual([
        mark.slice(0, end),
        one,
      ]);
    }

    // What is whole, ended by its writer, older than the newest shard or empty says nothing.
    const cut = mark.slice(0, 60);
    expect(runs(`${NOTE}\n${cut}\n`)).toEqual([]);
    expect(runs(`${NOTE}\n${cut}`, `${NOTE}\n`)).toEqual([]);
    expect(runs("")).toEqual([]);
    expect(runs(NOTE)).toEqual([]);
    expect(runs(`${NOTE}\n`, cut)).toEqual(one);
    // A cut line that already shows something else is no snapshot of a migration.
    const others = [
      line("note", "store-migration-20261117T100000Z", "x").slice(0, 40),
      line("store-migration-import", "migrate-20261117T100000Z", "x").slice(0, 60),
      line("snapshot", "dream-20261117T100000Z", "dream").slice(0, 80),
      '{"kind":"snap',
      '{"ts":"yesterday',
      "\0\0\0\0",
    ];
    for (const other of others) expect([other, runs(`${NOTE}\n${other}`)]).toEqual([other, []]);
  });

  test("a read that comes back short makes the scan incomplete", () => {
    shard(3, "dev-z", [NOTE, NOTE, MARK("late")]);
    const real = fs.readSync;
    const short = spyOn(fs, "readSync").mockImplementation(((
      fd: number,
      buffer: NodeJS.ArrayBufferView,
      offset: number,
      length: number,
      position: fs.ReadPosition | null,
    ) => {
      // The shard shrank under the read: half of it, then the end.
      const half = Math.floor(length / 2);
      const got = real(fd, buffer, offset, Math.min(half, length), position);
      return got === length ? got : offset === 0 ? got : 0;
    }) as typeof fs.readSync);
    try {
      const scan = otherDeviceMigrationMark(vault, "dev-a");
      expect(scan.mark).toBeNull();
      expect(scan.incomplete).toContain("dev-z");
    } finally {
      short.mockRestore();
    }
    expect(markOf(vault)?.runId).toBe("late");
  });
});
