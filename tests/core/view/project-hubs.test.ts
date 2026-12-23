/**
 * The names of the project hubs (change topics-by-project): one page per
 * project a shared topic names, `hubs/<key>.md`, a name every file system
 * takes; a key Windows reserves takes `-project`; private and personal
 * topics make no hub; the retiring rule knows the shape.
 */
import { expect, test } from "bun:test";

import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { isRetiringPageShape } from "../../../src/core/paths/index.ts";
import { VIEW_STRINGS } from "../../../src/core/view/i18n.ts";
import {
  codePointsWhere,
  OUTSIDE_LATIN_LETTER,
  wordsOutsideLatin,
} from "../../helpers/unicode-samples.ts";
import { rec, seededRandom, seededUlid } from "../store/fixtures/fold-records.ts";
import { topicFolders } from "../../helpers/view-topics.ts";
import * as viewHubs from "../../../src/core/view/project-hubs.ts";
import { VIEW_TOPICS } from "../../helpers/view-ports.ts";

// The functions of the view with the operations of the topics as production fills them.
function projectHubPages(
  fold: Parameters<typeof viewHubs.projectHubPages>[0],
): ReturnType<typeof viewHubs.projectHubPages> {
  return viewHubs.projectHubPages(fold, VIEW_TOPICS);
}

function projectHubPagesOf(
  input: Omit<Parameters<typeof viewHubs.projectHubPagesOf>[0], "topics">,
): ReturnType<typeof viewHubs.projectHubPagesOf> {
  return viewHubs.projectHubPagesOf({ ...input, topics: VIEW_TOPICS });
}

const T0 = Date.UTC(2026, 10, 1);
const ids = seededRandom(23);

function create(scope: string, title: string): StoreRecord {
  const id = seededUlid(ids, T0);
  return rec({
    physical: T0,
    kind: "topic-create",
    topic: id,
    agent: "a",
    device: "d",
    body: { authority: "agent", title, scope },
  });
}

test("one hub per project a shared topic names, with names safe on every file system", () => {
  // A project key of lowercase letters outside the Latin script keeps them in its file name.
  const outsideLatin = wordsOutsideLatin(1, 7, "lower")[0]!;
  const shared = [
    create("project:atlas", "One"),
    create("project:atlas", "Two"),
    create("project:con", "Three"),
    create(`project:${outsideLatin}`, "Four"),
    create("personal", "Five"),
  ];
  const secret = create("project:hidden", "Six");
  const fold = foldTopics([...shared, secret], { privateIds: new Set([secret.id]) });
  expect([...projectHubPages(fold)]).toEqual([
    ["atlas", "hubs/atlas.md"],
    ["con", "hubs/con-project.md"],
    [outsideLatin, `hubs/${outsideLatin}.md`],
  ]);
  for (const page of projectHubPages(fold).values()) expect(isRetiringPageShape(page)).toBe(true);
  expect(isRetiringPageShape("hubs/con.md")).toBe(false);
  expect(isRetiringPageShape("hubs/a b.md")).toBe(false);
  expect(isRetiringPageShape("hubs/x/y.md")).toBe(false);
});

/** A topic of `scope` made at `physical`. */
function at(physical: number, scope: string, title = `Topic of ${scope}`): StoreRecord {
  return rec({
    physical,
    kind: "topic-create",
    topic: seededUlid(ids, physical),
    agent: "a",
    device: "d",
    body: { authority: "agent", title, scope },
  });
}

/**
 * Two different lowercase letters outside the Latin script that share one
 * uppercase form: a file system that ignores case holds two keys that
 * differ only in them as one name.
 */
function lowercaseLettersOfOneUpper(): readonly [string, string] {
  const [letter] = codePointsWhere((ch) => {
    if (!/\p{Ll}/u.test(ch) || !OUTSIDE_LATIN_LETTER.test(ch)) return false;
    const upper = ch.toUpperCase();
    const other = upper.toLowerCase();
    return (
      [...upper].length === 1 &&
      [...other].length === 1 &&
      other !== ch &&
      /\p{Ll}/u.test(other) &&
      OUTSIDE_LATIN_LETTER.test(other)
    );
  }, 1);
  return [letter!, letter!.toUpperCase().toLowerCase()];
}

test("two projects never share a hub file, on a file system that ignores case too", () => {
  // The older project keeps its name; a newer one that would collide takes a suffix.
  const [one, other] = lowercaseLettersOfOneUpper();
  const stem = wordsOutsideLatin(1, 3, "lower")[0]!;
  const older = [at(T0, "project:con-project"), at(T0 + 1, `project:${stem}${other}`)];
  const newer = [at(T0 + 10, "project:con"), at(T0 + 11, `project:${stem}${one}`)];
  const before = projectHubPages(foldTopics(older));
  const hubs = projectHubPages(foldTopics([...older, ...newer]));
  expect(hubs.size).toBe(4);
  const blind = [...hubs.values()].map((p) => p.toUpperCase().toLowerCase());
  expect(new Set(blind).size).toBe(4);
  for (const [key, page] of before) expect(hubs.get(key)).toBe(page);
  for (const page of hubs.values()) {
    expect(isRetiringPageShape(page)).toBe(true);
    expect(Buffer.byteLength(page.split("/")[1]!)).toBeLessThanOrEqual(255);
  }
});

test("no topic page shares a file name with a hub or the hubs folder", () => {
  const named = at(T0, "project:atlas", "Atlas");
  const hubsTitle = at(T0 + 1, "project:beta", "Hubs");
  const fold = foldTopics([named, hubsTitle]);
  const folders = topicFolders(fold);
  const hubStems = [...projectHubPages(fold).values()].map((p) => p.split("/")[1]!.slice(0, -3));
  expect(hubStems).toEqual(["atlas", "beta"]);
  const topicStems = [...folders.values()].map((f) => f.split("/").at(-1)!);
  for (const stem of topicStems) {
    expect(hubStems).not.toContain(stem);
    expect(stem).not.toBe("hubs");
  }
});

/** A status record of `topic` at `physical`. */
const status = (topic: StoreRecord, physical: number, value: string): StoreRecord =>
  rec({
    physical,
    kind: "topic-status",
    topic: topic.topic!,
    agent: "a",
    device: "d",
    body: { authority: "agent", status: value },
  });

test("the six weeks of a done or closed topic count from its closure, not from a later rename", () => {
  const DAY = 86_400_000;
  const now = T0 + 120 * DAY;
  const old = at(T0 + 1, "project:atlas", "Closed long ago");
  const recent = at(T0 + 2, "project:atlas", "Closed lately");
  const records = [
    old,
    recent,
    status(old, now - 60 * DAY, "closed"),
    // Renamed today, sixty days after it was closed.
    rec({
      physical: now - DAY,
      kind: "topic-rename",
      topic: old.topic!,
      agent: "a",
      device: "d",
      body: { authority: "agent", title: "Closed long ago, renamed" },
    }),
    status(recent, now - 10 * DAY, "done"),
  ];
  const fold = foldTopics(records);
  const hubs = projectHubPages(fold);
  const [page] = projectHubPagesOf({
    storeId: "store",
    fold,
    folders: topicFolders(fold),
    hubs,
    entries: [],
    decisionTopic: new Map(),
    topicWeeks: new Map(),
    strings: VIEW_STRINGS,
    now,
  });
  const text = page!.lines.map((l) => l.text).join("\n");
  expect(text).toContain("Closed lately");
  expect(text).not.toContain("Closed long ago");
});

test("a project that keys to nothing gives no hub, and its topic keeps its page", () => {
  const odd = at(T0 + 3, "project:/../", "Odd scope");
  const fine = at(T0 + 4, "project:atlas", "Fine scope");
  const fold = foldTopics([odd, fine]);
  expect([...projectHubPages(fold)]).toEqual([["atlas", "hubs/atlas.md"]]);
  const folders = topicFolders(fold);
  expect(folders.get(odd.topic!)).toBe("topics/odd-scope");
});
