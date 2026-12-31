import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The per-pass cache of store log reads (task 2.10): on a switched machine
 * a reader that walks the log once per preference (the dream pass's
 * evidence collection) reads the store's `log` stream once per read pass,
 * sees an event appended during the pass, and reads again after the pass.
 *
 * A pass that reads the whole log (a session start hook) keeps its one
 * reading while only other processes append to the log: a session's
 * capture appends beside the hook, and chasing it read the whole log a
 * second time.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import { renameSync } from "node:fs";
import { join } from "node:path";

import { appendApplyEvidence } from "../../../src/core/rules/apply-evidence.ts";
import { dream } from "../../helpers/dream.ts";
import { collectEvidenceForSlug } from "../../../src/core/rules/evidence-read.ts";
import {
  logDayReader,
  logReadStats,
  openLogReading,
  withLogReadPass,
  withWholeLogReadPass,
} from "../../../src/core/audit/log-days.ts";
import { appendLogEvent } from "../../../src/core/brain/log.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../../src/core/paths/index.ts";
import { writePreference } from "../../../src/core/rules/preference.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { switchDevice } from "./fixtures/memory-twins.ts";

// One test starts a process of its own; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.cleanup();
  env = undefined;
});

const SLUGS = ["one", "two", "three", "four"];

/** Append one apply-evidence event in a process of its own, as another session does. */
function appendInAnotherProcess(e: StoreEnv, slug: string): void {
  const child = Bun.spawnSync(
    ["bun", join(import.meta.dir, "fixtures", "append-evidence-child.ts"), e.vault, slug],
    { env: { ...process.env }, stdout: "pipe", stderr: "pipe", timeout: CLI_SPAWN_BUDGET_MS },
  );
  expect({ exit: child.exitCode, stderr: child.stderr.toString() }).toEqual({
    exit: 0,
    stderr: "",
  });
}

function switchedWithEvidence(): StoreEnv {
  const e = makeStoreEnv("o2b-wp2b-logdays-", { dualWrite: false });
  switchDevice(e);
  for (const slug of SLUGS) {
    writePreference(
      e.vault,
      {
        slug,
        topic: slug,
        principle: `principle ${slug}`,
        created_at: "2026-11-01T00:00:00Z",
        unconfirmed_until: "2026-11-30T00:00:00Z",
        status: "unconfirmed",
        evidenced_by: [],
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        authority: "agent",
        configPath: defaultConfigPath(),
      },
    );
    appendApplyEvidence(
      e.vault,
      { pref_id: `pref-${slug}`, artifact: "[[notes/a]]", agent: "claude", result: "applied" },
      { platformDirsEnv: processDirsEnv(), now: new Date("2026-11-05T09:00:00Z") },
    );
  }
  return e;
}

const evidenceOf = (vault: string, slug: string) =>
  collectEvidenceForSlug(vault, slug, { sinceIso: "" });

describe("store log reads per pass", () => {
  test("outside a pass every walk reads the log", () => {
    env = switchedWithEvidence();
    const before = logReadStats().storeReads;
    for (const slug of SLUGS) expect(evidenceOf(env.vault, slug).applied).toHaveLength(1);
    expect(logReadStats().storeReads - before).toBe(SLUGS.length);
  });

  test("inside a pass the log is read once and served from the cache", () => {
    env = switchedWithEvidence();
    const before = logReadStats();
    withLogReadPass(() => {
      for (const slug of SLUGS) expect(evidenceOf(env!.vault, slug).applied).toHaveLength(1);
    });
    const after = logReadStats();
    expect(after.storeReads - before.storeReads).toBe(1);
    expect(after.cacheHits - before.cacheHits).toBe(SLUGS.length - 1);
  });

  test("an event appended during the pass is seen, and the cache ends with the pass", () => {
    env = switchedWithEvidence();
    const vault = env.vault;
    const before = logReadStats().storeReads;
    withLogReadPass(() => {
      expect(evidenceOf(vault, "one").applied).toHaveLength(1);
      appendApplyEvidence(
        vault,
        { pref_id: "pref-one", artifact: "[[notes/b]]", agent: "claude", result: "applied" },
        { platformDirsEnv: processDirsEnv(), now: new Date("2026-11-05T10:00:00Z") },
      );
      expect(evidenceOf(vault, "one").applied).toHaveLength(2);
    });
    expect(logReadStats().storeReads - before).toBe(2);
    evidenceOf(vault, "one");
    expect(logReadStats().storeReads - before).toBe(3);
  });

  test("a reader asking for one day reads that day, not the whole log", () => {
    env = switchedWithEvidence();
    const before = logReadStats().storeReads;
    const reader = logDayReader(env.vault);
    expect(reader.stored).toBe(true);
    expect(reader.day("2026-11-05").entries).toHaveLength(SLUGS.length);
    expect(reader.day("2026-11-04").entries).toHaveLength(0);
    expect(logReadStats().storeReads - before).toBe(0);
    expect(reader.dates).toEqual(["2026-11-05"]);
    expect(logReadStats().storeReads - before).toBe(1);
  });

  test("the days a pass shares cannot be changed by one reader", () => {
    env = switchedWithEvidence();
    withLogReadPass(() => {
      const days = logDayReader(env!.vault).day("2026-11-05").entries as unknown[];
      expect(() => days.pop()).toThrow();
      expect(logDayReader(env!.vault).day("2026-11-05").entries).toHaveLength(SLUGS.length);
    });
  });

  test("a dream pass reads the log fewer times than it has preferences", () => {
    env = switchedWithEvidence();
    const before = logReadStats().storeReads;
    dream(env.vault, {
      platformDirsEnv: processDirsEnv(),
      now: new Date("2026-11-06T12:00:00Z"),
      dryRun: true,
      configPath: defaultConfigPath(),
    });
    expect(logReadStats().storeReads - before).toBeLessThan(SLUGS.length);
  });
});

describe("a pass that reads the whole log", () => {
  test("serves a read of some event types from its one read, with the same days", async () => {
    env = switchedWithEvidence();
    const vault = env.vault;
    appendLogEvent(vault, {
      eventType: BRAIN_LOG_EVENT_KIND.note,
      body: { agent: "claude", text: "a note between the evidence" },
      timestamp: "2026-11-04T08:00:00Z",
    });
    const types = new Set<string>([BRAIN_LOG_EVENT_KIND.applyEvidence]);
    const days = (reader: ReturnType<typeof logDayReader>) =>
      reader.dates.map((date) => ({ date, entries: [...reader.day(date).entries] }));
    const typedAlone = days(logDayReader(vault, { eventTypes: types }));
    const wholeAlone = days(logDayReader(vault));
    expect(typedAlone.map((d) => d.date)).toEqual(["2026-11-05"]);
    expect(wholeAlone.map((d) => d.date)).toEqual(["2026-11-04", "2026-11-05"]);
    const before = logReadStats().storeReads;
    await withWholeLogReadPass(async () => {
      await Promise.resolve();
      expect(days(logDayReader(vault, { eventTypes: types }))).toEqual(typedAlone);
      expect(days(logDayReader(vault))).toEqual(wholeAlone);
      expect(days(logDayReader(vault, { eventTypes: types }))).toEqual(typedAlone);
    });
    expect(logReadStats().storeReads - before).toBe(1);
    // The pass ends with the promise: a later read reads again.
    expect(logDayReader(vault).dates).toEqual(wholeAlone.map((d) => d.date));
    expect(logReadStats().storeReads - before).toBe(2);
  });

  test("a pass of named event types reads the log once for them, and a reader of another type gets a read of its own", async () => {
    env = switchedWithEvidence();
    const vault = env.vault;
    appendLogEvent(vault, {
      eventType: BRAIN_LOG_EVENT_KIND.note,
      body: { agent: "claude", text: "a note between the evidence" },
      timestamp: "2026-11-04T08:00:00Z",
    });
    const evidence = new Set<string>([BRAIN_LOG_EVENT_KIND.applyEvidence]);
    const named = new Set<string>([BRAIN_LOG_EVENT_KIND.applyEvidence, BRAIN_LOG_EVENT_KIND.dream]);
    const note = new Set<string>([BRAIN_LOG_EVENT_KIND.note]);
    const typesOf = (types?: ReadonlySet<string>): string[] => {
      const reader = logDayReader(vault, types === undefined ? {} : { eventTypes: types });
      const all = reader.dates.flatMap((date) => reader.day(date).entries.map((e) => e.eventType));
      return [...new Set<string>(all)].toSorted();
    };
    const reads = async (asked: ReadonlyArray<ReadonlySet<string> | undefined>) => {
      const before = logReadStats().storeReads;
      const found = await withWholeLogReadPass(
        () => Promise.resolve(asked.map((types) => typesOf(types))),
        named,
      );
      return { found, reads: logReadStats().storeReads - before };
    };
    expect(await reads([evidence, named, evidence])).toEqual({
      found: [["apply-evidence"], ["apply-evidence"], ["apply-evidence"]],
      reads: 1,
    });
    expect(await reads([evidence, note, undefined])).toEqual({
      found: [["apply-evidence"], ["note"], ["apply-evidence", "note"]],
      reads: 3,
    });
  });

  test("an event another process appends during the pass is not chased: the log is read once", async () => {
    env = switchedWithEvidence();
    const vault = env.vault;
    const before = logReadStats().storeReads;
    await withWholeLogReadPass(async () => {
      expect(evidenceOf(vault, "one").applied).toHaveLength(1);
      // Between two readers of the pass, in another process.
      appendInAnotherProcess(env!, "one");
      expect(evidenceOf(vault, "two").applied).toHaveLength(1);
    });
    expect(logReadStats().storeReads - before).toBe(1);
    // The pass kept its one reading of the log; after it the event is there.
    expect(evidenceOf(vault, "one").applied).toHaveLength(2);
  });

  test("an event this process appends during the pass is seen, as in any pass", async () => {
    env = switchedWithEvidence();
    const vault = env.vault;
    const before = logReadStats().storeReads;
    await withWholeLogReadPass(async () => {
      expect(evidenceOf(vault, "one").applied).toHaveLength(1);
      appendApplyEvidence(
        vault,
        { pref_id: "pref-one", artifact: "[[notes/b]]", agent: "claude", result: "applied" },
        { platformDirsEnv: processDirsEnv(), now: new Date("2026-11-05T10:00:00Z") },
      );
      expect(evidenceOf(vault, "one").applied).toHaveLength(2);
    });
    expect(logReadStats().storeReads - before).toBe(2);
  });
});

describe("a windowed store reader", () => {
  test("answers a day outside its window, as the legacy reader does", () => {
    env = switchedWithEvidence();
    const reader = logDayReader(env.vault, { from: "2026-11-06", to: "2026-11-07" });
    expect(reader.dates).toEqual([]);
    expect(reader.day("2026-11-05").entries).toHaveLength(SLUGS.length);
  });
});

/** The reading one caller opens and hands to its readers (a `brain_context` call). */
describe("a reading of the log one caller keeps", () => {
  /** One note a month, each written on the day it names, and one written far ahead of its day. */
  function months(): StoreEnv {
    const e = makeStoreEnv("o2b-log-reading-", { dualWrite: false });
    env = e;
    const written = (at: string, timestamp: string, text: string): void => {
      setSystemTime(new Date(at));
      appendLogEvent(e.vault, {
        timestamp,
        eventType: BRAIN_LOG_EVENT_KIND.note,
        body: { text },
      });
    };
    setSystemTime(new Date("2026-05-01T00:00:00Z"));
    switchDevice(e);
    written("2026-05-05T00:00:00Z", "2026-05-05T00:00:00Z", "may");
    written("2026-05-06T00:00:00Z", "2026-10-20T00:00:00Z", "of october, written in may");
    written("2026-07-05T00:00:00Z", "2026-07-05T00:00:00Z", "july");
    written("2026-09-05T00:00:00Z", "2026-09-05T00:00:00Z", "september");
    written("2026-10-05T00:00:00Z", "2026-10-05T00:00:00Z", "october");
    written("2026-10-06T00:00:00Z", "2026-07-04T00:00:00Z", "of july, written in october");
    return e;
  }

  const texts = (entries: ReadonlyArray<{ readonly body: Record<string, unknown> }> | null) =>
    entries?.map((entry) => entry.body["text"]);

  const windowed = (e: StoreEnv, from: string) => {
    const reader = logDayReader(e.vault, { from });
    return texts(reader.dates.flatMap((date) => [...reader.day(date).entries]));
  };

  test("gives the days a windowed reader gives, in whatever order they are asked for", () => {
    const e = months();
    const froms = ["2026-10-01", "2026-08-01", "2026-05-01", "2026-10-01", "2026-07-05"];
    const alone = froms.map((from) => windowed(e, from));
    // An event of October in the shard of May is no event of a window that skips that shard.
    expect(alone[0]).toEqual(["october"]);
    expect(alone[2]).toHaveLength(6);
    const reading = openLogReading();
    expect(froms.map((from) => texts(reading.since(from, { vault: e.vault })))).toEqual(alone);
    const shared = froms.map((from) => {
      const reader = logDayReader(e.vault, { from, reading });
      return texts(reader.dates.flatMap((date) => [...reader.day(date).entries]));
    });
    expect(shared).toEqual(alone);
  });

  test("reads each shard once, however far back a later ask goes", () => {
    const e = months();
    const parse = JSON.parse;
    let lines = 0;
    JSON.parse = (text: string, reviver?: (key: string, value: unknown) => unknown) => {
      if (String(text).includes('"kind":"log-event"')) lines += 1;
      return parse(text, reviver) as unknown;
    };
    try {
      const before = logReadStats();
      const reading = openLogReading();
      const counted = ["2026-10-01", "2026-08-01", "2026-05-01", "2026-10-01"].map((from) => {
        lines = 0;
        reading.since(from, { vault: e.vault });
        return lines;
      });
      // September and October; July; May; nothing.
      expect(counted).toEqual([3, 1, 2, 0]);
      expect(logReadStats()).toEqual({
        storeReads: before.storeReads + 3,
        cacheHits: before.cacheHits + 1,
      });
    } finally {
      JSON.parse = parse;
    }
  });

  test("a reader of some event types gets those alone", () => {
    env = switchedWithEvidence();
    appendLogEvent(env.vault, {
      timestamp: "2026-11-05T10:00:00Z",
      eventType: BRAIN_LOG_EVENT_KIND.note,
      body: { text: "a note" },
    });
    const options = {
      from: "2026-11-05",
      eventTypes: new Set<string>([BRAIN_LOG_EVENT_KIND.applyEvidence]),
    };
    const alone = logDayReader(env.vault, options).day("2026-11-05");
    const shared = logDayReader(env.vault, { ...options, reading: openLogReading() });
    expect(alone.entries).toHaveLength(SLUGS.length);
    expect(shared.day("2026-11-05").entries).toEqual(alone.entries);
  });

  test("an event of this process ends what is held, one of another process waits for the next reading", () => {
    env = switchedWithEvidence();
    const e = env;
    const reading = openLogReading();
    const count = (of: typeof reading) => of.since("2026-11-01", { vault: e.vault })!.length;
    const before = count(reading);
    appendInAnotherProcess(e, "one");
    expect(count(reading)).toBe(before);
    expect(count(openLogReading())).toBe(before + 1);
    appendApplyEvidence(
      e.vault,
      { pref_id: "pref-two", artifact: "[[notes/b]]", agent: "claude", result: "applied" },
      { platformDirsEnv: processDirsEnv(), now: new Date("2026-11-06T09:00:00Z") },
    );
    expect(count(reading)).toBe(before + 2);
  });

  test("holds nothing of a store that another one replaced", () => {
    const first = months();
    const second = makeStoreEnv("o2b-log-reading-other-", { dualWrite: false });
    try {
      switchDevice(second);
      process.env[STORE_ROOT_ENV] = first.storeRoot;
      const reading = openLogReading();
      expect(reading.since("2026-05-01", { vault: first.vault })).toHaveLength(6);
      // The other store takes the place of the first: no path and no count of appends tells.
      renameSync(first.storeRoot, `${first.storeRoot}-before`);
      renameSync(second.storeRoot, first.storeRoot);
      expect(reading.since("2026-05-01", { vault: first.vault })).toEqual([]);
    } finally {
      second.cleanup();
    }
  });

  test("leaves the day files of an unswitched machine to their readers", () => {
    env = makeStoreEnv("o2b-log-reading-legacy-", { dualWrite: false });
    const reading = openLogReading();
    expect(reading.since("2026-05-01", { vault: env.vault })).toBeNull();
    appendLogEvent(env.vault, {
      timestamp: "2026-11-05T10:00:00Z",
      eventType: BRAIN_LOG_EVENT_KIND.note,
      body: { text: "a note" },
    });
    const reader = logDayReader(env.vault, { from: "2026-11-01", reading });
    expect(reader.stored).toBe(false);
    expect(reader.dates).toEqual(["2026-11-05"]);
  });
});
