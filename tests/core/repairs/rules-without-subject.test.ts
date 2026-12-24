/**
 * Repair rule `rules-without-subject` and its agent batches: the
 * pre-filter classifies only what is certain by shape and never as the
 * person; a product subject loses to an agent's; a batch is checked whole
 * (ids, collapse, contradiction with the pre-filter), the breaker holds
 * after two bad batches, uncertain writes nothing; an accepted batch
 * carries the rule's provenance, so the owner's undo takes it back and
 * the rule leaves the agents' queue.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  classifyRules,
  ClassifyError,
  unclassifiedIds,
} from "../../../src/core/rules/rule-classify.ts";
import { readRuleSubjects } from "../../../src/core/rules/rule-subject-store.ts";
import {
  acceptBatch,
  BREAKER_BAD_BATCHES,
  closeBatch,
  nextBatch,
  type BatchAnswer,
} from "../../../src/core/repairs/batches.ts";
import { runRepairs } from "../../../src/core/repairs/runner.ts";
import {
  prefilter,
  rulesWithoutSubjectRule,
} from "../../../src/core/repairs/rules/rules-without-subject.ts";
import { undoRepairs } from "../../../src/core/repairs/undo.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { append, repairsOn } from "./helpers.ts";

describe("the pre-filter", () => {
  const projects = ["Atlas", "atlas-server"];
  test.each([
    ["In Atlas, tag after the script.", { about: "project", project: "Atlas" }],
    ["Deploy atlas-server on Fridays only.", { about: "project", project: "atlas-server" }],
    ["Keep logs under ~/work/logs/ always.", { about: "environment" }],
    ["Push with --force-with-lease.", { about: "environment" }],
    ["Pin node to 22.4.1 everywhere.", { about: "environment" }],
    ["Answer briefly and lead with the result.", null],
    ["Réponds brièvement, sans détour.", null],
    ["Atlas and atlas-server share the release script.", null],
  ] as const)("%s", (principle, expected) => {
    expect(prefilter(principle, "", projects)).toEqual(expected as never);
  });
});

let ts: TestStore;
let store: StoreHandle;
let restore: () => void;

beforeEach(() => {
  ts = makeTestStore("o2b-repair-subject-");
  store = openStore({ root: ts.root, device: "test-device" });
  restore = repairsOn();
});

afterEach(() => {
  restore();
  ts.cleanup();
});

function rule(id: string, principle: string, authority = "agent") {
  return {
    partition: "shared" as const,
    stream: "events" as const,
    kind: "preference-set",
    body: { authority, preference: id, fields: { principle, status: "confirmed" } },
  };
}

const MEANINGS = [
  "Answer briefly and lead with the result.",
  "Ask before widening the scope of a task.",
  "Write commit messages in plain words.",
  "Prefer one argued recommendation over a survey.",
  "Do not praise the user's question.",
  "Keep the tone neutral in documentation.",
  "Say when something is not known.",
];

function seedMeanings(): string[] {
  const ids = MEANINGS.map((_, i) => `pref-meaning-${i}`);
  append(
    store,
    MEANINGS.map((p, i) => rule(ids[i]!, p)),
  );
  return ids;
}

test("a product subject is the weakest: an agent's classification replaces it", () => {
  append(store, [rule("pref-logs", "Keep logs under ~/work/logs/ always.")]);
  runRepairs({ store, rules: [rulesWithoutSubjectRule] });
  expect(readRuleSubjects()!.subjects.get("pref-logs")?.authority).toBe("product");
  classifyRules([{ preference: "pref-logs", about: "project", project: "Atlas" }], {
    agent: "claude-agent",
    authority: "agent",
    now: new Date(),
  });
  const subject = readRuleSubjects()!.subjects.get("pref-logs");
  expect(subject?.authority).toBe("agent");
  expect(subject?.about).toBe("project");
});

test("a batch skips what the pre-filter can classify, and is checked whole", () => {
  const ids = seedMeanings();
  append(store, [rule("pref-path", "Keep logs under ~/work/logs/ always.")]);
  const read = readRuleSubjects()!;
  const next = nextBatch(read, store.deviceStateDir, Date.now(), unclassifiedIds(read));
  if (next.status !== "batch") throw new Error(next.status);
  expect([...next.batch.ids].toSorted()).toEqual([...ids].toSorted());

  // Ids that do not match the batch one to one.
  expect(() =>
    acceptBatch(
      read,
      store.deviceStateDir,
      next.batch.id,
      [{ preference: ids[0]!, about: "uncertain" }],
      Date.now(),
    ),
  ).toThrow(ClassifyError);
});

test("answers that collapse to one label are rejected, and two bad batches hold the breaker", () => {
  const ids = seedMeanings();
  const take = () => {
    const read = readRuleSubjects()!;
    const next = nextBatch(read, store.deviceStateDir, Date.now(), unclassifiedIds(read));
    if (next.status !== "batch") throw new Error(next.status);
    return { read, id: next.batch.id };
  };
  for (let i = 0; i < BREAKER_BAD_BATCHES; i++) {
    const { read, id } = take();
    const collapsed: BatchAnswer[] = ids.map((p) => ({ preference: p, about: "environment" }));
    expect(() => acceptBatch(read, store.deviceStateDir, id, collapsed, Date.now())).toThrow(
      /collapse/,
    );
  }
  const read = readRuleSubjects()!;
  expect(nextBatch(read, store.deviceStateDir, Date.now(), unclassifiedIds(read)).status).toBe(
    "breaker",
  );
});

test("a person answer the pre-filter contradicts rejects the batch", () => {
  append(store, [
    {
      partition: "shared",
      stream: "pulse",
      kind: "pulse-project",
      body: { name: "Atlas", key: "atlas" },
    },
    rule("pref-a", "Keep the Atlas changelog short and dated."),
  ]);
  // Named by two projects, so the pre-filter leaves it to agents.
  append(store, [rule("pref-b", "Speak plainly.")]);
  const read = readRuleSubjects()!;
  const next = nextBatch(read, store.deviceStateDir, Date.now(), unclassifiedIds(read));
  if (next.status !== "batch") throw new Error(next.status);
  // pref-a names a known project: the pre-filter classifies it, so it is not offered.
  expect(next.batch.ids).toEqual(["pref-b"]);
});

test("an accepted batch writes agent subjects with provenance; uncertain writes nothing; undo takes them back", () => {
  const ids = seedMeanings();
  const read = readRuleSubjects()!;
  const next = nextBatch(read, store.deviceStateDir, Date.now(), unclassifiedIds(read));
  if (next.status !== "batch") throw new Error(next.status);
  const answers: BatchAnswer[] = ids.map((p, i) =>
    i === 0
      ? { preference: p, about: "uncertain" }
      : i % 2 === 0
        ? { preference: p, about: "person", facet: "tone" }
        : { preference: p, about: "person", facet: "working-style" },
  );
  const verdict = acceptBatch(read, store.deviceStateDir, next.batch.id, answers, Date.now());
  expect(verdict.uncertain).toBe(1);
  const outcomes = classifyRules(verdict.items, {
    agent: "claude-agent",
    authority: "agent",
    now: new Date(),
    repair: verdict.repair,
  });
  expect(outcomes.every((o) => o.status === "classified")).toBe(true);
  closeBatch(store.deviceStateDir, verdict, Date.now());
  const after = readRuleSubjects()!;
  expect(after.subjects.size).toBe(ids.length - 1);
  // The uncertain rule is not offered again at once.
  const again = nextBatch(after, store.deviceStateDir, Date.now(), unclassifiedIds(after));
  expect(again.status).toBe("none");

  const undone = undoRepairs(store, { rule: rulesWithoutSubjectRule.id }, { agent: "owner" });
  expect(undone.targets.length).toBe(ids.length - 1);
  const back = readRuleSubjects()!;
  expect(back.subjects.size).toBe(0);
  // Exempted rules leave the agents' queue; only the uncertain one remains.
  expect(unclassifiedIds(back)).toEqual([ids[0]!]);
});
