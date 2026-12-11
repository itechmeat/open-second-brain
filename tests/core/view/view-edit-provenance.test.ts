/**
 * What a render pass knows about the page an edit was made on, from what
 * the store holds about its render: a render record of this release
 * carries `fixed_words`, one an earlier release wrote does not, and a
 * refused edit keeps its refusal with the bytes it stored.
 *
 * The earlier render is written here as release 2.6.x wrote it with
 * `view.language` set to `ru`: its Russian words are test data
 * (`fixtures/topic-page-2-6.ts`).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { appendRecord } from "../../../src/core/store/appender.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import type { StoreHandle } from "../../../src/core/store/store-open.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { catchUpWhere } from "../../../src/core/view/catch-up.ts";
import { VIEW_RENDER_KIND } from "../../../src/core/view/constants.ts";
import { pageLines } from "../../../src/core/view/corrections.ts";
import { isViewInput } from "../../../src/core/view/pages.ts";
import { runViewPass, type ViewPassReport } from "../../../src/core/view/render.ts";
import { bytesSum, lastRender, loadBase, writeBase } from "../../../src/core/view/view-records.ts";
import { claimViewWriter } from "../../../src/core/view/writer.ts";
import { makeMachines, type Machines } from "./fixtures/machines.ts";
import { seedTopicRecord } from "./fixtures/seed.ts";
import { as26ru } from "./fixtures/topic-page-2-6.ts";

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

const PAGE = "topics/2026-11-02-brain-store/topic.md";
const path = (): string => join(m.view("dev-a"), ...PAGE.split("/"));
const read = (): string => readFileSync(path(), "utf8");

function pass(hooks?: { beforeCapture?: (path: string) => void }): ViewPassReport {
  clock += 1000;
  return runViewPass(a, {
    target: m.view("dev-a"),
    vault: null,
    agent: "t",
    now,
    ...(hooks !== undefined ? { hooks } : {}),
  });
}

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

/**
 * The page as an earlier release rendered it: `words` turns each line of
 * this release's render into the earlier page's line; the render record
 * carries no `fixed_words` stamp, as no earlier release wrote one.
 */
function earlierRender(words: (line: string) => string): void {
  const view = catchUpWhere(a, isViewInput, now);
  const last = lastRender(view, PAGE)!;
  const base = loadBase(a, last)!;
  const text = `${pageLines(base.text).map(words).join("\n")}\n`;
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
        base: writeBase(a, PAGE, { text, keys: base.keys }),
        bytes: Buffer.byteLength(text),
      },
    },
    { now },
  );
  writeFileSync(path(), text);
}

const shared = () => readPartition(join(m.root("dev-a"), "shared")).flatMap((s) => s.records);
const pageReport = (report: ViewPassReport) =>
  report.status === "rendered" ? report.pages.find((p) => p.page === PAGE) : undefined;

describe("an edit of a page an earlier release rendered", () => {
  test("a render of this release carries its fixed words; one of an earlier release does not", () => {
    seed();
    const view = catchUpWhere(a, isViewInput, now);
    expect(lastRender(view, PAGE)!.record.body["fixed_words"]).toBe("en");
    expect(loadBase(a, lastRender(view, PAGE)!)!.ownFixedWords).toBe(true);
    earlierRender(as26ru);
    const after = catchUpWhere(a, isViewInput, now);
    expect(loadBase(a, lastRender(after, PAGE)!)!.ownFixedWords).toBe(false);
  });

  test("in other words: a log line's text and reason are stored clean, and the page turns English", () => {
    seed();
    earlierRender(as26ru);
    writeFileSync(
      path(),
      read().replace(
        "One file, потому что devices churn",
        "One file per device, потому что devices churn",
      ),
    );
    pass();
    const logs = shared()
      .filter((r) => r.kind === "log-entry" && r.body["authority"] === "human")
      .map((r) => [r.body["text"], r.body["reason"]]);
    expect(logs).toEqual([["One file per device", "devices churn"]]);
    // The edited line is kept as typed in this pass's merge; the next pass renders it anew.
    pass();
    expect(read()).toContain(
      "- 2026-11-02, rejected approach: One file per device, because devices churn",
    );
  });

  test("in other words, an item an agent reworded after the render to a part of its old text: refused, kept, nothing stored", () => {
    seed();
    earlierRender(as26ru);
    rec("milestone", { item: "m1", text: "tests" });
    writeFileSync(path(), read().replace("- [ ] Ship tests", "- [ ] Ship better tests"));
    const report = pass();
    expect(pageReport(report)?.detail).toStartWith(
      "an edit was not applied and is kept for o2b view recover: ",
    );
    expect(
      shared().filter((r) => r.kind === "milestone" && r.body["authority"] === "human"),
    ).toEqual([]);
    const items = foldTopics(shared()).topics.get(topic)!.items;
    expect(items.find((i) => i.id === "m1")!.text).toBe("tests");
  });

  test("in English words (an earlier release without view.language): read by this release's words", () => {
    seed();
    earlierRender((line) => line);
    writeFileSync(path(), read().replace("- [ ] Ship tests", "- [ ] Ship better tests"));
    pass();
    const items = foldTopics(shared()).topics.get(topic)!.items;
    expect(items.find((i) => i.id === "m1")!.text).toBe("Ship better tests");
  });
});

describe("a refused edit met again", () => {
  test("stays refused when the page could not be replaced the first time", () => {
    seed();
    writeFileSync(path(), read().replace("Status: Active", "Status: someday"));
    const busy = pass({
      beforeCapture: () => {
        throw Object.assign(new Error("the page is held"), { code: "EPERM" });
      },
    });
    expect(pageReport(busy)?.status).toBe("busy");
    expect(read()).toContain("Status: someday");
    const again = pass();
    expect(pageReport(again)?.detail).toContain("the status line names no status");
    expect(read()).toContain("Status: Active");
    expect(read()).not.toContain("someday");
    expect(
      shared().filter((r) => r.kind === "view-correction" || r.kind === "topic-status"),
    ).toEqual([]);
  });
});
