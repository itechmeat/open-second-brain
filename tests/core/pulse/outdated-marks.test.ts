/**
 * The marks of refused servers (change stale-session-after-update, design
 * D7.5; spec `pulse-owner-asks` "The pages count the servers that cannot
 * write the board", "A mark counts only while its server lives"): a server
 * `o2b mcp` started keeps one mark in the device-local pulse state of its
 * store while its guard refuses; a check counts the marks whose server
 * still lives and removes every other one.
 *
 * Each test works in a device-local state folder of its own; the live
 * servers are this test process and a child process it starts and ends.
 */

import { PULSE_HOST_FACTS } from "../../../src/core/maintenance/pulse-operations.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { homedir } from "node:os";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  opendirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  countOutdatedServers,
  OUTDATED_MARK_FORMAT,
  outdatedServerMarkExists,
  outdatedServersDir,
  writeOutdatedServerMark,
  OUTDATED_MARK_CHECK_DEADLINE_MS,
  OUTDATED_MARK_ENTRIES_PER_CHECK,
  OUTDATED_MARK_IDENTITY_TIMEOUT_MS,
  OUTDATED_MARK_MAX_BYTES,
  outdatedMarkCounts,
  type OutdatedServerCount,
  type OutdatedServerMark,
} from "../../../src/core/pulse/outdated-marks.ts";
import { processAlive } from "../../../src/core/runtime/process-alive.ts";
import {
  ownAccount,
  processStartIdentity,
  readProcessFacts,
} from "../../../src/core/runtime/process-identity.ts";
import { namedServerFacts } from "../../../src/core/pulse/outdated-facts.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const children: Array<ReturnType<typeof Bun.spawn>> = [];
afterEach(async () => {
  for (const child of children.splice(0)) {
    child.kill();
    // oxlint-disable-next-line no-await-in-loop -- each child is reaped before the next test
    await child.exited;
  }
});

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-01T12:00:00.000Z");

/** A device-local state folder of a store, as the marks see it. */
function storeState(): { readonly deviceStateDir: string } {
  return { deviceStateDir: mkTemp("o2b-outdated-marks-") };
}

/** A child process that lives until the test ends it. */
function liveChild(): number {
  const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
    stdout: "ignore",
    stderr: "ignore",
  });
  children.push(child);
  return child.pid;
}

function mark(pid: number, fields: Partial<OutdatedServerMark> = {}): OutdatedServerMark {
  return {
    format: OUTDATED_MARK_FORMAT,
    pid,
    started: processStartIdentity(pid),
    running: "2.3.1",
    installed: "2.3.2",
    at: new Date(NOW - 60_000).toISOString(),
    ...fields,
  };
}

/** A folder opener that fails with the error `code`. */
const failing = (code: string) => (): never => {
  throw Object.assign(new Error(`${code}: injected`), { code });
};

/** A folder opener whose reader answers `readSync`. */
const reader = (readSync: () => { readonly name: string } | null) => () => ({
  readSync,
  closeSync: () => undefined,
});

/** A count that looked at every mark (the servers it names are checked on their own). */
const exact = (count: number): OutdatedServerCount =>
  expect.objectContaining({ count, atLeast: false }) as unknown as OutdatedServerCount;

/** A count that stopped at its bounds. */
const atLeastOf = (count: number): OutdatedServerCount =>
  expect.objectContaining({ count, atLeast: true }) as unknown as OutdatedServerCount;

/** The runtime probes the count now takes from its caller. */
const USER = { home: homedir(), account: ownAccount() };
const PROBES = {
  user: USER,
  alive: processAlive,
  identity: (pid: number, timeoutMs: number) => processStartIdentity(pid, timeoutMs),
  processFacts: (pid: number, identity: string) =>
    namedServerFacts(readProcessFacts(pid, identity), USER, PULSE_HOST_FACTS),
};

/** The count with the runtime probes supplied and optional test overrides. */
const count = (
  store: { readonly deviceStateDir: string },
  now: number,
  options: Partial<Parameters<typeof countOutdatedServers>[2]> = {},
) => countOutdatedServers(store, now, { ...PROBES, ...options });

const marksIn = (store: { readonly deviceStateDir: string }): string[] =>
  existsSync(outdatedServersDir(store)) ? readdirSync(outdatedServersDir(store)).toSorted() : [];

describe("a mark", () => {
  test("is one file per process with its six fields, in the board's device-local folder", () => {
    const store = storeState();
    expect(outdatedServersDir(store)).toBe(join(store.deviceStateDir, "pulse", "outdated-servers"));
    expect(outdatedServerMarkExists(store, process.pid)).toBe(false);
    const own = mark(process.pid);
    expect(writeOutdatedServerMark(store, own)).toBe(true);
    expect(outdatedServerMarkExists(store, process.pid)).toBe(true);
    expect(marksIn(store)).toEqual([`${process.pid}.json`]);
    const parsed = JSON.parse(
      readFileSync(join(outdatedServersDir(store), `${process.pid}.json`), "utf8"),
    ) as Record<string, unknown>;
    expect(Object.keys(parsed).toSorted()).toEqual(
      ["at", "format", "installed", "pid", "running", "started"].toSorted(),
    );
    expect(parsed).toEqual({ ...own });
  });

  test("a write that cannot be made answers false and throws nothing", () => {
    const store = storeState();
    mkdirSync(join(store.deviceStateDir, "pulse"), { recursive: true });
    // A file where the folder of the marks belongs.
    writeFileSync(outdatedServersDir(store), "not a folder");
    expect(writeOutdatedServerMark(store, mark(process.pid))).toBe(false);
  });
});

describe("the count", () => {
  test("two refused servers of one session count two, and stay", () => {
    const store = storeState();
    writeOutdatedServerMark(store, mark(process.pid));
    writeOutdatedServerMark(store, mark(liveChild()));
    expect(count(store, NOW, {})).toEqual(exact(2));
    expect(marksIn(store)).toHaveLength(2);
    expect(count(store, NOW, {})).toEqual(exact(2));
  });

  test("an ended process counts nothing and its mark is removed", async () => {
    const store = storeState();
    const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
      stdout: "ignore",
      stderr: "ignore",
    });
    const ended = mark(child.pid);
    child.kill();
    await child.exited;
    writeOutdatedServerMark(store, ended);
    writeOutdatedServerMark(store, mark(process.pid));
    expect(count(store, NOW, {})).toEqual(exact(1));
    expect(marksIn(store)).toEqual([`${process.pid}.json`]);
  });

  test("a process id used again by a process of another start identity counts nothing", () => {
    const store = storeState();
    writeOutdatedServerMark(store, mark(process.pid, { started: "another-start-identity" }));
    expect(count(store, NOW, {})).toEqual(exact(0));
    expect(marksIn(store)).toEqual([]);
  });

  test("a mark that does not parse counts nothing and is removed", () => {
    const store = storeState();
    mkdirSync(outdatedServersDir(store), { recursive: true });
    writeFileSync(join(outdatedServersDir(store), `${process.pid}.json`), '{"format": 1, "pid"');
    writeFileSync(
      join(outdatedServersDir(store), "12.json"),
      `${JSON.stringify({ ...mark(process.pid), format: 2 })}\n`,
    );
    expect(count(store, NOW, {})).toEqual(exact(0));
    expect(marksIn(store)).toEqual([]);
  });

  test("a mark whose pid is not its file's counts nothing and is removed", () => {
    const store = storeState();
    mkdirSync(outdatedServersDir(store), { recursive: true });
    writeFileSync(
      join(outdatedServersDir(store), `${liveChild()}.json`),
      `${JSON.stringify(mark(process.pid))}\n`,
    );
    expect(count(store, NOW, {})).toEqual(exact(0));
    expect(marksIn(store)).toEqual([]);
  });

  test("a live server whose record lacks the boot id the reader sees counts for a day, as one with none", () => {
    const store = storeState();
    // Recorded where the boot id is hidden, read where it is not: the two
    // identities differ and still name one process.
    const read = { identity: () => "linux:6f1c2e8a-0000-4000-8000-000000000001:4711" };
    writeOutdatedServerMark(store, mark(process.pid, { started: "linux::4711" }));
    expect(count(store, NOW, read)).toEqual(exact(1));
    expect(marksIn(store)).toEqual([`${process.pid}.json`]);
    expect(count(store, NOW + DAY_MS - 60_000 - 1, read)).toEqual(exact(1));
    expect(count(store, NOW + DAY_MS, read)).toEqual(exact(0));
    expect(marksIn(store)).toEqual([]);
  });

  test("a live server whose start ticks are not the recorded ones counts nothing, boot id or not", () => {
    const store = storeState();
    writeOutdatedServerMark(store, mark(process.pid, { started: "linux::4711" }));
    const read = { identity: () => "linux:6f1c2e8a-0000-4000-8000-000000000001:4712" };
    expect(count(store, NOW, read)).toEqual(exact(0));
    expect(marksIn(store)).toEqual([]);
  });

  test("a mark with no start identity counts while its process lives, for a day", () => {
    const store = storeState();
    writeOutdatedServerMark(store, mark(process.pid, { started: null }));
    expect(count(store, NOW, {})).toEqual(exact(1));
    expect(count(store, NOW + DAY_MS - 60_000 - 1, {})).toEqual(exact(1));
    expect(count(store, NOW + DAY_MS, {})).toEqual(exact(0));
    expect(marksIn(store)).toEqual([]);
  });

  test("no folder counts nothing, and a file of another name is left alone", () => {
    const store = storeState();
    expect(count(store, NOW, {})).toEqual(exact(0));
    mkdirSync(outdatedServersDir(store), { recursive: true });
    writeFileSync(join(outdatedServersDir(store), "notes.txt"), "kept");
    expect(count(store, NOW, {})).toEqual(exact(0));
    expect(marksIn(store)).toEqual(["notes.txt"]);
  });
});

/*
 * The count's own bounds (review of group 5, findings 9 and 10; closure
 * review of the asks, findings 5 to 8): one check reads the folder through
 * a directory iterator, looks at no more than a fixed number of entries,
 * reads a mark only as a regular file under a size cap, and asks start
 * identities only while the check's deadline leaves room for one more
 * query. Its count is exact only when it read the whole folder within the
 * entry cap, judged every mark and met no deadline; otherwise it is "at
 * least", zero included. A live mark left unjudged counts as one whose
 * identity is unknown counts (for a day from its time), never as nothing.
 */
describe("the count's bounds", () => {
  const KILL_AFTER_MS = 10_000;
  const MODULE = join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "..",
    "src",
    "core",
    "pulse",
    "outdated-marks.ts",
  );

  /** `countOutdatedServers` of `store` in a process of its own, killed after a bound. */
  async function countInChild(
    store: { readonly deviceStateDir: string },
    now: number,
  ): Promise<{ readonly killed: boolean; readonly result: unknown }> {
    const proc = Bun.spawn(
      [
        process.execPath,
        "-e",
        `const { countOutdatedServers } = await import(${JSON.stringify(MODULE)});` +
          `const { processAlive } = await import(${JSON.stringify(join(dirname(MODULE), "..", "runtime", "process-alive.ts"))});` +
          `const { ownAccount, processStartIdentity, readProcessFacts } = await import(${JSON.stringify(join(dirname(MODULE), "..", "runtime", "process-identity.ts"))});` +
          `const { namedServerFacts } = await import(${JSON.stringify(join(dirname(MODULE), "outdated-facts.ts"))});` +
          `const { PULSE_HOST_FACTS } = await import(${JSON.stringify(join(dirname(MODULE), "..", "maintenance", "pulse-operations.ts"))});` +
          `const { homedir } = await import("node:os");` +
          `const user = { home: homedir(), account: ownAccount() }; const probes = { user, alive: processAlive, identity: (pid, timeoutMs) => processStartIdentity(pid, timeoutMs), processFacts: (pid, identity) => namedServerFacts(readProcessFacts(pid, identity), user, PULSE_HOST_FACTS) };` +
          `process.stdout.write(JSON.stringify(countOutdatedServers(${JSON.stringify(store)}, ${now}, probes)));`,
      ],
      { stdout: "pipe", stderr: "ignore", env: { ...process.env } },
    );
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      proc.kill("SIGKILL");
    }, KILL_AFTER_MS);
    const stdout = await new Response(proc.stdout).text();
    await proc.exited;
    clearTimeout(timer);
    return { killed, result: killed ? null : JSON.parse(stdout) };
  }

  test.skipIf(process.platform === "win32" || Bun.which("mkfifo") === null)(
    "a FIFO, a link and an oversized file among the marks never hold the check and never count",
    async () => {
      const store = storeState();
      const dir = outdatedServersDir(store);
      mkdirSync(dir, { recursive: true });
      // A real mark of a live process: the one that counts.
      const counted = liveChild();
      writeOutdatedServerMark(store, mark(counted));
      // A FIFO with a mark's name: a read of it would never end.
      expect(spawnSync("mkfifo", [join(dir, "4200001.json")]).status).toBe(0);
      // A link to a valid mark of another live process, kept outside the folder.
      const linked = liveChild();
      const outside = join(store.deviceStateDir, "elsewhere.json");
      writeFileSync(outside, `${JSON.stringify(mark(linked))}\n`);
      symlinkSync(outside, join(dir, `${linked}.json`));
      // A valid mark of this live process with white space past the size cap.
      writeFileSync(
        join(dir, `${process.pid}.json`),
        `${JSON.stringify(mark(process.pid))}${" ".repeat(OUTDATED_MARK_MAX_BYTES)}`,
      );
      // In a process of its own, killed after a bound: a read of the FIFO would never end.
      const { killed, result } = await countInChild(store, NOW);
      expect(killed).toBe(false);
      expect(result).toEqual(exact(1));
      // The three are no marks and are removed; the link's target stays.
      expect(marksIn(store)).toEqual([`${counted}.json`]);
      expect(existsSync(outside)).toBe(true);
    },
    KILL_AFTER_MS + 5_000,
  );

  test("a mark over the size cap is no mark and is removed", () => {
    const store = storeState();
    mkdirSync(outdatedServersDir(store), { recursive: true });
    const path = join(outdatedServersDir(store), `${process.pid}.json`);
    // A valid mark with white space after it, past the cap.
    writeFileSync(
      path,
      `${JSON.stringify(mark(process.pid))}${" ".repeat(OUTDATED_MARK_MAX_BYTES)}`,
    );
    expect(count(store, NOW, {})).toEqual(exact(0));
    expect(marksIn(store)).toEqual([]);
  });

  test("marks of ended processes are removed as the check meets them, and the count is exact", () => {
    const store = storeState();
    mkdirSync(outdatedServersDir(store), { recursive: true });
    // Process ids no process holds (above every kernel's limit), from one real mark with its pid replaced.
    const real = mark(process.pid);
    for (let i = 0; i < 300; i += 1) {
      const pid = 4_200_000 + i;
      writeFileSync(
        join(outdatedServersDir(store), `${pid}.json`),
        JSON.stringify({ ...real, pid }),
      );
    }
    expect(count(store, NOW, {})).toEqual(exact(0));
    expect(marksIn(store)).toEqual([]);
  });

  test("a folder of exactly the entry cap is read whole: exact; one entry more is incomplete, also at zero", () => {
    const store = storeState();
    const dir = outdatedServersDir(store);
    mkdirSync(dir, { recursive: true });
    // Files of another name: looked at, left alone, never a mark.
    for (let i = 0; i < OUTDATED_MARK_ENTRIES_PER_CHECK; i += 1) {
      writeFileSync(join(dir, `filler-${String(i).padStart(5, "0")}.txt`), "");
    }
    expect(count(store, NOW, {})).toEqual(exact(0));
    writeFileSync(join(dir, "filler-last.txt"), "");
    // Never an exact zero, on every check: the folder was not read whole.
    for (let check = 0; check < 3; check += 1) {
      expect(count(store, NOW, {})).toEqual(atLeastOf(0));
    }
    expect(marksIn(store)).toHaveLength(OUTDATED_MARK_ENTRIES_PER_CHECK + 1);
  });

  /*
   * The check's deadline (review of the asks, finding 4; closure review,
   * finding 6): identity queries are asked while the deadline leaves room
   * for one more, each bounded well below it; a live mark left unjudged
   * counts as one whose identity is unknown, so slow queries never turn
   * live servers into an exact zero, on any check. The slow query and the
   * clock are injected: the elapsed time is the injected clock's.
   */
  test("eighteen live marks with a slow identity query: at least, never an exact zero, on every check", () => {
    const store = storeState();
    const live = 18;
    for (let i = 0; i < live; i += 1) {
      writeOutdatedServerMark(store, mark(liveChild(), { started: "injected" }));
    }
    const QUERY_MS = 300;
    let time = 0;
    const clock = (): number => time;
    for (let check = 0; check < 3; check += 1) {
      const bounds: number[] = [];
      const identity = (_pid: number, timeoutMs: number): string => {
        bounds.push(timeoutMs);
        time += QUERY_MS;
        return "injected";
      };
      const from = time;
      const result = count(store, NOW, { identity, clock });
      // Every mark counts: the judged ones by their identity, the others by their time.
      expect(result).toEqual(atLeastOf(live));
      // The queries stopped at the deadline, on the injected clock.
      expect(bounds.length).toBeGreaterThanOrEqual(1);
      expect(bounds.length).toBeLessThan(live);
      expect(time - from).toBeLessThanOrEqual(OUTDATED_MARK_CHECK_DEADLINE_MS);
      expect(new Set(bounds)).toEqual(new Set([OUTDATED_MARK_IDENTITY_TIMEOUT_MS]));
      // Nothing it did not judge is removed.
      expect(marksIn(store)).toHaveLength(live);
    }
    expect(OUTDATED_MARK_IDENTITY_TIMEOUT_MS * 4).toBeLessThanOrEqual(
      OUTDATED_MARK_CHECK_DEADLINE_MS,
    );
    // A day after the marks were written, an unjudged mark counts nothing and stays.
    const later = count(store, NOW + DAY_MS, {
      identity: (_pid, _timeoutMs) => {
        time += QUERY_MS;
        return "injected";
      },
      clock,
    });
    expect(later.atLeast).toBe(true);
    expect(later.count).toBeGreaterThanOrEqual(1);
    expect(later.count).toBeLessThan(live);
    expect(marksIn(store)).toHaveLength(live);
  });

  test("a deadline already passed leaves every mark unjudged: at least, and nothing removed", () => {
    const store = storeState();
    writeOutdatedServerMark(store, mark(process.pid, { started: "injected" }));
    let calls = 0;
    // The first reading starts the deadline; every later one is past it.
    const clock = (): number => (calls++ === 0 ? 0 : OUTDATED_MARK_CHECK_DEADLINE_MS);
    const asked: number[] = [];
    const result = count(store, NOW, {
      identity: (pid) => {
        asked.push(pid);
        return "injected";
      },
      clock,
    });
    expect(result.atLeast).toBe(true);
    expect(asked).toEqual([]);
    expect(marksIn(store)).toEqual([`${process.pid}.json`]);
  });

  /*
   * Only a confirmed absence of the folder within the deadline is an exact
   * zero (closure review of the asks, second round, findings 3 and 4): any
   * other failure to open or read it, and a read that ends past the
   * deadline, is an incomplete check, so both pages say the count is
   * unknown. The folder's reader and the clock are injected.
   */
  test("a folder that cannot be opened is no exact zero; only its absence within the deadline is", () => {
    const store = storeState();
    for (const code of ["EACCES", "EMFILE", "EIO", "ENOTDIR", "EPERM", "ELOOP"]) {
      expect([code, count(store, NOW, { openDir: failing(code) })]).toEqual([code, atLeastOf(0)]);
    }
    expect(count(store, NOW, { openDir: failing("ENOENT") })).toEqual(exact(0));
    // An absence learned only past the deadline is no exact zero either.
    let time = 0;
    const late = count(store, NOW, {
      clock: () => time,
      openDir: () => {
        time += OUTDATED_MARK_CHECK_DEADLINE_MS;
        return failing("ENOENT")();
      },
    });
    expect(late).toEqual(atLeastOf(0));
    // The real folder: missing is an exact zero, a file in its place is not.
    expect(count(store, NOW, {})).toEqual(exact(0));
    mkdirSync(join(store.deviceStateDir, "pulse"), { recursive: true });
    writeFileSync(outdatedServersDir(store), "not a folder");
    expect(count(store, NOW, {})).toEqual(atLeastOf(0));
  });

  test("a read of the folder that fails, or ends past the deadline, is incomplete", () => {
    const store = storeState();
    const broken = count(store, NOW, {
      openDir: reader(() => {
        throw Object.assign(new Error("EIO: injected"), { code: "EIO" });
      }),
    });
    expect(broken).toEqual(atLeastOf(0));
    // An empty folder whose only read takes past the deadline.
    let time = 0;
    const slow = count(store, NOW, {
      clock: () => time,
      openDir: reader(() => {
        time += OUTDATED_MARK_CHECK_DEADLINE_MS + 1;
        return null;
      }),
    });
    expect(slow).toEqual(atLeastOf(0));
    // The same empty folder read in time is an exact zero.
    expect(count(store, NOW, { openDir: reader(() => null) })).toEqual(exact(0));
  });

  /*
   * Two blind spots of the earlier tests (closure review of the asks,
   * second round): a mark is asked of its reader with the size cap, never
   * more, and the deadline's clock is read before the folder is touched.
   */
  test("a mark is read with the size cap, and the deadline starts before any file system work", () => {
    const store = storeState();
    mkdirSync(outdatedServersDir(store), { recursive: true });
    // On disk the file is junk: only the injected reader's text can make it count.
    writeFileSync(join(outdatedServersDir(store), `${process.pid}.json`), "junk");
    const events: string[] = [];
    const result = count(store, NOW, {
      clock: () => {
        events.push("clock");
        return 0;
      },
      openDir: (path) => {
        events.push("open");
        return opendirSync(path);
      },
      readMark: (_path, maxBytes) => {
        events.push("read");
        expect(maxBytes).toBeLessThanOrEqual(OUTDATED_MARK_MAX_BYTES);
        return JSON.stringify(mark(process.pid, { started: "injected" }));
      },
      identity: () => "injected",
    });
    expect(result).toEqual(exact(1));
    expect(events[0]).toBe("clock");
    expect(events).toContain("open");
    expect(events).toContain("read");
    expect(events.indexOf("clock")).toBeLessThan(events.indexOf("open"));
  });

  test("a mark whose server's identity cannot be read now counts for a day, as one with none", () => {
    const at = new Date(NOW - 60_000).toISOString();
    const recorded = mark(process.pid, { at });
    expect(outdatedMarkCounts(recorded, "alive", NOW + 2 * DAY_MS)).toBe(true);
    expect(outdatedMarkCounts(recorded, "dead", NOW)).toBe(false);
    expect(outdatedMarkCounts(recorded, "unknown", NOW)).toBe(true);
    expect(outdatedMarkCounts(recorded, "unknown", NOW + DAY_MS - 60_000 - 1)).toBe(true);
    expect(outdatedMarkCounts(recorded, "unknown", NOW + DAY_MS)).toBe(false);
    const none = mark(process.pid, { at, started: null });
    expect(outdatedMarkCounts(none, "unknown", NOW)).toBe(true);
    expect(outdatedMarkCounts(none, "unknown", NOW + DAY_MS)).toBe(false);
  });

  test("no resume note is kept beside the folder", () => {
    const store = storeState();
    mkdirSync(outdatedServersDir(store), { recursive: true });
    for (let i = 0; i <= OUTDATED_MARK_ENTRIES_PER_CHECK; i += 1) {
      writeFileSync(join(outdatedServersDir(store), `filler-${i}.txt`), "");
    }
    expect(count(store, NOW, {}).atLeast).toBe(true);
    expect(readdirSync(join(store.deviceStateDir, "pulse")).toSorted()).toEqual([
      "outdated-servers",
    ]);
  });
});
