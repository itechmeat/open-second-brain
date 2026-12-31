/**
 * The line on the last finished dream that changed rules, on the store:
 * found from what the verified prefixes of the log yielded and the bytes
 * appended since, it is the one a full reading of the log gives. Whether a
 * pass is finished on this device and the quiet questions of the board are
 * looked at anew each time.
 */
import {
  afterEach,
  describe,
  expect,
  setDefaultTimeout,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import * as logDays from "../../../src/core/audit/log-days.ts";
import {
  pendingDreamDigest,
  recordDreamDigestDelivered,
  renderDigestBrief,
} from "../../../src/core/delivery/digest-brief.ts";
import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { machineStatePath } from "../../../src/core/state/machine-state.ts";
import {
  BLOB_REF_KEY,
  partitionDir,
  type StorePartition,
} from "../../../src/core/store-engine/index.ts";
import { appendRecords } from "../../../src/core/store/appender.ts";
import * as reader from "../../../src/core/store/reader.ts";
import {
  findNewestEvent,
  type NewestEventQuestion,
} from "../../../src/core/store/read/newest-events.ts";
import { withStoreReadView } from "../../../src/core/store/read/read-view.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { blobPath } from "../../../src/core/store/store-paths.ts";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { DREAM_MARKER, onDay } from "../board/fixtures/dream.ts";
import { boardPassWith, opsEnv } from "../board/fixtures/dream-operations.ts";
import { card } from "../board/fixtures/projection.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";

// Generated logs are written and read whole after every step.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const DREAMS: ReadonlySet<string> = new Set(["dream"]);

const cleanups: Array<() => void> = [];
afterEach(() => {
  setSystemTime();
  for (const cleanup of cleanups.splice(0).toReversed()) cleanup();
});

function store(): StoreEnv {
  const e = makeStoreEnv("o2b-digest-", { legacyTree: false });
  cleanups.push(e.cleanup);
  return e;
}

interface Pass {
  readonly run: string;
  /** The instant of the event. */
  readonly at: string;
  /** The rules it made; none when it changed nothing. */
  readonly rules?: ReadonlyArray<string>;
}

const pass = (n: number, rules: ReadonlyArray<string> = [`Rule of pass ${n}`]): Pass => ({
  run: `dream-2026-12-01-${String(n).padStart(6, "0")}`,
  at: new Date(Date.UTC(2026, 11, 1) + n * 60_000).toISOString().replace(".000Z", "Z"),
  rules,
});

/** Append `passes` to the log as another process, of any version, does. */
function dream(
  e: StoreEnv,
  passes: ReadonlyArray<Pass>,
  how: { device?: string; partition?: StorePartition } = {},
): string {
  return appendRecords(
    openStore({ root: e.storeRoot, device: how.device ?? "dev-a" }),
    passes.map(({ run, at, rules }) => ({
      partition: how.partition ?? "shared",
      stream: "log" as const,
      kind: "log-event",
      agent: "t",
      body: {
        timestamp: at,
        event_type: "dream",
        body: {
          run_id: run,
          ...(rules !== undefined && rules.length > 0 ? { new_unconfirmed: rules } : {}),
        },
      },
    })),
  )[0]!.path;
}

/** Other events of the log. */
function notes(e: StoreEnv, count: number): void {
  appendRecords(
    openStore({ root: e.storeRoot, device: "dev-a" }),
    Array.from({ length: count }, (_, i) => ({
      partition: "shared" as const,
      stream: "log" as const,
      kind: "log-event",
      agent: "t",
      body: {
        timestamp: "2026-12-01T09:00:00Z",
        event_type: "note",
        body: { text: `event ${i}` },
      },
    })),
  );
}

const workFile = (e: StoreEnv, run: string): string =>
  machineStatePath(e.vault, "Brain", "log", "dream-runs", `${run}.jsonl`);

/** Write the work file of `run` on this device, up to `phase`. */
function work(e: StoreEnv, run: string, phase: "started" | "finalized" = "finalized"): void {
  const path = workFile(e, run);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `{"phase":"started"}\n${phase === "started" ? "" : `{"phase":"${phase}"}\n`}`,
  );
}

/** The text of the newest finished pass that changed rules, from every day of the log. */
function inFull(e: StoreEnv): string | null {
  const log = logDays.logDayReader(e.vault, { eventTypes: DREAMS });
  for (const date of [...log.dates].toReversed()) {
    for (const entry of [...log.day(date).entries].toReversed()) {
      const brief = renderDigestBrief(entry);
      if (brief === null || !existsSync(workFile(e, brief.key))) continue;
      if (readFileSync(workFile(e, brief.key), "utf8").includes("finalized")) return brief.text;
    }
  }
  return null;
}

/** The run the line names, checked against the full reading, and the records parsed for it. */
function named(e: StoreEnv): { run: string | null; lines: number; wholeLog: boolean } {
  const expected = inFull(e);
  let lines = 0;
  const real = reader.scanShard;
  const spy = spyOn(reader, "scanShard").mockImplementation((path, options, onRecord) =>
    real(path, options, (record) => {
      lines += 1;
      onRecord(record);
    }),
  );
  const days = spyOn(logDays, "logDayReader");
  try {
    const brief = pendingDreamDigest(e.vault);
    expect(brief?.text ?? null).toBe(expected);
    return { run: brief?.key ?? null, lines, wholeLog: days.mock.calls.length > 0 };
  } finally {
    spy.mockRestore();
    days.mockRestore();
  }
}

describe("the last finished dream from the memory and the tail", () => {
  test("an empty log names nothing, and a pass appended later is named", () => {
    const e = store();
    expect(named(e)).toEqual({ run: null, lines: 0, wholeLog: false });
    dream(e, [pass(1)]);
    work(e, pass(1).run);
    expect(named(e).run).toBe(pass(1).run);
  });

  test("a long log is parsed once; then the tail, and the one line that is shown", () => {
    const e = store();
    notes(e, 200);
    dream(e, [pass(1), pass(2, []), pass(3)]);
    notes(e, 100);
    work(e, pass(1).run);
    work(e, pass(2).run);
    work(e, pass(3).run);
    expect(named(e)).toEqual({ run: pass(3).run, lines: 304, wholeLog: false });
    expect(named(e)).toEqual({ run: pass(3).run, lines: 1, wholeLog: false });
    notes(e, 5);
    expect(named(e)).toEqual({ run: pass(3).run, lines: 6, wholeLog: false });
    // A process of an older version, which knows no memory, finishes a pass.
    dream(e, [pass(4)]);
    work(e, pass(4).run);
    expect(named(e)).toEqual({ run: pass(4).run, lines: 2, wholeLog: false });
  });

  test("inside a session start's one reading of the log, the line comes from it and no memory is made or proven", async () => {
    const e = store();
    notes(e, 20);
    dream(e, [pass(1), pass(2)]);
    work(e, pass(1).run);
    work(e, pass(2).run);
    const memories = (): string[] => {
      const state = join(e.parent, "state");
      if (!existsSync(state)) return [];
      const names = readdirSync(state, { recursive: true }).map(String);
      return names.filter((name) => name.includes("prefix-yield-"));
    };
    const inPass = async (types: ReadonlySet<string>): Promise<string | undefined> => {
      const before = logDays.logReadStats().storeReads;
      const text = await logDays.withWholeLogReadPass(async () => {
        logDays.storeLogDays(e.vault, { eventTypes: types });
        return pendingDreamDigest(e.vault)?.text;
      }, types);
      expect(logDays.logReadStats().storeReads - before).toBe(1);
      return text;
    };
    const line = await inPass(new Set(["dream", "apply-evidence"]));
    expect(line).toContain("Rule of pass 2");
    expect(memories()).toEqual([]);
    // A reading that leaves the dreams out cannot serve the line: the memory does.
    expect(await inPass(new Set(["apply-evidence"]))).toBe(line);
    expect(memories()).toHaveLength(1);
    expect(named(e).run).toBe(pass(2).run);
  });

  test("a pass counts as finished by its work file on this device, looked at each time", () => {
    const e = store();
    dream(e, [pass(1), pass(2)]);
    work(e, pass(1).run);
    expect(named(e).run).toBe(pass(1).run);
    work(e, pass(2).run, "started");
    expect(named(e).run).toBe(pass(1).run);
    work(e, pass(2).run);
    expect(named(e).run).toBe(pass(2).run);
    rmSync(workFile(e, pass(2).run));
    expect(named(e).run).toBe(pass(1).run);
  });

  test("a pass whose instant is older than one before it does not take its place", () => {
    const e = store();
    for (const n of [5, 3, 9, 1]) {
      dream(e, [pass(n)]);
      work(e, pass(n).run);
      named(e);
    }
    expect(named(e).run).toBe(pass(9).run);
  });

  test("twenty passes of another device leave this one's in reach; one more leads to a whole reading", () => {
    const e = store();
    dream(e, [pass(1)]);
    work(e, pass(1).run);
    const others = Array.from({ length: 20 }, (_, i) => pass(10 + i));
    dream(e, others, { device: "dev-b" });
    named(e);
    expect(named(e)).toMatchObject({ run: pass(1).run, wholeLog: false });
    dream(e, [pass(40)], { device: "dev-b" });
    expect(named(e)).toMatchObject({ run: pass(1).run, wholeLog: true });
    expect(named(e)).toMatchObject({ run: pass(1).run, wholeLog: true });
    // A pass the memory dropped, finished here after all, is the newer one.
    work(e, pass(10).run);
    expect(named(e)).toMatchObject({ run: pass(10).run, wholeLog: true });
    work(e, pass(40).run);
    expect(named(e)).toMatchObject({ run: pass(40).run, wholeLog: false });
  });

  test("the oldest of twenty-one passes of one shard, the only finished one, is found by a whole reading", () => {
    const e = store();
    dream(
      e,
      Array.from({ length: 21 }, (_, i) => pass(i)),
    );
    work(e, pass(0).run);
    named(e);
    expect(named(e)).toMatchObject({ run: pass(0).run, wholeLog: true });
  });

  test("a finished pass of one device does not hide a newer one that another device's shard did not keep", () => {
    const e = store();
    const run = (from: number): Pass[] => Array.from({ length: 21 }, (_, i) => pass(from + i));
    dream(e, run(100), { device: "dev-b" });
    dream(e, run(10), { device: "dev-c" });
    work(e, pass(20).run);
    work(e, pass(100).run);
    expect(named(e)).toMatchObject({ run: pass(100).run, wholeLog: true });
  });

  test("a pass dated past the days a reading of the log covers is not named", () => {
    const e = store();
    const beyond = { ...pass(2), at: "9999-01-01T00:00:00Z" };
    dream(e, [pass(1), beyond]);
    work(e, pass(1).run);
    work(e, beyond.run);
    expect(named(e).run).toBe(pass(1).run);
  });

  test("nothing is finished here: a log whose passes are all kept is not read whole", () => {
    const e = store();
    dream(
      e,
      Array.from({ length: 20 }, (_, i) => pass(i)),
    );
    named(e);
    expect(named(e)).toEqual({ run: null, lines: 0, wholeLog: false });
  });

  test("a pass that lies in both partitions is one pass, and a private one is named here", () => {
    const e = store();
    const path = dream(e, [pass(1)]);
    const rel = path.slice(partitionDir(e.storeRoot, "shared").length);
    const copy = join(partitionDir(e.storeRoot, "private"), rel);
    mkdirSync(dirname(copy), { recursive: true });
    copyFileSync(path, copy);
    work(e, pass(1).run);
    expect(named(e).run).toBe(pass(1).run);
    dream(e, [pass(2)], { partition: "private" });
    work(e, pass(2).run);
    expect(named(e).run).toBe(pass(2).run);
    // The memory of this device holds where the pass lies, not what it says.
    const state = join(e.parent, "state");
    const kept = readdirSync(state, { recursive: true })
      .map(String)
      .filter((name) => name.includes("prefix-yield-"));
    expect(kept).toHaveLength(1);
    const text = readFileSync(join(state, kept[0]!), "utf8");
    expect(text).toContain(pass(2).run);
    expect(text).not.toContain("Rule of pass");
  });

  test("a pass whose body lies in a blob is named while the blob is there", () => {
    const e = store();
    dream(e, [pass(1)]);
    work(e, pass(1).run);
    named(e);
    const path = dream(e, [pass(2, [`Long ${"x".repeat(20_000)}`])]);
    work(e, pass(2).run);
    expect(named(e).run).toBe(pass(2).run);
    expect(named(e).run).toBe(pass(2).run);
    const line = readFileSync(path, "utf8")
      .split("\n")
      .find((l) => l.includes(BLOB_REF_KEY))!;
    const sum = (JSON.parse(line) as { body: Record<string, string> }).body[BLOB_REF_KEY]!;
    const blob = blobPath(partitionDir(e.storeRoot, "shared"), sum);
    copyFileSync(blob, join(e.parent, "blob"));
    rmSync(blob);
    expect(named(e).run).toBe(pass(1).run);
    writeFileSync(blob, "damaged");
    expect(named(e).run).toBe(pass(1).run);
    copyFileSync(join(e.parent, "blob"), blob);
    expect(named(e).run).toBe(pass(2).run);
  });

  test("a line of the kept prefix that was changed is not shown as it was", () => {
    const e = store();
    const path = dream(e, [pass(1), pass(2)]);
    work(e, pass(1).run);
    work(e, pass(2).run);
    expect(named(e).run).toBe(pass(2).run);
    const text = readFileSync(path, "utf8");
    writeFileSync(path, text.replace("Rule of pass 2", "Rule of pass 9"));
    expect(named(e).run).toBe(pass(1).run);
    writeFileSync(path, text);
    expect(named(e).run).toBe(pass(2).run);
  });

  test("a delivered pass is not pending, and what a dream window sees is read as before", () => {
    const e = store();
    dream(e, [pass(1)]);
    work(e, pass(1).run);
    expect(named(e).run).toBe(pass(1).run);
    const view = { token: "w", boundary: [], instant: new Date(), effective: new Map() };
    expect(withStoreReadView(view, () => named(e))).toMatchObject({
      run: pass(1).run,
      wholeLog: true,
    });
    expect(recordDreamDigestDelivered(e.vault, pass(1).run)).toBe(true);
    expect(pendingDreamDigest(e.vault)).toBeNull();
  });

  test("generated logs: the line equals the full reading after every step", () => {
    let seed = 20_261_201;
    const random = (below: number): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % below;
    };
    for (let log = 0; log < 4; log += 1) {
      const e = store();
      for (let step = 0; step < 10; step += 1) {
        const passes = Array.from({ length: 1 + random(12) }, () =>
          pass(random(500), random(3) === 0 ? [] : [`Rule ${random(1000)}`]),
        );
        dream(e, passes, {
          device: random(2) === 0 ? "dev-a" : "dev-b",
          partition: random(4) === 0 ? "private" : "shared",
        });
        if (random(2) === 0) work(e, passes[0]!.run, random(3) === 0 ? "started" : "finalized");
        named(e);
      }
    }
  });
});

describe("the event the memory points at", () => {
  const question: NewestEventQuestion = {
    name: "test-dreams",
    version: 1,
    range: { from: "2026-01-01", to: "2026-12-31" },
    eventTypes: DREAMS,
    nameOf: (entry) => String(entry.body["run_id"]),
  };

  test("a line that is another record by the time it is read is no answer", () => {
    const e = store();
    const path = dream(e, [pass(1), pass(2)]);
    const found = findNewestEvent(question, () => true, { vault: e.vault });
    expect(found?.entry?.body["run_id"]).toBe(pass(2).run);
    const swapped = findNewestEvent(
      question,
      () => {
        const lines = readFileSync(path, "utf8").trimEnd().split("\n");
        writeFileSync(path, `${lines.toReversed().join("\n")}\n`);
        return true;
      },
      { vault: e.vault },
    );
    expect(swapped).toBeNull();
  });

  test("a record in both partitions is the private one", () => {
    const e = store();
    const path = dream(e, [pass(1)], { partition: "private" });
    const rel = path.slice(partitionDir(e.storeRoot, "private").length);
    const copy = join(partitionDir(e.storeRoot, "shared"), rel);
    mkdirSync(dirname(copy), { recursive: true });
    copyFileSync(path, copy);
    const found = findNewestEvent(question, () => true, { vault: e.vault });
    expect(found?.entry?.fromPrivatePartition).toBe(true);
  });
});

describe("what stays live or as it was", () => {
  test("a quiet question that appears after the memory was made is named beside the dream", () => {
    const env = opsEnv("o2b-digest-quiet-");
    const { e } = env.d;
    cleanups.push(e.cleanup);
    const local = (): string =>
      pendingDreamDigest(e.vault, undefined, TRANSPORT_REACH.local, { source: OWN_STORE })?.text ??
      "";
    const identity = card(e.vault, `Quiet ${DREAM_MARKER} card`);
    expect(local()).not.toContain(identity);
    setSystemTime(new Date(onDay(31)));
    boardPassWith(env, null);
    setSystemTime();
    expect(local()).toContain(`o2b brain board ack ${identity}`);
  });

  test("a machine not on the store reads its day files and keeps no memory", () => {
    const vault = mkdtempSync(join(tmpdir(), "o2b-digest-legacy-"));
    cleanups.push(() => rmSync(vault, { recursive: true, force: true }));
    const runs = join(vault, "Brain", "log", "dream-runs");
    mkdirSync(runs, { recursive: true });
    const { run, at, rules } = pass(1);
    writeFileSync(
      join(vault, "Brain", "log", "2026-12-01.dev-a.jsonl"),
      `${JSON.stringify({ ts: at, kind: "dream", payload: { run_id: run, new_unconfirmed: rules } })}\n`,
    );
    writeFileSync(join(runs, `${run}.jsonl`), '{"phase":"finalized"}\n');
    const saved = process.env["XDG_STATE_HOME"];
    const state = join(vault, "state");
    process.env["XDG_STATE_HOME"] = state;
    try {
      expect(pendingDreamDigest(vault)?.key).toBe(run);
      const kept = existsSync(state) ? readdirSync(state, { recursive: true }).map(String) : [];
      expect(kept.filter((name) => name.includes("prefix-yield"))).toEqual([]);
    } finally {
      if (saved === undefined) delete process.env["XDG_STATE_HOME"];
      else process.env["XDG_STATE_HOME"] = saved;
    }
  });
});
