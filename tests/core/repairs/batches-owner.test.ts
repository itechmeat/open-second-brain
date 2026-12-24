/**
 * The agents' batches of rules without a subject (`batches.ts`): a rule
 * the owner wrote that the pre-filter would file is still offered (the
 * worker leaves the owner's words without a product verdict, so a batch
 * is the only way it gets a subject), its words are never checked, and a
 * batch is closed only once its classification was written.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";

import { unclassifiedIds } from "../../../src/core/rules/rule-classify.ts";
import { readRuleSubjects } from "../../../src/core/rules/rule-subject-store.ts";
import { acceptBatch, closeBatch, nextBatch } from "../../../src/core/repairs/batches.ts";
import { runRepairs } from "../../../src/core/repairs/runner.ts";
import { rulesWithoutSubjectRule } from "../../../src/core/repairs/rules/rules-without-subject.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { append, repairsOn } from "./helpers.ts";

let ts: TestStore;
let store: StoreHandle;
let restore: () => void;

beforeEach(() => {
  ts = makeTestStore("o2b-repair-batches-");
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

test("the owner's rule the pre-filter would file is offered to agents, and its words are not checked", () => {
  append(store, [
    {
      partition: "shared",
      stream: "pulse",
      kind: "pulse-project",
      body: { name: "Atlas", key: "atlas" },
    },
    rule("pref-owner-atlas", "In Atlas I want short answers.", "human"),
  ]);
  runRepairs({ store, rules: [rulesWithoutSubjectRule] });
  const read = readRuleSubjects()!;
  expect(read.subjects.has("pref-owner-atlas")).toBe(false);
  const next = nextBatch(read, store.deviceStateDir, Date.now(), unclassifiedIds(read));
  if (next.status !== "batch") throw new Error(next.status);
  expect(next.batch.ids).toEqual(["pref-owner-atlas"]);
  const verdict = acceptBatch(
    read,
    store.deviceStateDir,
    next.batch.id,
    [{ preference: "pref-owner-atlas", about: "person", facet: "tone" }],
    Date.now(),
  );
  expect(verdict.items).toHaveLength(1);
});

test("an accepted batch stays open until its classification is written", () => {
  append(store, [rule("pref-plain", "Answer briefly and lead with the result.")]);
  const read = readRuleSubjects()!;
  const next = nextBatch(read, store.deviceStateDir, Date.now(), unclassifiedIds(read));
  if (next.status !== "batch") throw new Error(next.status);
  const answers = [{ preference: "pref-plain", about: "uncertain" as const }];
  acceptBatch(read, store.deviceStateDir, next.batch.id, answers, Date.now());
  // The write failed: the same batch can be answered again.
  const again = acceptBatch(read, store.deviceStateDir, next.batch.id, answers, Date.now());
  closeBatch(store.deviceStateDir, again, Date.now());
  expect(() =>
    acceptBatch(read, store.deviceStateDir, next.batch.id, answers, Date.now()),
  ).toThrow();
});
