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
