/**
 * The topic fold reads the two repair kinds of change topics-by-project:
 * `topic-project` gives a personal topic the project its records name, and
 * `topic-dormant` makes a quiet active topic read as dormant until a topic
 * record comes after it. Neither holds over the owner, an undo voids
 * either, and a malformed one is listed, never applied. The named-topic
 * lookup an agent's note uses reads the same fold.
 */
import { describe, expect, test } from "bun:test";

import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { planTopics, smallTopicPairs } from "../../../src/core/topics/plan.ts";
import { emptyTopicVerdicts } from "../../../src/core/topics/verdicts.ts";
import {
  callerTopicScope,
  findNamedTopic,
  namedTopicRefusal,
  openTopicsOf,
} from "../../../src/core/topics/note-topic.ts";
import { rec, seededRandom, seededUlid } from "../store/fixtures/fold-records.ts";

const T0 = Date.UTC(2026, 10, 1, 9, 0, 0);
const DAY = 86_400_000;
const ids = seededRandom(17);
const TOPIC = seededUlid(ids, T0);
const OTHER = seededUlid(ids, T0 + 1);
const NOTE = seededUlid(ids, T0 + 2);

function at(
  physical: number,
  kind: string,
  body: Record<string, unknown>,
  opts: { topic?: string; authority?: string } = {},
): StoreRecord {
  return rec({
    physical,
    kind,
    topic: opts.topic ?? TOPIC,
    agent: "agent-1",
    device: "dev-a",
    body: { authority: opts.authority ?? "agent", ...body },
  });
}

const PROVENANCE = {
  rule: "topics-by-project",
  version: "2.6.3",
  run: "r1",
  key: "k",
  target: "topic-dormant:x",
};
const create = (
  opts: { authority?: string; scope?: string; topic?: string; title?: string } = {},
) =>
  at(
    T0,
    "topic-create",
    { title: opts.title ?? "Release checklist", scope: opts.scope ?? "personal" },
    { authority: opts.authority ?? "model", ...(opts.topic ? { topic: opts.topic } : {}) },
  );
const project = (physical: number, key: string, topic = TOPIC) =>
  at(
    physical,
    "topic-project",
    { project: key, repair: PROVENANCE },
    { authority: "product", topic },
  );
const dormant = (physical: number, topic = TOPIC) =>
  at(
    physical,
    "topic-dormant",
    { quiet_since: "2026-11-01", repair: PROVENANCE },
    { authority: "product", topic },
  );

/** A record `at` with the clock counter `counter`. */
function atClock(
  physical: number,
  counter: number,
  kind: string,
  body: Record<string, unknown>,
  authority = "agent",
): StoreRecord {
  return rec({
    physical,
    counter,
    kind,
    topic: TOPIC,
    agent: "agent-1",
    device: "dev-a",
    body: { authority, ...body },
  });
}

/** A dormant mark at `physical.counter` that saw activity up to clock `seen`. */
const seenMark = (physical: number, counter: number, seen?: string) =>
  atClock(
    physical,
    counter,
    "topic-dormant",
    {
      quiet_since: "2026-11-01",
      repair: PROVENANCE,
      ...(seen !== undefined ? { seen } : {}),
    },
    "product",
  );

describe("a dormant topic wakes by the full clock and by what the repair saw", () => {
  test("a record of the same millisecond but a later counter wakes it; an earlier one does not", () => {
    const T = T0 + 40 * DAY;
    const later = foldTopics([create(), seenMark(T, 0), atClock(T, 1, "assign", { record: NOTE })]);
    expect(later.topics.get(TOPIC)!.status).toBe("active");
    const earlier = foldTopics([
      create(),
      atClock(T, 0, "assign", { record: NOTE }),
      seenMark(T, 1),
    ]);
    expect(earlier.topics.get(TOPIC)!.status).toBe("dormant");
  });

  test("a record newer than the activity the repair saw wakes it, though written before the mark", () => {
    const seen = `${T0}.0`;
    const between = foldTopics([
      create(),
      at(T0 + 40 * DAY, "assign", { record: NOTE }),
      seenMark(T0 + 41 * DAY, 0, seen),
    ]);
    expect(between.topics.get(TOPIC)!.status).toBe("active");
    // Nothing after what it saw: the topic stays dormant.
    const quiet = foldTopics([create(), seenMark(T0 + 41 * DAY, 0, seen)]);
    expect(quiet.topics.get(TOPIC)!.status).toBe("dormant");
  });

  test("a mark whose seen clock is no clock is listed, never applied", () => {
    const bad = seenMark(T0 + 41 * DAY, 0, "yesterday");
    const fold = foldTopics([create(), bad]);
    expect(fold.topics.get(TOPIC)!.status).toBe("active");
    expect(fold.rejected.map((r) => r.id)).toEqual([bad.id]);
  });
});

describe("topic repair records in the fold", () => {
  test("a topic-project gives a personal topic its project; never over the owner's create", () => {
    const fold = foldTopics([create(), project(T0 + DAY, "atlas")]);
    expect(fold.topics.get(TOPIC)!.scope).toBe("project:atlas");
    const owner = foldTopics([create({ authority: "human" }), project(T0 + DAY, "atlas")]);
    expect(owner.topics.get(TOPIC)!.scope).toBe("personal");
    const scoped = foldTopics([create({ scope: "project:other" }), project(T0 + DAY, "atlas")]);
    expect(scoped.topics.get(TOPIC)!.scope).toBe("project:other");
  });

  test("a dormant topic wakes when any topic record of it comes later", () => {
    const quiet = foldTopics([create(), dormant(T0 + 40 * DAY)]);
    expect(quiet.topics.get(TOPIC)!.status).toBe("dormant");
    const woken = foldTopics([
      create(),
      dormant(T0 + 40 * DAY),
      at(T0 + 41 * DAY, "assign", { record: NOTE }),
    ]);
    expect(woken.topics.get(TOPIC)!.status).toBe("active");
    expect(woken.topics.get(TOPIC)!.updatedAt).toBe(T0 + 41 * DAY);
    // The dormant mark itself is no activity.
    expect(quiet.topics.get(TOPIC)!.updatedAt).toBe(T0);
  });

  test("dormant never holds over a status the owner set, nor over a status that is not active", () => {
    const owner = foldTopics([
      create(),
      at(T0 + 1000, "topic-status", { status: "active" }, { authority: "human" }),
      dormant(T0 + 40 * DAY),
    ]);
    expect(owner.topics.get(TOPIC)!.status).toBe("active");
    const waiting = foldTopics([
      create(),
      at(T0 + 1000, "topic-status", { status: "waiting" }),
      dormant(T0 + 40 * DAY),
    ]);
    expect(waiting.topics.get(TOPIC)!.status).toBe("waiting");
  });

  test("an undo voids a repair record, and a malformed one is listed and not applied", () => {
    const mark = dormant(T0 + 40 * DAY);
    const scope = project(T0 + 40 * DAY, "atlas");
    const undone = foldTopics([
      create(),
      mark,
      scope,
      at(T0 + 41 * DAY, "undo", { record: mark.id }, { authority: "human" }),
      at(T0 + 41 * DAY + 1, "undo", { record: scope.id }, { authority: "human" }),
    ]);
    // The undo is a topic record, so the topic has news anyway; the scope is personal again.
    expect(undone.topics.get(TOPIC)!.status).toBe("active");
    expect(undone.topics.get(TOPIC)!.scope).toBe("personal");
    expect(undone.voided.has(mark.id)).toBe(true);

    const wrongAuthority = at(T0 + DAY, "topic-project", { project: "atlas", repair: PROVENANCE });
    const noProvenance = at(T0 + DAY, "topic-dormant", {}, { authority: "product" });
    const badKey = project(T0 + DAY, "Not A Key");
    // A mark with no day, a day that is no date, provenance an undo cannot select.
    const noDay = at(
      T0 + 40 * DAY,
      "topic-dormant",
      { repair: PROVENANCE },
      { authority: "product" },
    );
    const badDay = at(
      T0 + 40 * DAY,
      "topic-dormant",
      { quiet_since: "yesterday", repair: PROVENANCE },
      { authority: "product" },
    );
    const emptyRepair = at(
      T0 + 40 * DAY,
      "topic-dormant",
      { quiet_since: "2026-11-01", repair: {} },
      { authority: "product" },
    );
    const malformed = [wrongAuthority, noProvenance, badKey, noDay, badDay, emptyRepair];
    const fold = foldTopics([create(), ...malformed]);
    expect(fold.topics.get(TOPIC)!.scope).toBe("personal");
    expect(fold.topics.get(TOPIC)!.status).toBe("active");
    expect(fold.rejected.map((r) => r.id).toSorted()).toEqual(
      malformed.map((r) => r.id).toSorted(),
    );
  });
});

describe("a topic an agent names", () => {
  const fold = foldTopics([
    create({ scope: "project:atlas", title: "Sync engine rewrite" }),
    create({ scope: "project:atlas", title: "Docs site", topic: OTHER }),
    at(T0 + DAY, "topic-status", { status: "done" }, { topic: OTHER }),
  ]);

  test("by title, slug or id, inside the caller's own scope only; done topics are not open", () => {
    const scope = callerTopicScope("atlas");
    expect(findNamedTopic(fold, scope, "Sync engine rewrite").found?.id).toBe(TOPIC);
    expect(findNamedTopic(fold, scope, "sync-engine-rewrite").found?.id).toBe(TOPIC);
    expect(findNamedTopic(fold, scope, TOPIC.toLowerCase()).found?.id).toBe(TOPIC);
    expect(findNamedTopic(fold, callerTopicScope("other"), "Sync engine rewrite").found).toBeNull();
    expect(findNamedTopic(fold, scope, "Docs site").found).toBeNull();
    expect(openTopicsOf(fold, scope).map((t) => t.id)).toEqual([TOPIC]);
    expect(callerTopicScope(null)).toBe("personal");
  });

  test("an unknown name is refused with the scope's open topics listed, and creates nothing", () => {
    const scope = callerTopicScope("atlas");
    const result = findNamedTopic(fold, scope, "Brand new feature");
    expect(result.found).toBeNull();
    if (result.found !== null) return;
    const text = namedTopicRefusal("Brand new feature", scope, result, fold);
    expect(text).toContain("names no open topic of project atlas");
    expect(text).toContain("sync-engine-rewrite (Sync engine rewrite)");
    expect(text).not.toContain("Docs site");
    expect(text).toContain("A name never creates a topic");
  });
});

describe("two open topics of one title", () => {
  const ids3 = seededRandom(43);
  const FIRST = seededUlid(ids3, T0 + 20);
  const SECOND = seededUlid(ids3, T0 + 21);
  const UNTITLED = seededUlid(ids3, T0 + 22);
  const PRIV_A = seededUlid(ids3, T0 + 23);
  const PRIV_B = seededUlid(ids3, T0 + 24);
  const records = [
    create({ scope: "project:atlas", title: "Sync engine", topic: FIRST }),
    create({ scope: "project:atlas", title: "Sync engine", topic: SECOND }),
    create({ scope: "project:atlas", title: "Untitled", topic: UNTITLED }),
    create({ scope: "personal", title: "Tax notes", topic: PRIV_A }),
    create({ scope: "personal", title: "Tax notes", topic: PRIV_B }),
  ];
  const fold = foldTopics(records, { privateIds: new Set(records.slice(3).map((r) => r.id)) });

  test("the title is ambiguous, each page name names its own topic, no letters name none", () => {
    const scope = callerTopicScope("atlas");
    const title = findNamedTopic(fold, scope, "Sync engine");
    expect(title.found).toBeNull();
    if (title.found !== null) return;
    expect(title.reason).toBe("ambiguous");
    const text = namedTopicRefusal("Sync engine", scope, title, fold);
    const names = [...text.matchAll(/(sync-engine[^ ]*) \(Sync engine\)/g)].map((m) => m[1]!);
    expect(names.length).toBe(2);
    expect(new Set(names.map((n) => findNamedTopic(fold, scope, n).found?.id))).toEqual(
      new Set([FIRST, SECOND]),
    );
    const none = findNamedTopic(fold, scope, "---");
    expect(none.found).toBeNull();
    if (none.found === null) expect(none.reason).toBe("unknown");
  });

  test("two private topics of one title are listed apart", () => {
    const result = findNamedTopic(fold, "personal", "nothing like it");
    if (result.found !== null) throw new Error("expected a refusal");
    const text = namedTopicRefusal("nothing like it", "personal", result, fold);
    expect(text).toContain(PRIV_A);
    expect(text).toContain(PRIV_B);
  });

  test("a twin past the listed ones still gives the listed one its id", () => {
    const crowd = seededRandom(47);
    const many = Array.from({ length: 21 }, (_, i) =>
      create({
        scope: "personal",
        title: i === 0 || i === 20 ? "Tax notes" : `Topic ${i}`,
        topic: seededUlid(crowd, T0 + 100 + i),
      }),
    );
    const crowded = foldTopics(many, { privateIds: new Set(many.map((r) => r.id)) });
    const result = findNamedTopic(crowded, "personal", "tax-notes");
    if (result.found !== null) throw new Error("expected a refusal");
    expect(result.reason).toBe("ambiguous");
    const text = namedTopicRefusal("tax-notes", "personal", result, crowded);
    const listed = result.open.slice(0, 20).filter((t) => t.title === "Tax notes");
    expect(listed.length).toBe(1);
    expect(text).toContain(listed[0]!.id);
    // The id it lists names that topic alone.
    expect(findNamedTopic(crowded, "personal", listed[0]!.id).found?.id).toBe(listed[0]!.id);
  });
});

describe("small topics of one project that may be one", () => {
  const ids2 = seededRandom(31);
  const A = seededUlid(ids2, T0 + 10);
  const B = seededUlid(ids2, T0 + 11);
  const C = seededUlid(ids2, T0 + 12);
  const assigns = (topic: string, n: number): StoreRecord[] =>
    Array.from({ length: n }, (_, i) =>
      at(T0 + 100 + i, "assign", { record: seededUlid(ids2, T0 + 200 + i) }, { topic }),
    );

  test("a dormant small topic and a like one of its project are a pair; nothing merges", () => {
    const records = [
      create({ topic: A, scope: "project:atlas", title: "Release checklist steps" }),
      create({ topic: B, scope: "project:atlas", title: "Release checklist for tags" }),
      create({ topic: C, scope: "project:beta", title: "Release checklist steps" }),
      ...assigns(A, 2),
      ...assigns(B, 1),
      dormant(T0 + 40 * DAY, A),
    ];
    const fold = foldTopics(records);
    expect(smallTopicPairs(fold, 0.2).map((p) => [p.a, p.b])).toEqual([
      [A, B].toSorted() as [string, string],
    ]);
    expect(fold.topics.get(A)!.mergedInto).toBeNull();
    // Two active topics are the active rule's, never this one's.
    expect(
      smallTopicPairs(foldTopics(records.filter((r) => r.kind !== "topic-dormant")), 0.2),
    ).toEqual([]);
    // A topic holding more than a few records is not small.
    expect(smallTopicPairs(foldTopics([...records, ...assigns(B, 6)]), 0.2)).toEqual([]);
  });

  test("a same answer on a dormant pair becomes a merge proposal; a closed or moved topic none", () => {
    const records = [
      create({ topic: A, scope: "project:atlas", title: "Release checklist steps" }),
      create({ topic: B, scope: "project:atlas", title: "Release checklist for tags" }),
      ...assigns(A, 2),
      ...assigns(B, 1),
      dormant(T0 + 40 * DAY, A),
    ];
    const settings = {
      minRecords: 5,
      minSessions: 2,
      quietDays: 30,
      minNotes: 1,
      minNoteSessions: 1,
      minNoteDays: 1,
    };
    const verdicts = {
      ...emptyTopicVerdicts(),
      sameTopics: [
        { a: A, b: B, option: "same", verdict: { model: "m", p: 0.9, threshold: 0.5, at: "x" } },
      ],
    } as unknown as Parameters<typeof planTopics>[4];
    const merges = (rs: StoreRecord[]) =>
      planTopics(foldTopics(rs), [], settings, T0 + 41 * DAY, verdicts).merges.map((m) => [
        ...m.topics,
      ]);
    expect(merges(records)).toEqual([[A, B]]);
    const closed = at(T0 + 41 * DAY, "topic-status", { status: "done" }, { topic: B });
    expect(merges([...records, closed])).toEqual([]);
    const moved = create({ topic: B, scope: "project:beta", title: "Release checklist for tags" });
    expect(merges([...records.filter((r) => r.topic !== B), moved, ...assigns(B, 1)])).toEqual([]);
  });
});
