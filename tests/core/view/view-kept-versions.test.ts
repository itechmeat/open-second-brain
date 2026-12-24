/**
 * Every version of a page a render pass stores without reading it into
 * records is kept for recovery only: `ingestVersion`, the one function
 * that stores page bytes, marks it `recovery_only`, whoever calls it and
 * for whatever reason, with a base or without one. Such bytes are never
 * read as an edit by a later pass, whatever renders came since.
 *
 * One row per way bytes are kept: stored, marked, and never read when a
 * sync tool brings them back after two later renders. The earlier-version
 * row writes its page as release 2.6.x wrote it in another language (test
 * data).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { appendRecord } from "../../../src/core/store/appender.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { catchUpWhere } from "../../../src/core/store/catch-up.ts";
import { VIEW_RENDER_KIND, VIEW_REPLACED_KIND } from "../../../src/core/view/constants.ts";
import { pageLines } from "../../../src/core/view/corrections.ts";
import { VIEW_STRINGS } from "../../../src/core/view/i18n.ts";
import { openView } from "../../../src/core/view/index.ts";
import { runViewPass } from "../../../src/core/view/render.ts";
import {
  bytesSum,
  ingestVersion,
  lastRender,
  loadBase,
  writeBase,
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

const { listReplacedVersions } = await openView().recover();

const T0 = Date.UTC(2026, 10, 2, 9, 0, 0);
let clock = T0;
const now = () => clock;

let m: Machines;
let a: StoreHandle;
let main: string;
let docs: string;

beforeEach(() => {
  clock = T0;
  m = makeMachines(["dev-a"]);
  a = m.open("dev-a");
  main = newUlid(T0);
  docs = newUlid(T0 + 1);
});
afterEach(() => m.cleanup());

const MAIN = "topics/brain-store/brain-store.md";
const DOCS = "topics/docs/docs.md";
const pathOf = (page: string): string => join(m.view("dev-a"), ...page.split("/"));
const read = (page: string): string => readFileSync(pathOf(page), "utf8");
const copyOf = (page: string): string =>
  join(dirname(pathOf(page)), `${basename(page, ".md")}.sync-conflict-20261106-120000-ABCDEFG.md`);

function rec(topic: string, kind: string, body: Record<string, unknown>, human = false): void {
  clock += 60_000;
  seedTopicRecord(a, clock, kind, topic, body, { authority: human ? "human" : "agent" });
}

function pass(hooks?: { beforeCapture?: (path: string) => void }): void {
  clock += 1000;
  runViewPass(a, {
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

/** The main topic, rendered twice by this release. */
function seedMain(): void {
  rec(main, "topic-create", { title: "Brain store", scope: "project:o2b" }, true);
  rec(main, "milestone", { item: "m1", text: "Ship tests" });
  claimViewWriter(a, { agent: "t", now });
  pass();
  pass();
}

/** The docs topic, which no render has written yet, and the text this release will render for it. */
function docsText(): string {
  rec(docs, "topic-create", { title: "Docs", scope: "project:o2b" }, true);
  rec(docs, "milestone", { item: "d1", text: "Write the guide" });
  const records = readPartition(join(m.root("dev-a"), "shared")).flatMap((s) => s.records);
  const lines = topicPages(a.storeId, foldTopics(records), VIEW_STRINGS)
    .find((p) => p.page === DOCS)!
    .lines.map((l) => l.text);
  return `${lines.join("\n")}\n`;
}

const shared = (): StoreRecord[] =>
  readPartition(join(m.root("dev-a"), "shared")).flatMap((s) => s.records);
/** Records an edit would write: a human topic record, a view correction or addition. */
const editRecords = (): StoreRecord[] =>
  shared().filter(
    (r) =>
      r.kind === "view-correction" ||
      r.kind === "view-addition" ||
      (typeof r.topic === "string" && r.body["authority"] === "human" && r.kind !== "topic-create"),
  );

/** The `recovery_only` mark of the version stored for `text`. */
const markOf = (text: string): unknown =>
  shared().find((r) => r.kind === VIEW_REPLACED_KIND && r.body["sum"] === bytesSum(text))!.body[
    "recovery_only"
  ];

/** What a row kept: the page, the bytes, and the words that must never reach the store or the page. */
interface Kept {
  readonly page: string;
  readonly bytes: string;
  readonly marker: string;
}

const ROWS: ReadonlyArray<readonly [string, () => Kept]> = [
  [
    "foreign: a file at the page's path before its first render",
    () => {
      seedMain();
      const bytes = docsText().replace("Write the guide", "Write the foreign guide");
      mkdirSync(dirname(pathOf(DOCS)), { recursive: true });
      writeFileSync(pathOf(DOCS), bytes);
      pass();
      return { page: DOCS, bytes, marker: "foreign guide" };
    },
  ],
  [
    "conflict-copy with no base: a copy met before the page's first render",
    () => {
      seedMain();
      const bytes = docsText().replace("Write the guide", "Write the copied guide");
      mkdirSync(dirname(pathOf(DOCS)), { recursive: true });
      writeFileSync(copyOf(DOCS), bytes);
      pass();
      return { page: DOCS, bytes, marker: "copied guide" };
    },
  ],
  [
    "edit, refused: a status the view does not name",
    () => {
      seedMain();
      const bytes = read(MAIN).replace("Status: Active", "Status: someday");
      writeFileSync(pathOf(MAIN), bytes);
      pass();
      return { page: MAIN, bytes, marker: "someday" };
    },
  ],
  [
    "edit, kept: a page an earlier version rendered",
    () => {
      seedMain();
      const view = catchUpWhere(a, isViewInput, now);
      const base = loadBase(a, lastRender(view, MAIN)!)!;
      const text = `${pageLines(base.text).map(as26).join("\n")}\n`;
      clock += 1000;
      appendRecord(
        a,
        {
          partition: "shared",
          stream: "log",
          kind: VIEW_RENDER_KIND,
          agent: "t",
          body: {
            page: MAIN,
            topic: main,
            sum: bytesSum(text),
            base: writeBase(a, MAIN, { text, keys: base.keys }),
            bytes: Buffer.byteLength(text),
          },
        },
        { now },
      );
      const bytes = text.replace("Ship tests", "Ship kept tests");
      writeFileSync(pathOf(MAIN), bytes);
      pass();
      return { page: MAIN, bytes, marker: "kept tests" };
    },
  ],
  [
    "conflict-copy, refused: a copy naming no status",
    () => {
      seedMain();
      const bytes = read(MAIN).replace("Status: Active", "Status: copied");
      writeFileSync(copyOf(MAIN), bytes);
      pass();
      return { page: MAIN, bytes, marker: "copied" };
    },
  ],
  [
    "race, refused: an edit naming no status lands while the page is replaced",
    () => {
      seedMain();
      const bytes = read(MAIN).replace("Status: Active", "Status: racing");
      rec(main, "log-entry", { item: "r1", text: "A change to render", class: "note" });
      let landed = false;
      pass({
        beforeCapture: (target) => {
          if (landed) return;
          landed = true;
          writeFileSync(target, bytes);
        },
      });
      expect(landed).toBe(true);
      return { page: MAIN, bytes, marker: "racing" };
    },
  ],
];

describe("every version kept for recovery only", () => {
  for (const [name, keep] of ROWS) {
    test(`${name}: stored, marked, never read after two later renders`, () => {
      const kept = keep();
      const stored = shared().filter(
        (r) => r.kind === VIEW_REPLACED_KIND && r.body["sum"] === bytesSum(kept.bytes),
      );
      expect(stored).toHaveLength(1);
      expect(stored[0]!.body["recovery_only"]).toBe(true);
      // Two later renders of the page.
      const topic = kept.page === DOCS ? docs : main;
      rec(topic, "log-entry", { item: "n1", text: "First later note", class: "note" });
      pass();
      rec(topic, "log-entry", { item: "n2", text: "Second later note", class: "note" });
      pass();
      expect(read(kept.page)).toContain("Second later note");
      // A sync tool brings the kept bytes back.
      writeFileSync(copyOf(kept.page), kept.bytes);
      pass();
      expect(editRecords()).toEqual([]);
      expect(read(kept.page)).not.toContain(kept.marker);
      expect(read(kept.page)).toContain("Second later note");
    });
  }

  test.each([
    ["on the page", (page: string) => pathOf(page)],
    ["as a conflict copy", (page: string) => copyOf(page)],
  ] as const)("met again %s once recover dropped it, it is kept again and not read", (_n, at) => {
    seedMain();
    const bytes = read(MAIN).replace("Status: Active", "Status: copied");
    const kept = () => listReplacedVersions(a, MAIN, now).filter((v) => v.text === bytes).length;
    writeFileSync(copyOf(MAIN), bytes);
    pass();
    expect(kept()).toBe(1);
    clock += 40 * 86_400_000;
    expect(kept()).toBe(0);
    writeFileSync(at(MAIN), bytes);
    pass();
    expect(kept()).toBe(1);
    expect(editRecords()).toEqual([]);
    expect(read(MAIN)).toContain("Status: Active");
  });

  test("the function itself: a version kept is marked, a version read is not", () => {
    seedMain();
    const options = { agent: "t", now, vault: null };
    ingestVersion(a, "board.md", "kept bytes\n", "edit", { kept: true }, options);
    ingestVersion(a, MAIN, "read bytes\n", "edit", { read: [] }, options);
    expect(markOf("kept bytes\n")).toBe(true);
    expect(markOf("read bytes\n")).toBeUndefined();
  });
});
