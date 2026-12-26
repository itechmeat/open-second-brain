/**
 * The dates a page of the brain states of itself are read off its record as
 * they are read off its file: the same page fills the same columns of the
 * index on either kind of machine, brought up in place or rebuilt, and a page
 * that states none is judged by the time of its record.
 */
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";

import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { openSearch, type ResolvedSearchConfig } from "../../../src/core/search/index.ts";
import { formatFrontmatter } from "../../../src/core/vault.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { makeConfig } from "../../helpers/search-fixtures.ts";
import { makeStoreIndexFixture, type StoreIndexFixture } from "./fixtures/brain-store-index.ts";
import { storeWriter, T0, type Write, type Writer } from "./fixtures/current-text.ts";

const { search } = await openSearch().search();
const { reindexVault } = await openSearch().index();
const { Store } = await openSearch().store();

/** Zero: every search looks at the store at once. */
const CATCH_UP_INTERVAL_ENV = "OPEN_SECOND_BRAIN_STORE_CATCHUP_INTERVAL_MS";

let fx: StoreIndexFixture;
let write: Writer;
let savedInterval: string | undefined;
beforeEach(() => {
  savedInterval = process.env[CATCH_UP_INTERVAL_ENV];
  process.env[CATCH_UP_INTERVAL_ENV] = "0";
  fx = makeStoreIndexFixture("o2b-store-dates-");
  write = storeWriter(fx);
});
afterEach(() => {
  if (savedInterval === undefined) delete process.env[CATCH_UP_INTERVAL_ENV];
  else process.env[CATCH_UP_INTERVAL_ENV] = savedInterval;
  fx.cleanup();
});

const HOUR_MS = 60 * 60 * 1000;

type Fields = Readonly<Record<string, string>>;

const page = (fields: Fields, entry = "tern", text = "terns nest"): Write => ({
  kind: "lane-entry",
  body: { lane: "sources", entry, fields: { title: "Terns", ...fields }, text },
});
const signal = (fields: Fields): Write => ({
  kind: "signal",
  body: {
    id: "sig-t",
    path: "Brain/inbox/sig-t.md",
    staged: false,
    frontmatter: { kind: "brain-signal", id: "sig-t", principle: "terns nest", ...fields },
  },
});
const rule = (fields: Fields): Write => ({
  kind: "preference-set",
  body: { preference: "pref-terns", fields: { principle: "terns nest", ...fields } },
});

const DATE_COLUMNS =
  "authored_at, event_anchor_start_ms, event_anchor_end_ms, event_anchor_source, " +
  "event_time_min, event_time_max";
interface DateRow {
  readonly [column: string]: string | number | null;
}
const NO_DATES: DateRow = {
  authored_at: null,
  event_anchor_start_ms: null,
  event_anchor_end_ms: null,
  event_anchor_source: null,
  event_time_min: null,
  event_time_max: null,
};

/** The date columns of every document of the index, by path. */
async function dateRows(config: ResolvedSearchConfig): Promise<DateRow[]> {
  const index = await Store.open(config, { mode: "read" });
  try {
    return index.rawQuery<DateRow>(`SELECT ${DATE_COLUMNS} FROM documents ORDER BY path`, []);
  } finally {
    await index.close();
  }
}

async function found(
  config: ResolvedSearchConfig,
  window: { readonly since?: string; readonly until?: string } = {},
) {
  const { results, warnings } = await search(config, {
    query: "terns nest",
    limit: 20,
    transportReach: TRANSPORT_REACH.local,
    backgroundBuild: hostReindexStartInput(),
    ...window,
  });
  // The page states its window itself, so leaving it out by it is no news.
  expect(warnings.filter((warning) => warning.startsWith("event-anchor:"))).toEqual([]);
  return results.filter((hit) => hit.content.includes("terns nest"));
}

/** What a page can state, the broken and the open forms included. */
const STATED: ReadonlyArray<readonly [string, Fields]> = [
  ["a day", { authored_at: "2023-05-02", valid_from: "2023-05-02" }],
  ["a time", { authored_at: "2023-05-01T23:30:00Z", valid_from: "2023-05-01T23:30:00Z" }],
  ["a window with both ends", { valid_from: "2023-05-02", valid_until: "2023-06-01" }],
  ["an end alone", { valid_until: "2023-06-01" }],
  ["only when it was written", { authored_at: "2023-05-02" }],
  ["a window that cannot be read", { authored_at: "soon", valid_from: "in May" }],
  ["a date still to come", { authored_at: "2999-01-01", valid_from: "2999-01-01" }],
  ["a date before 1970", { authored_at: "1950-01-01", valid_from: "1950-01-01" }],
];

describe("a page that states a date", () => {
  test.each(STATED)("%s fills the columns its file fills", async (_name, fields) => {
    write(page(fields));
    const config = fx.config();
    await reindexVault(config);
    const [kept, ...more] = await dateRows(config);
    expect(more).toEqual([]);

    const files = makeStoreIndexFixture("o2b-file-dates-");
    try {
      files.writeNote(
        "Notes/tern.md",
        formatFrontmatter({ title: "Terns", ...fields }, "terns nest\n"),
      );
      const ofFiles = makeConfig({ vault: files.vault, dbPath: `${files.parent}/index.sqlite` });
      await reindexVault(ofFiles);
      // A file is read again when it is indexed, a record is not: the store
      // keeps a date no reader takes yet, the files leave it out.
      const stated = kept!["authored_at"] as number | null;
      const taken = stated !== null && stated > 0 && stated * 1000 <= Date.now() ? stated : null;
      expect(await dateRows(ofFiles)).toEqual([{ ...kept!, authored_at: taken }]);
    } finally {
      files.cleanup();
    }
  });

  test.each([
    ["a page", page],
    ["a signal", signal],
  ])("%s is found in its month with its date, and not before", async (_name, of) => {
    write(of({ authored_at: "2023-05-02", valid_from: "2023-05-02" }));
    const config = fx.config();
    await reindexVault(config);
    const [hit, ...more] = await found(config, { since: "2023-05-01", until: "2023-05-31" });
    expect(more).toEqual([]);
    expect(hit?.authoredAt).toBe(Date.UTC(2023, 4, 2) / 1000);
    expect(await found(config, { until: "2023-04-30" })).toEqual([]);
  });

  test("a date still to come is shown once it has come, with no new write", async () => {
    const coming = new Date(Date.now() + HOUR_MS);
    write(page({ authored_at: coming.toISOString(), valid_from: "2023-05-02" }));
    const config = fx.config();
    await reindexVault(config);
    expect((await found(config)).map((hit) => hit.authoredAt)).toEqual([undefined]);
    try {
      setSystemTime(new Date(coming.getTime() + HOUR_MS));
      expect((await found(config)).map((hit) => hit.authoredAt)).toEqual([
        Math.floor(coming.getTime() / 1000),
      ]);
    } finally {
      setSystemTime();
    }
  });

  test("an index brought up in place holds what a rebuild gives", async () => {
    write(page({}, "undated", "terns nest here"));
    const config = fx.config();
    await reindexVault(config);
    for (const [at, [, fields]] of STATED.entries()) write(page(fields, `tern${at}`));
    // A later version of a page takes its new date, and gives up the earlier one.
    write(page({ authored_at: "2023-06-03", valid_from: "2023-06-03" }, "tern0"));
    write(page({}, "tern1"));
    await found(config);
    const inPlace = await dateRows(config);
    expect(inPlace).toHaveLength(STATED.length + 1);
    expect(inPlace.map((row) => row["event_time_min"])).toContain(Date.UTC(2023, 5, 3));
    expect(inPlace.map((row) => row["event_time_min"])).not.toContain(Date.UTC(2023, 4, 1, 23, 30));
    await reindexVault(config);
    expect(await dateRows(config)).toEqual(inPlace);
  });
});

describe("a record judged by its own time", () => {
  test.each([
    ["a page without a date", page({ created_at: "2023-05-02", date: "2023-05-02" })],
    ["a rule, which is kept in parts", rule({ valid_from: "2023-05-02" })],
  ])("%s", async (_name, record) => {
    write(record);
    const config = fx.config();
    await reindexVault(config);
    expect(await dateRows(config)).toEqual([NO_DATES]);
    expect(await found(config, { since: "2023-05-01", until: "2023-05-31" })).toEqual([]);
    const [day] = new Date(T0).toISOString().split("T");
    expect(await found(config, { since: day!, until: day! })).toHaveLength(1);
  });
});
