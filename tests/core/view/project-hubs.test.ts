/**
 * The names of the project hubs (change topics-by-project): one page per
 * project a shared topic names, `hubs/<key>.md`, a name every file system
 * takes; a key Windows reserves takes `-project`; private and personal
 * topics make no hub; the retiring rule knows the shape.
 */
import { expect, test } from "bun:test";

import type { StoreRecord } from "../../../src/core/store/envelope.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { isRetiringPageShape } from "../../../src/core/view/page-path.ts";
import { projectHubPages } from "../../../src/core/view/project-hubs.ts";
import { topicFolders } from "../../../src/core/view/topic-pages.ts";
import { rec, seededRandom, seededUlid } from "../store/fixtures/fold-records.ts";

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
  const shared = [
    create("project:atlas", "One"),
    create("project:atlas", "Two"),
    create("project:con", "Three"),
    create("project:проект", "Четыре"),
    create("personal", "Five"),
  ];
  const secret = create("project:hidden", "Six");
  const fold = foldTopics([...shared, secret], { privateIds: new Set([secret.id]) });
  expect([...projectHubPages(fold)]).toEqual([
    ["atlas", "hubs/atlas.md"],
    ["con", "hubs/con-project.md"],
    ["проект", "hubs/проект.md"],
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

test("two projects never share a hub file, on a file system that ignores case too", () => {
  // The older project keeps its name; a newer one that would collide takes a suffix.
  const older = [at(T0, "project:con-project"), at(T0 + 1, "project:λόγοσ")];
  const newer = [at(T0 + 10, "project:con"), at(T0 + 11, "project:λόγος")];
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
