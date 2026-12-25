/**
 * What a search with a start date says of the notes from before it.
 *
 * The range takes them out of the results, and the last note on a question
 * is often such a note. The answer therefore names the newest three of them
 * beside the results, each with its date and what states it. A note that
 * ended before the start is not named, nor one that another filter of the
 * search leaves out, and the results are what they are without the list.
 */

import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { renameSync, utimesSync } from "node:fs";
import { join } from "node:path";

import { openSearch } from "../../../src/core/search/index.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";

const { indexVault, search } = await openSearch().groups("index", "search");

type Options = Partial<Parameters<typeof search>[1]>;

let vault: string;
let dbPath: string;
let cleanup: () => void;

beforeEach(() => {
  ({ vault, dbPath, cleanup } = createTempVault("before-window"));
});
afterEach(() => cleanup());

/** A note on the price, with the time of its file. */
function note(path: string, front: string, text: string, fileTime: string): void {
  const body = `# About ${path}\n\nThe zeppelin costs ${text}.\n`;
  const abs = writeMd(vault, path, front === "" ? body : `---\n${front}\n---\n\n${body}`);
  utimesSync(abs, new Date(fileTime), new Date(fileTime));
}

const config = (more: Partial<Parameters<typeof makeConfig>[0]> = {}) =>
  makeConfig({ vault, dbPath, maxHops: 0, ...more });

const IN_APRIL = { since: "2026-04-01", until: "2026-04-30" };

async function ask(options: Options = IN_APRIL, settings = config()) {
  return await search(settings, {
    query: "zeppelin",
    limit: 10,
    transportReach: "local",
    backgroundBuild: hostReindexStartInput(),
    ...options,
  });
}

/** The entries of an answer as `path date source`. */
async function listed(options?: Options, settings?: ReturnType<typeof config>) {
  const { beforeWindow } = await ask(options, settings);
  return beforeWindow?.map((n) => `${n.path} ${n.date} ${n.source}`);
}

const LATER = "2026-06-01T00:00:00Z";
const INSIDE = "2026-04-10T00:00:00Z";
const EARLIER = "2026-03-05T06:07:08Z";

test("a note of March is named beside the results of April, with its date", async () => {
  note("april.md", "", "ten", INSIDE);
  note("march.md", "title: Old price", "nine since 2026-03-15", INSIDE);
  note("ended.md", "date: 2026-03-16\nvalid_until: 2026-03-20", "eight", INSIDE);
  await indexVault(config());
  for (const disclosure of ["full", "cards"] as const) {
    const answer = await ask({ ...IN_APRIL, disclosure });
    expect((answer.cards ?? answer.results).map((r) => r.path)).toEqual(["april.md"]);
    expect(answer.total).toBe(1);
    expect(answer.beforeWindow).toEqual([
      { path: "march.md", title: "Old price", date: "2026-03-15", source: "body" },
    ]);
  }
  // It is named as well when nothing stands inside the window.
  expect(await listed({ since: "2026-05-01" })).toEqual([
    `april.md ${INSIDE} file_time`,
    "march.md 2026-03-15 body",
  ]);
});

test("each date comes from what states it, and one inside or after the window names nothing", async () => {
  note("by-date.md", "date: 2026-03-20\ncreated_at: 2026-03-01", "one", LATER);
  note("by-created.md", "created_at: 2026-03-18", "two", LATER);
  note("by-file.md", "", "three", EARLIER);
  note("date-inside.md", "date: 2026-04-05", "four", EARLIER);
  note("edited-later.md", "", "five", LATER);
  await indexVault(config());
  expect(await listed()).toEqual([
    "by-date.md 2026-03-20 date",
    "by-created.md 2026-03-18 created_at",
    `by-file.md ${EARLIER} file_time`,
  ]);
});

test("a note that ended before the start is not named, whatever states its end", async () => {
  note("until.md", "date: 2026-03-01\nvalid_until: 2026-03-20", "one", EARLIER);
  note("range.md", "", "two in 2026-03-01/2026-03-20", EARLIER);
  note("unclear.md", "date: 2026-03-01\nvalid_until: some day", "three", EARLIER);
  note("day.md", "", "four on 2026-03-20", EARLIER);
  await indexVault(config());
  expect(await listed()).toEqual(["day.md 2026-03-20 body"]);
  // An end written since the last run of the index counts as well.
  note("day.md", "valid_until: 2026-03-21", "four on 2026-03-20", EARLIER);
  expect(await listed({ ...IN_APRIL, selfHeal: false })).toBeUndefined();
});

test("a note that began before the start and names no end is a result, not an entry", async () => {
  note("open.md", "valid_from: 2026-03-01", "one", EARLIER);
  await indexVault(config());
  const answer = await ask();
  expect(answer.results.map((r) => r.path)).toEqual(["open.md"]);
  expect("beforeWindow" in answer).toBe(false);
});

test("without a start date there is no list", async () => {
  note("march.md", "", "nine", EARLIER);
  await indexVault(config());
  for (const options of [{}, { until: "2026-02-01" }]) {
    expect("beforeWindow" in (await ask(options))).toBe(false);
  }
});

test("at most three are named, the newest first, and a note once", async () => {
  for (const day of ["02", "06", "04", "03", "05"]) {
    note(`day-${day}.md`, `date: 2026-03-${day}`, "one", EARLIER);
  }
  const long = Array.from({ length: 300 }, (_, i) => `The zeppelin of paragraph ${i}.`);
  note("long.md", "date: 2026-03-09", long.join("\n\n"), EARLIER);
  await indexVault(config());
  expect(await listed()).toEqual([
    "long.md 2026-03-09 date",
    "day-06.md 2026-03-06 date",
    "day-05.md 2026-03-05 date",
  ]);
});

const exclude = (word: string): Options => ({
  structuredQuery: { lex: { include: [], exclude: [word] }, vec: [], hyde: [], intent: null },
});
const property = (key: string, value: string): Options => ({
  properties: new Map([[key, [value]]]),
});

/** Front matter of a note, a search that leaves it out, and one that does not. */
const FILTERS: ReadonlyArray<readonly [name: string, front: string, out: Options, not: Options]> = [
  ["visibility", "visibility: [team]", {}, { visibility: ["team"] }],
  ["reach", "visibility: [private]", { transportReach: "remote" }, { visibility: ["private"] }],
  ["owner", "owner: other-agent", { agentScope: "me" }, { agentScope: "other-agent" }],
  ["project", "project: beta", { scope: { project: "alpha" } }, { scope: { project: "beta" } }],
  ["a property", "topic: other", property("topic", "price"), property("topic", "other")],
  ["a pushed property", "type: report", property("type", "note"), property("type", "report")],
  ["a path", "title: Elsewhere", { pathPrefix: "other/" }, { pathPrefix: "plain/" }],
  ["an excluded word", "title: Reworded", exclude("costs"), exclude("weighs")],
];

test("every other filter of the search holds for the list", async () => {
  for (const [i, [, front]] of FILTERS.entries()) {
    note(`plain/n${i}.md`, front, `pigeon${i}`, EARLIER);
  }
  await indexVault(config());
  const names = async (i: number, options: Options) =>
    (await listed({ ...IN_APRIL, query: `pigeon${i}`, ...options })) ?? [];
  for (const [i, [name, , out, not]] of FILTERS.entries()) {
    expect([name, await names(i, not)]).toEqual([name, [`plain/n${i}.md ${EARLIER} file_time`]]);
    expect([name, await names(i, out)]).toEqual([name, []]);
  }
});

test("a note another one replaced, and one the trust gate refuses, are not named", async () => {
  note("next.md", "date: 2026-04-10", "ten", INSIDE);
  note("replaced.md", 'superseded_by: "[[next]]"', "nine", EARLIER);
  note("refused.md", "status: quarantine", "eight", EARLIER);
  await indexVault(config());
  const refused = [`refused.md ${EARLIER} file_time`];
  expect(await listed(IN_APRIL, config({ searchTrustGateMode: "shadow" }))).toEqual(refused);
  expect(await listed(IN_APRIL, config({ searchTrustGateMode: "enforce" }))).toBeUndefined();
});

test("a page the answer reaches over a link is a result and no entry, and leaves its place", async () => {
  note("april.md", "", "ten, a zeppelin like the one in [[linked.md|this]]", INSIDE);
  // The weakest match scores zero, and nothing is reached from there.
  note("weak.md", "", `eleven. ${"Other words. ".repeat(20)}`, INSIDE);
  note("linked.md", "", "nine", "2026-03-28T12:00:00Z");
  for (const day of [10, 11, 12]) note(`m${day}.md`, `date: 2026-03-${day}`, "eight", LATER);
  const linking = config({ maxHops: 1 });
  await indexVault(linking);
  const answer = await ask(IN_APRIL, linking);
  expect(answer.results.map((r) => `${r.path} ${r.searchType}`)).toEqual([
    "april.md keyword",
    "linked.md link",
    "weak.md keyword",
  ]);
  expect(answer.beforeWindow!.map((n) => n.path)).toEqual(["m12.md", "m11.md", "m10.md"]);
});

test("of four notes filed in one second the newest three are named", async () => {
  for (const ms of ["000", "100", "200", "300"]) {
    note(`f${ms}.md`, `created_at: 2026-03-01T00:00:00.${ms}Z`, "eight", EARLIER);
  }
  await indexVault(config());
  const { beforeWindow } = await ask();
  expect(beforeWindow!.map((n) => n.path)).toEqual(["f300.md", "f200.md", "f100.md"]);
});

test("for a caller on another machine a page with a private region is not named", async () => {
  note("match.md", "date: 2026-03-02", "one. <private>A pigeon.</private>", EARLIER);
  note("date.md", "", "two. <private>On 2026-03-03.</private>", EARLIER);
  note("open.md", "date: 2026-03-04", "three", EARLIER);
  await indexVault(config());
  const open = "open.md 2026-03-04 date";
  expect(await listed()).toEqual([open, "date.md 2026-03-03 body", "match.md 2026-03-02 date"]);
  // A caller that names no reach is treated as one on another machine.
  for (const transportReach of ["remote", undefined] as const) {
    expect(await listed({ ...IN_APRIL, transportReach })).toEqual([open]);
  }
});

test("for a caller on another machine no warning names a page with a private region", async () => {
  // Both leave the results by a date in the text. Moving the range would tell the private one.
  note("date.md", "", "two. <private>On 2026-03-03.</private>", INSIDE);
  note("open.md", "", "three. On 2026-03-04", INSIDE);
  await indexVault(config());
  const named = async (transportReach?: "local" | "remote") => {
    const { warnings } = await ask({ ...IN_APRIL, transportReach });
    return ["date.md", "open.md"].filter((page) => warnings.some((w) => w.includes(page)));
  };
  expect(await named("local")).toEqual(["date.md", "open.md"]);
  expect(await named("remote")).toEqual(["open.md"]);
  expect(await named()).toEqual(["open.md"]);
});

test("a page of the exact-state folder, in an index of an older version, is not named", async () => {
  note("state.md", "", "nine on 2026-03-15", EARLIER);
  note("unclear.md", "valid_until: some day", "eight", EARLIER);
  await indexVault(config());
  const moved = { "state.md": "Brain/state/a.md", "unclear.md": "Brain/state/b.md" };
  expect((await ask()).warnings.join()).toContain("unclear.md");
  const db = new Database(dbPath);
  for (const [from, to] of Object.entries(moved)) {
    renameSync(join(vault, from), writeMd(vault, to, ""));
    db.run("UPDATE documents SET path = ? WHERE path = ?", [to, from]);
  }
  db.close();
  const answer = await ask({ ...IN_APRIL, selfHeal: false });
  expect("beforeWindow" in answer).toBe(false);
  expect(answer.warnings.join()).not.toContain("Brain/state");
});

test("the results and their order are the same with the list and without it", async () => {
  for (const [i, times] of [3, 1, 2].entries()) {
    note(`april-${i}.md`, "", Array(times).fill("zeppelin").join(" "), INSIDE);
    note(`march-${i}.md`, "visibility: [team]", "zeppelin zeppelin", EARLIER);
  }
  await indexVault(config());
  const withList = await ask({ ...IN_APRIL, visibility: ["team"] });
  const without = await ask();
  expect(withList.beforeWindow).toHaveLength(3);
  expect("beforeWindow" in without).toBe(false);
  // The recency in a score moves with the clock between two calls.
  const rows = (answer: typeof without) =>
    answer.results.map(({ path, chunkId, content, keywordScore }) => [
      path,
      chunkId,
      content,
      keywordScore,
    ]);
  expect(rows(without)).toHaveLength(3);
  expect(rows(withList)).toEqual(rows(without));
  expect(withList.total).toBe(without.total);
});

test("an answer with a window is not cached, so the list is always the one of now", async () => {
  note("march.md", "", "nine", EARLIER);
  await indexVault(config());
  const cached = config({ cacheEnabled: true });
  expect(await listed(IN_APRIL, cached)).toEqual([`march.md ${EARLIER} file_time`]);
  note("march.md", "date: 2026-04-03", "nine", EARLIER);
  expect(await listed({ ...IN_APRIL, selfHeal: false }, cached)).toBeUndefined();
});
