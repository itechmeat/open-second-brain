/**
 * What a render pass knows about the page an edit was made on, from what
 * the store holds about its render: a render of this release carries
 * `fixed_words`, one of an earlier version (a render record it wrote, or
 * an intent it left and this release recovers) does not, and an edit of
 * such a page is never read: it is kept whole for `o2b view recover`, the
 * page is rendered fresh, and the render report says so in one line.
 * Bytes once kept or refused stay so, whatever renders came since.
 *
 * The earlier render is written here as release 2.6.x wrote it in
 * another language: its words in that language are test data
 * (`fixtures/topic-page-2-6.ts`).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { appendRecord } from "../../../src/core/store/appender.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { VIEW_STRINGS } from "../../../src/core/view/i18n.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { catchUpWhere } from "../../../src/core/store/catch-up.ts";
import { VIEW_RENDER_KIND } from "../../../src/core/view/constants.ts";
import { pageLines } from "../../../src/core/view/corrections.ts";
import { runViewPass, type ViewPassReport } from "../../../src/core/view/render.ts";
import {
  bytesSum,
  lastRender,
  loadBase,
  writeBase,
  writeIntent,
} from "../../../src/core/view/view-records.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { makeMachines, type Machines } from "./fixtures/machines.ts";
import { seedTopicRecord } from "./fixtures/seed.ts";
import { as26 } from "./fixtures/topic-page-2-6.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import * as viewPages from "../../../src/core/view/pages.ts";
import * as viewTopicPageFile from "../../../src/core/view/topic-pages.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

// The functions of the view with the operations of the topics as production fills them.
function isViewInput(record: Parameters<typeof viewPages.isViewInput>[0]): boolean {
  return viewPages.isViewInput(record, VIEW_TOPICS);
}

function topicPages(
  storeId: string,
  fold: Parameters<typeof viewTopicPageFile.topicPages>[1],
  strings: Parameters<typeof viewTopicPageFile.topicPages>[2],
  options?: Parameters<typeof viewTopicPageFile.topicPages>[4],
): ReturnType<typeof viewTopicPageFile.topicPages> {
  return viewTopicPageFile.topicPages(storeId, fold, strings, VIEW_TOPICS, options);
}

const T0 = Date.UTC(2026, 10, 2, 9, 0, 0);
let clock = T0;
const now = () => clock;

let m: Machines;
let a: StoreHandle;
let topic: string;

beforeEach(() => {
  clock = T0;
  m = makeMachines(["dev-a"]);
  a = m.open("dev-a");
  topic = newUlid(T0);
});
afterEach(() => m.cleanup());

function rec(
  kind: string,
  body: Record<string, unknown>,
  opts: { authority?: "human" | "agent" | "model"; agent?: string } = {},
): void {
  clock += 60_000;
  seedTopicRecord(a, clock, kind, topic, body, opts);
}

const PAGE = "topics/brain-store/brain-store.md";
const PARKED =
  "an edit made on a page an earlier version rendered was kept for recovery and not applied; " +
  `o2b view recover ${PAGE} shows it`;
const path = (): string => join(m.view("dev-a"), ...PAGE.split("/"));
const read = (): string => readFileSync(path(), "utf8");

function pass(hooks?: { beforeCapture?: (path: string) => void }): ViewPassReport {
  clock += 1000;
  return runViewPass(a, {
    pulse: VIEW_PULSE,
    board: VIEW_BOARD,
    rules: VIEW_RULES,
    topics: VIEW_TOPICS,
    target: m.view("dev-a"),
    vault: null,
    agent: "t",
    now,
    ...(hooks !== undefined ? { hooks } : {}),
  });
}

/** A page replacement that fails: the page stays as it is on disk. */
const held = {
  beforeCapture: () => {
    throw Object.assign(new Error("the page is held"), { code: "EPERM" });
  },
};

function seed(): void {
  rec(
    "topic-create",
    { title: "Brain store", scope: "project:o2b", goal: "Move machine data out" },
    { authority: "human" },
  );
  rec("milestone", { item: "m1", text: "Ship tests" });
  rec("milestone-done", { milestone: "m1" }, { authority: "model" });
  rec("log-entry", { item: "l1", text: "One file", class: "rejected", reason: "devices churn" });
  claimViewWriter(a, { agent: "t", now });
  pass();
  pass();
}

/** The page's last render record and its base. */
function last() {
  const view = catchUpWhere(a, isViewInput, now);
  const render = lastRender(view, PAGE)!;
  return { render, base: loadBase(a, render)! };
}

/** The page as an earlier version wrote it: each line of this release's render turned by `words`. */
function earlierText(words: (line: string) => string): {
  text: string;
  keys: ReadonlyArray<string | null>;
} {
  const { base } = last();
  return { text: `${pageLines(base.text).map(words).join("\n")}\n`, keys: base.keys };
}

/** A render record an earlier version wrote: no `fixed_words` stamp. */
function earlierRender(words: (line: string) => string): void {
  const { text, keys } = earlierText(words);
  earlierRecord(text, keys);
  writeFileSync(path(), text);
}

/** The render record alone, the page left on disk as it is. */
function earlierRecord(text: string, keys: ReadonlyArray<string | null>): void {
  clock += 1000;
  appendRecord(
    a,
    {
      partition: "shared",
      stream: "log",
      kind: VIEW_RENDER_KIND,
      agent: "t",
      body: {
        page: PAGE,
        topic,
        sum: bytesSum(text),
        base: writeBase(a, PAGE, { text, keys }),
        bytes: Buffer.byteLength(text),
      },
    },
    { now },
  );
}

const shared = (): StoreRecord[] =>
  readPartition(join(m.root("dev-a"), "shared")).flatMap((s) => s.records);
/** Records an edit would write: any human topic record, a view correction or addition. */
const editRecords = (): StoreRecord[] =>
  shared().filter(
    (r) =>
      r.kind === "view-correction" ||
      r.kind === "view-addition" ||
      (typeof r.topic === "string" && r.body["authority"] === "human" && r.kind !== "topic-create"),
  );
const pageReport = (report: ViewPassReport) =>
  report.status === "rendered" ? report.pages.find((p) => p.page === PAGE) : undefined;

describe("what a render record says of its page", () => {
  test("a render of this release carries its fixed words; one of an earlier version does not", () => {
    seed();
    expect(last().render.record.body["fixed_words"]).toBe("en");
    expect(last().base.ownFixedWords).toBe(true);
    earlierRender(as26);
    expect(last().render.record.body["fixed_words"]).toBeUndefined();
    expect(last().base.ownFixedWords).toBe(false);
  });
});

describe("an edit of a page this release rendered", () => {
  test("is read and stored as before", () => {
    seed();
    writeFileSync(path(), read().replace("- [ ] Ship tests", "- [ ] Ship better tests"));
    expect(pageReport(pass())).toMatchObject({ status: "written", ingested: 1 });
    expect(editRecords().map((r) => [r.kind, r.body["text"]])).toEqual([
      ["milestone", "Ship better tests"],
    ]);
  });
});

describe("an edit of a page an earlier version rendered", () => {
  test("in other words: kept for recovery, the store untouched, the page rendered fresh, one report line", () => {
    seed();
    earlierRender(as26);
    writeFileSync(path(), read().replace("One file, parce que", "One file per device, parce que"));
    const report = pass();
    expect(pageReport(report)).toMatchObject({ status: "written", ingested: 0, detail: PARKED });
    expect(editRecords()).toEqual([]);
    expect(read()).toContain("- 2026-11-02, rejected approach: One file, because devices churn");
    expect(read()).not.toContain("per device");
  });

  test("in English words: kept the same way, since nothing proves them", () => {
    seed();
    earlierRender((line) => line);
    writeFileSync(path(), read().replace("- [ ] Ship tests", "- [ ] Ship better tests"));
    expect(pageReport(pass())?.detail).toBe(PARKED);
    expect(editRecords()).toEqual([]);
    expect(read()).toContain("- [ ] Ship tests (looks done, confirm)");
  });

  test("an intent an earlier version left, recovered now, is no render of this release: an edit on it is kept", () => {
    seed();
    const { text, keys } = earlierText(as26);
    // A pass of the earlier version died between writing the page and its record.
    writeIntent(a, {
      page: PAGE,
      topic,
      sum: bytesSum(text),
      base: writeBase(a, PAGE, { text, keys }),
      bytes: Buffer.byteLength(text),
    });
    writeFileSync(path(), text);
    // Recovered, but the page cannot be replaced in this pass.
    expect(pageReport(pass(held))?.status).toBe("busy");
    expect(last().render.record.body["sum"]).toBe(bytesSum(text));
    expect(last().base.ownFixedWords).toBe(false);
    writeFileSync(path(), read().replace("One file, parce que", "One file per device, parce que"));
    expect(pageReport(pass())?.detail).toBe(PARKED);
    expect(editRecords()).toEqual([]);
    expect(read()).toContain("rejected approach: One file, because devices churn");
  });
});

describe("a page of an earlier version this release renders the same", () => {
  test("is vouched for at this release's first render, with no rewrite, and an edit after it is read", () => {
    seed();
    const { text, keys } = earlierText((line) => line);
    expect(read()).toBe(text);
    const mtime = statSync(path()).mtimeMs;
    // The earlier version's render of the same bytes; the file is not touched.
    earlierRecord(text, keys);
    expect(last().base.ownFixedWords).toBe(false);
    expect(pageReport(pass())?.status).toBe("unchanged");
    expect(last().base.ownFixedWords).toBe(true);
    expect(statSync(path()).mtimeMs).toBe(mtime);
    writeFileSync(path(), read().replace("- [ ] Ship tests", "- [ ] Ship better tests"));
    expect(pageReport(pass())).toMatchObject({ status: "written", ingested: 1 });
    expect(editRecords().map((r) => [r.kind, r.body["text"]])).toEqual([
      ["milestone", "Ship better tests"],
    ]);
  });

  test("a translated page is rendered fresh; an edit before that render is kept, one after it is read", () => {
    seed();
    earlierRender(as26);
    writeFileSync(path(), read().replace("One file, parce que", "One file per device, parce que"));
    expect(pageReport(pass())?.detail).toBe(PARKED);
    expect(editRecords()).toEqual([]);
    expect(last().base.ownFixedWords).toBe(true);
    writeFileSync(path(), read().replace("- [ ] Ship tests", "- [ ] Ship better tests"));
    pass();
    expect(editRecords().map((r) => [r.kind, r.body["text"]])).toEqual([
      ["milestone", "Ship better tests"],
    ]);
  });
});

describe("bytes found where no render stood", () => {
  test("are kept for recovery only, and a sync copy of them after later renders is never read", () => {
    seed();
    // A second topic, whose page no render has written yet, holds a file already.
    const second = newUlid(clock + 1);
    const other = (kind: string, body: Record<string, unknown>, authority: "human" | "agent") => {
      clock += 60_000;
      seedTopicRecord(a, clock, kind, second, body, { authority });
    };
    other("topic-create", { title: "Docs", scope: "project:o2b" }, "human");
    other("milestone", { item: "d1", text: "Write the guide" }, "agent");
    const docs = "topics/docs/docs.md";
    const docsPath = join(m.view("dev-a"), ...docs.split("/"));
    const lines = topicPages(a.storeId, foldTopics(shared()), VIEW_STRINGS)
      .find((p) => p.page === docs)!
      .lines.map((l) => l.text);
    const foreign = `${lines.join("\n").replace("- [ ] Write the guide", "- [ ] Write the whole guide")}\n`;
    mkdirSync(dirname(docsPath), { recursive: true });
    writeFileSync(docsPath, foreign);
    pass();
    expect(readFileSync(docsPath, "utf8")).toContain("- [ ] Write the guide");
    // Two later renders of the page.
    other("log-entry", { item: "n1", text: "First note", class: "note" }, "agent");
    pass();
    other("log-entry", { item: "n2", text: "Second note", class: "note" }, "agent");
    pass();
    // A sync tool's conflict copy brings the same bytes back.
    writeFileSync(
      join(dirname(docsPath), "topic.sync-conflict-20261106-120000-ABCDEFG.md"),
      foreign,
    );
    pass();
    expect(editRecords()).toEqual([]);
    expect(readFileSync(docsPath, "utf8")).toContain("- [ ] Write the guide");
    expect(readFileSync(docsPath, "utf8")).toContain("Second note");
  });
});

describe("bytes once kept or refused stay so", () => {
  test("a refused edit stays refused when the page could not be replaced the first time", () => {
    seed();
    writeFileSync(path(), read().replace("Status: Active", "Status: someday"));
    expect(pageReport(pass(held))?.status).toBe("busy");
    expect(read()).toContain("Status: someday");
    const again = pass();
    expect(pageReport(again)?.detail).toContain("the status line names no status");
    expect(read()).toContain("Status: Active");
    expect(read()).not.toContain("someday");
    expect(editRecords()).toEqual([]);
  });

  test("an edit kept for recovery met again after two renders of this release is still kept, never read", () => {
    seed();
    earlierRender(as26);
    const parked = read().replace("One file, parce que", "One file per device, parce que");
    writeFileSync(path(), parked);
    expect(pageReport(pass())?.detail).toBe(PARKED);
    // Two renders of this release since, each with a change of the topic.
    rec("log-entry", { item: "l2", text: "Second note", class: "note" });
    expect(pageReport(pass())?.status).toBe("written");
    rec("log-entry", { item: "l3", text: "Third note", class: "note" });
    expect(pageReport(pass())?.status).toBe("written");
    expect(last().base.ownFixedWords).toBe(true);
    // A sync tool brings the kept bytes back.
    writeFileSync(path(), parked);
    const report = pass();
    expect(pageReport(report)?.detail).toBe(PARKED);
    expect(editRecords()).toEqual([]);
    expect(read()).not.toContain("per device");
    expect(read()).toContain("Third note");
  });
});
