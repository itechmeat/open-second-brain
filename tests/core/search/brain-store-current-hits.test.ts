/**
 * What a search says about a hit, and what a refresh keeps, follow the text
 * a brain page has now. Once a search has looked at the store, the section
 * and the dates of a hit and the list of the notes from before its range come
 * from no text a later version replaced; and after a refresh or a refused
 * rebuild that kept the notes of a folder it cannot read, the next search
 * leaves no replaced text beside them.
 *
 * Every search here looks at the store at once. Between two looks, a record
 * of which only a part is replaced can still show the replaced part.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";

import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { openSearch, type ResolvedSearchConfig } from "../../../src/core/search/index.ts";
import { denyReads } from "../../helpers/deny-reads.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { makeStoreIndexFixture, type StoreIndexFixture } from "./fixtures/brain-store-index.ts";
import { indexedTexts, storeWriter, type Write, type Writer } from "./fixtures/current-text.ts";

const { indexVault, reindexVault, search, Store } = await openSearch().groups(
  "index",
  "search",
  "store",
);

/** Zero: every search looks at the store at once. */
const CATCH_UP_INTERVAL_ENV = "OPEN_SECOND_BRAIN_STORE_CATCHUP_INTERVAL_MS";

let fx: StoreIndexFixture;
let write: Writer;
let savedInterval: string | undefined;
let restore: (() => void) | null = null;

beforeEach(() => {
  savedInterval = process.env[CATCH_UP_INTERVAL_ENV];
  process.env[CATCH_UP_INTERVAL_ENV] = "0";
  fx = makeStoreIndexFixture("o2b-store-hits-");
  write = storeWriter(fx);
});

afterEach(() => {
  restore?.();
  restore = null;
  if (savedInterval === undefined) delete process.env[CATCH_UP_INTERVAL_ENV];
  else process.env[CATCH_UP_INTERVAL_ENV] = savedInterval;
  fx.cleanup();
});

const page = (text: string, fields: Record<string, unknown> = { title: "Terns" }): Write => ({
  kind: "lane-entry",
  body: { lane: "sources", entry: "tern", fields, text },
});

// A record has one heading, its title, which is taken from its text.
const OLD = "The terns of oldword came late.";
const NEW = "The terns of newword came late.";
const OLD_TIME = Date.UTC(2026, 2, 5);
const NEW_TIME = Date.UTC(2026, 3, 7);
const REPLACED = /oldword/;

const ask = async (config: ResolvedSearchConfig) => {
  const { results } = await search(config, {
    query: "terns",
    details: true,
    transportReach: TRANSPORT_REACH.local,
    backgroundBuild: hostReindexStartInput(),
  });
  return results;
};

describe("the section and the dates of a hit", () => {
  for (const [what, fields] of [
    ["the whole page", { title: "Terns" }],
    ["only its text", { title: undefined }],
  ] as const) {
    for (const cacheEnabled of [false, true]) {
      test(`are those of the current text after a change of ${what}, cache ${cacheEnabled ? "on" : "off"}`, async () => {
        write(page(OLD), undefined, OLD_TIME);
        const base = fx.config();
        const config = { ...base, recall: { ...base.recall, cacheEnabled } };
        await indexVault(config);
        const [before] = await ask(config);
        expect(before!.headingPath).toContain("oldword");
        expect(before!.dates!.filed).toStartWith("2026-03-05");
        write(page(NEW, fields), undefined, NEW_TIME);
        const after = await ask(config);
        expect(JSON.stringify(after)).not.toMatch(REPLACED);
        const hit = after.find((r) => r.content.includes("newword"))!;
        expect(hit.headingPath).toContain("newword");
        expect(hit.dates).toMatchObject({
          filed: expect.stringMatching(/^2026-04-07/),
          filed_source: "record_time",
        });
        if (fields.title !== undefined) expect(after).toHaveLength(1);
      });
    }
  }
});

test("a record of which only the title is replaced shows it nowhere", async () => {
  const goal = "Count the terns of the bay.";
  write(
    { kind: "topic-create", body: { title: OLD, goal, scope: "personal" } },
    undefined,
    OLD_TIME,
  );
  const config = fx.config();
  await indexVault(config);
  const [before] = await ask(config);
  expect(before!.headingPath).toContain("oldword");
  const inApril = () =>
    search(config, {
      query: "terns",
      since: "2026-04-01",
      transportReach: TRANSPORT_REACH.local,
      backgroundBuild: hostReindexStartInput(),
    });
  expect(JSON.stringify((await inApril()).beforeWindow)).toContain("oldword");

  write({ kind: "topic-rename", body: { title: NEW } }, undefined, NEW_TIME);
  const after = await ask(config);
  expect(JSON.stringify(after)).not.toMatch(REPLACED);
  // The record stays for its goal, which nothing replaced.
  const kept = after.find((r) => r.path === before!.path)!;
  expect(kept.content).toContain(goal);
  expect(after.some((r) => r.headingPath?.includes("newword"))).toBe(true);
  const dated = await inApril();
  expect(dated.beforeWindow?.map((n) => n.path)).toEqual([before!.path]);
  expect(JSON.stringify([dated.beforeWindow, dated.results])).not.toMatch(REPLACED);
});

describe("while a folder of the vault cannot be read", () => {
  const NOTE = "Projects/one.md";

  /** The paths of the notes in the index, and the texts of the store records. */
  const held = async (config: ResolvedSearchConfig) => {
    const store = await Store.open(config, { mode: "read" });
    try {
      const notes = [...store.listDocuments().keys()].filter((p) => !p.startsWith(".brain-store/"));
      return { notes, texts: [...(await indexedTexts(config)).values()].join("\n") };
    } finally {
      await store.close();
    }
  };

  for (const denied of ["Projects", ""]) {
    const where = denied === "" ? "the whole vault" : "a folder";
    for (const force of [false, true])
      test(`a ${force ? "forced run" : "refresh"} keeps the notes of ${where}, and after the next search no replaced text`, async () => {
        fx.writeNote(NOTE, "# One\n\nA lantern.\n");
        write(page(OLD));
        const config = fx.config();
        await indexVault(config);
        await ask(config);
        expect((await held(config)).texts).toContain("oldword");
        write(page(NEW));
        // Listing alone fails: a vault that cannot be examined stops every search.
        restore = denyReads([join(fx.vault, denied)], "EACCES", ["readdirSync"]);
        const stats = await indexVault(config, { force });
        expect(stats.unread?.map((u) => [u.path, u.kept])).toEqual([[denied || ".", 1]]);
        expect(JSON.stringify(await ask(config))).not.toMatch(REPLACED);
        const { notes, texts } = await held(config);
        expect(notes).toEqual([NOTE]);
        expect(texts).toContain("newword");
        expect(texts).not.toMatch(REPLACED);
      });
  }

  test("a refused rebuild leaves an index whose next search holds no replaced text", async () => {
    fx.writeNote(NOTE, "# One\n\nA lantern.\n");
    write(page(OLD));
    const config = fx.config();
    await indexVault(config);
    await ask(config);
    write(page(NEW));
    restore = denyReads([join(fx.vault, "Projects")]);
    await expect(reindexVault(config)).rejects.toMatchObject({ code: "INDEX_SOURCE_UNREADABLE" });
    expect(JSON.stringify(await ask(config))).not.toMatch(REPLACED);
    const { notes, texts } = await held(config);
    expect(notes).toEqual([NOTE]);
    expect(texts).toContain("newword");
    expect(texts).not.toMatch(REPLACED);
  });
});
