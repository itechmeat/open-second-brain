/**
 * `event_time` of `brain_ingest_source`, on a machine that keeps its pages as
 * files and on one that keeps them in the store: the page carries the date the
 * source was written on beside the time of the ingest, a search in that month
 * finds it, and a value that is no such date writes nothing.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { loadMarkdownNeutralizeMode, processDirsEnv } from "../../src/core/runtime/index.ts";
import { openSearch, type ResolvedSearchConfig } from "../../src/core/search/index.ts";
import { INVALID_PARAMS } from "../../src/core/serving/index.ts";
import { ingestSource, SourceEventTimeError } from "../../src/core/sources/ingest/ingest.ts";
import { storeIndexPath, probeIndexedStore } from "../../src/core/store/index-location.ts";
import { parseLanePage, writeLanePage } from "../../src/core/store/lane-pages.ts";
import { coercePastIsoDate } from "../../src/mcp/coerce.ts";
import { MCPError } from "../../src/mcp/protocol.ts";
import type { MCPServer } from "../../src/mcp/server.ts";
import { makeLaneEnv, type LaneEnv } from "../core/lanes/fixtures/lane-env.ts";
import { SNAPSHOT_GATE } from "../helpers/destructive-effects.ts";
import { hostReindexStartInput } from "../helpers/reindex-start-input.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { makeConfig } from "../helpers/search-fixtures.ts";
import { treeSnapshot } from "../helpers/vault-digest.ts";
import { localServer, server } from "./lane-private-partition-reach-writes-fixture.ts";

const { search } = await openSearch().search();
const { reindexVault } = await openSearch().index();

const TOOL = "brain_ingest_source";
const CATCH_UP_INTERVAL_ENV = "OPEN_SECOND_BRAIN_STORE_CATCHUP_INTERVAL_MS";
const DAY_MS = 86_400_000;
const ADDRESS = "https://example.org/terns";

const refusedBy = async (run: () => unknown): Promise<MCPError> => {
  const error = await Promise.resolve()
    .then(run)
    .then(
      () => new Error("not refused"),
      (cause: unknown) => cause,
    );
  expect(error).toBeInstanceOf(MCPError);
  return error as MCPError;
};

describe.each(["legacy", "store"] as const)("event_time on a %s machine", (mode) => {
  let lane: LaneEnv;
  let local: MCPServer;
  let remote: MCPServer;
  let made = 0;

  beforeAll(() => {
    lane = makeLaneEnv(mode, "o2b-event-time-");
    mkdirSync(join(lane.vault, "Articles"), { recursive: true });
    local = localServer(lane);
    remote = server(lane);
  });
  afterAll(() => lane.cleanup());

  /** A document no other test names. */
  function freshDocument(): string {
    const rel = `Articles/a${(made += 1)}.md`;
    writeFileSync(join(lane.vault, rel), "Terns nest on the shore.\n");
    return rel;
  }

  interface Taken {
    readonly summary_path: string;
    readonly created: boolean;
  }
  const take = async (path: string, more: Record<string, unknown> = {}, on = local) => {
    const args = {
      source_path: path,
      summary: "Terns nest on the shore.",
      entities: [{ category: "concept", name: "Tern" }],
      ...more,
    };
    return ((await on.callTool(TOOL, args)) as { structuredContent: Taken }).structuredContent;
  };
  const pageOf = (taken: Taken) => parseLanePage(lane.vault, join(lane.vault, taken.summary_path));
  const datesOf = (taken: Taken): unknown[] => {
    const [meta] = pageOf(taken);
    return [meta["authored_at"], meta["valid_from"]];
  };
  const every = () => [...treeSnapshot(lane.vault), ...treeSnapshot(lane.env.storeRoot)];

  test("the page of an old article carries both dates, each under its own name", async () => {
    const before = Math.floor(Date.now() / 1000) * 1000;
    const taken = await take(freshDocument(), { event_time: "2023-05-02" });
    expect(datesOf(taken)).toEqual(["2023-05-02", "2023-05-02"]);
    const created = Date.parse(String(pageOf(taken)[0]["created_at"]));
    expect(created).toBeGreaterThanOrEqual(before);
    expect(created).toBeLessThanOrEqual(Date.now());
  });

  test("a time is kept in UTC, whatever offset it is given with", async () => {
    const taken = await take(freshDocument(), { event_time: "2023-05-02T01:30:00.250+02:00" });
    expect(datesOf(taken)).toEqual(["2023-05-01T23:30:00Z", "2023-05-01T23:30:00Z"]);
  });

  test("without the argument a new page states no date and an older one keeps its own", async () => {
    const plain = await take(freshDocument());
    expect(datesOf(plain)).toEqual([undefined, undefined]);
    const doc = freshDocument();
    await take(doc, { event_time: "2023-05-02" });
    const again = await take(doc, { summary: "Terns nest on the shore, in May." });
    expect(again.created).toBe(false);
    expect(datesOf(again)).toEqual(["2023-05-02", "2023-05-02"]);
    expect(datesOf(await take(doc, { event_time: "2023-06-03" }))).toEqual([
      "2023-06-03",
      "2023-06-03",
    ]);
  });

  test("an address keeps its date as well", async () => {
    const taken = await take(`https://example.org/${(made += 1)}`, { event_time: "2023-05-02" });
    expect(datesOf(taken)).toEqual(["2023-05-02", "2023-05-02"]);
  });

  test.each([
    "May 2 2023",
    "2023",
    "2023-05",
    "2023-02-31",
    "2023-05-02T25:00",
    "yesterday",
    20230502,
    new Date(Date.now() + 2 * DAY_MS).toISOString().slice(0, 10),
    new Date(Date.now() + DAY_MS / 24).toISOString(),
  ])("%p is refused by the name of the argument, and nothing is written", async (value) => {
    const doc = freshDocument();
    const before = every();
    const error = await refusedBy(() => take(doc, { event_time: value }));
    expect(error.code).toBe(INVALID_PARAMS);
    expect(error.message).toContain("event_time");
    if (typeof value === "string") expect(error.message).toContain("YYYY-MM-DD");
    expect(every()).toEqual(before);
  });

  /** Put an end of validity on the page of `taken`, as its owner writes one. */
  function endValidity(taken: Taken, until: string, more: Record<string, unknown> = {}): void {
    const [meta, body] = pageOf(taken);
    writeLanePage(
      lane.vault,
      join(lane.vault, taken.summary_path),
      { ...meta, ...more, valid_until: until } as typeof meta,
      body,
      { overwrite: true },
    );
  }

  test("an end of validity that has passed goes with the ingest and bounds no date", async () => {
    const doc = freshDocument();
    endValidity(await take(doc), "2023-05-02");
    const taken = await take(doc, { event_time: "2024-01-01" });
    expect(datesOf(taken)).toEqual(["2024-01-01", "2024-01-01"]);
    expect(pageOf(taken)[0]["valid_until"]).toBeUndefined();
  });

  test("an end of validity still ahead stays, beside a date before it", async () => {
    const doc = freshDocument();
    endValidity(await take(doc), "2999-01-01");
    const taken = await take(doc, { event_time: "2024-01-01" });
    expect(pageOf(taken)[0]).toMatchObject({ valid_from: "2024-01-01", valid_until: "2999-01-01" });
  });

  if (mode === "legacy") {
    test("a remote reader learns nothing of a page it may not read", async () => {
      const [hidden, absent] = [freshDocument(), freshDocument()];
      const [today, soon] = [0, 1].map((ahead) =>
        new Date(Date.now() + ahead * 60_000).toISOString().replace(/\.\d+Z$/u, "Z"),
      );
      endValidity(await take(hidden), soon!, { visibility: ["private"] });
      const answer = async (doc: string) =>
        JSON.stringify(await take(doc, { event_time: today }, remote))
          .replaceAll(doc.slice("Articles/".length, -".md".length), "DOC")
          .replace(/[0-9a-f]{12,}/gu, "HASH");
      expect(await answer(hidden)).toBe(await answer(absent));
    });
  }

  describe("in a search", () => {
    const savedInterval = process.env[CATCH_UP_INTERVAL_ENV];
    afterEach(() => {
      if (savedInterval === undefined) delete process.env[CATCH_UP_INTERVAL_ENV];
      else process.env[CATCH_UP_INTERVAL_ENV] = savedInterval;
    });

    /** The search configuration of this machine, whose store is looked at on every search. */
    function configOf(): ResolvedSearchConfig {
      process.env[CATCH_UP_INTERVAL_ENV] = "0";
      const base = makeConfig({
        vault: lane.vault,
        dbPath: join(lane.env.parent, `index-${mode}.sqlite`),
      });
      if (mode === "legacy") return base;
      const store = probeIndexedStore(lane.env.storeRoot, processDirsEnv());
      if (store === null) throw new Error("the machine has no store");
      return { ...base, dbPath: storeIndexPath(store, lane.vault), brainStore: store };
    }
    const found = async (config: ResolvedSearchConfig, word: string, window = {}) =>
      (
        await search(config, {
          query: word,
          limit: 20,
          transportReach: TRANSPORT_REACH.local,
          backgroundBuild: hostReindexStartInput(),
          ...window,
        })
      ).results.filter((hit) => hit.content.includes(word));

    test("the article is found in its month with its date, and not before", async () => {
      await take(freshDocument(), { summary: "Of guillemots.", event_time: "2023-05-02" });
      await take(freshDocument(), { summary: "Of razorbills." });
      const config = configOf();
      await reindexVault(config);
      const may = { since: "2023-05-01", until: "2023-05-31" };
      const [hit, ...more] = await found(config, "guillemots", may);
      expect(more).toEqual([]);
      expect(hit?.authoredAt).toBe(Date.UTC(2023, 4, 2) / 1000);
      expect(await found(config, "guillemots", { until: "2023-04-30" })).toEqual([]);
      expect(await found(config, "razorbills", may)).toEqual([]);
      const [undated] = await found(config, "razorbills");
      expect(undated).toBeDefined();
      expect(undated?.authoredAt).toBeUndefined();
    });
  });
});

describe("the end of validity a page keeps", () => {
  test("refuses a date at or after it before anything is written", async () => {
    const lane = makeLaneEnv("legacy", "o2b-event-time-end-");
    try {
      const { resolveMarkdownNeutralizeModeForProcess } = await loadMarkdownNeutralizeMode();
      const now = new Date("2026-06-13T11:00:00Z");
      const take = (eventTime: string, readable?: (rel: string) => boolean) =>
        ingestSource(
          lane.vault,
          { sourcePath: ADDRESS, summary: "Of terns.", extraction: { entities: [] }, eventTime },
          SNAPSHOT_GATE,
          {
            policy: testRulePolicy,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            agent: "fixture-agent",
            now,
            platformDirsEnv: processDirsEnv(),
            ...(readable !== undefined ? { readable } : {}),
          },
        );
      const first = take("2023-05-02");
      const page = join(lane.vault, first.summaryPath);
      const [meta, body] = parseLanePage(lane.vault, page);
      const until = "2026-06-13T18:00:00Z";
      writeLanePage(lane.vault, page, { ...meta, valid_until: until }, body, { overwrite: true });
      const before = treeSnapshot(lane.vault);
      // The day has begun in the first time zone, and the page ends before it does here.
      expect(() => take("2026-06-14")).toThrow(SourceEventTimeError);
      expect(() => take(until)).toThrow(/valid_until/u);
      // Who may not read the page is not told of its end, and gets the first answer again.
      const unread = take("2026-06-14", (rel) => rel !== first.summaryPath);
      expect(unread).toEqual(first);
      expect(treeSnapshot(lane.vault)).toEqual(before);
      take("2026-06-13");
      expect(parseLanePage(lane.vault, page)[0]).toMatchObject({
        valid_from: "2026-06-13",
        valid_until: until,
      });
    } finally {
      lane.cleanup();
    }
  });
});

describe("the date of today, as other time zones have it", () => {
  const NOW = new Date("2026-06-13T09:59:59Z");
  const read = (value: string, now = NOW) => coercePastIsoDate({ d: value }, "d", now);

  test("a day counts from the moment it begins in the first time zone", async () => {
    expect((await refusedBy(() => read("2026-06-14"))).message).toContain("future");
    expect(read("2026-06-14", new Date("2026-06-13T10:00:00Z"))).toBe("2026-06-14");
  });

  test("a time counts from its own moment", async () => {
    expect(read("2026-06-13T09:59:59Z")).toBe("2026-06-13T09:59:59Z");
    expect((await refusedBy(() => read("2026-06-13T10:00:00Z"))).message).toContain("future");
    expect(read("2026-06-13T11:59:59+02:00")).toBe("2026-06-13T09:59:59Z");
  });
});
