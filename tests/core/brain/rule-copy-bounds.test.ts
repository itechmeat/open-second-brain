/**
 * The content-free records that carry a rule's state or subject to
 * `shared` never count as the version the pages show, and never stand
 * against a record that beat the record they copy:
 *
 *  - a state copy is no shown version of a rule, voided or not, so a
 *    rule only `private` holds keeps its subjects in `private`;
 *  - a rule only `private` holds now, which reuses the id of a rule
 *    forgotten in `private`, is no rule the pages show;
 *  - a subject copy stands right after the subject it copies, so a
 *    classification at the same clock that beat its original beats it.
 */
import { expect, test } from "bun:test";

import { subjectPlacement } from "../../../src/core/rules/rule-subject-place.ts";
import { foldRuleSubjects } from "../../../src/core/rules/rule-subject.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { authored, rec } from "../store/fixtures/fold-records.ts";

const T = Date.UTC(2026, 11, 1, 12, 0, 0);
const REPAIR = { version: "2.6.4", run: "r1", key: "k1" };

const set = (physical: number, fields: Record<string, unknown>, device = "dev-a") =>
  rec({
    device,
    physical,
    kind: "preference-set",
    body: authored("agent", { preference: "p1", fields }),
  });

const subject = (device: string, physical: number, facet: string) =>
  rec({
    device,
    physical,
    kind: "rule-subject",
    body: authored("agent", { preference: "p1", about: "person", facet }),
  });

test("a voided state copy is no shown version of a rule only private holds", () => {
  const original = set(T, { principle: "Back up nightly.", status: "confirmed" });
  const copy = rec({
    physical: T + 10,
    kind: "preference-set",
    body: {
      authority: "product",
      preference: "p1",
      fields: { status: "confirmed" },
      moved: { authority: "agent", agent: "dream", at: original.hlc, device: "dev-a" },
      repair: { ...REPAIR, rule: "rule-states-follow-rules", target: "pref:p1" },
    },
  });
  const undo = rec({
    physical: T + 20,
    kind: "repair-undo",
    body: {
      authority: "human",
      rule: "rule-states-follow-rules",
      target: "pref:p1",
      voids: [copy.id],
    },
  });
  const privateIds = new Set([original.id]);
  for (const records of [
    [original, copy, undo],
    [original, copy],
  ] as StoreRecord[][]) {
    const placement = subjectPlacement(records, privateIds);
    expect(placement.shownShared("p1")).toBe(false);
    expect(placement.partition("p1")).toBe("private");
  }
});

test("a rule only private holds, reusing the id of a rule forgotten in private, is no shown rule", () => {
  const old = set(T, { principle: "Use the old words.", status: "confirmed" });
  const forget = rec({
    physical: T + 10,
    kind: "preference-remove",
    body: authored("agent", { preference: "p1" }),
  });
  const reborn = set(T + 20, { principle: "Keep the secret plan.", status: "unconfirmed" });
  const placement = subjectPlacement([old, forget, reborn], new Set([forget.id, reborn.id]));
  expect(placement.shownShared("p1")).toBe(false);
  expect(placement.partition("p1")).toBe("private");
});

test("a subject copy never outranks a classification that beat its original at the same clock", () => {
  const original = subject("dev-a", T, "tone");
  const later = subject("dev-b", T, "working-style");
  const copy = rec({
    device: "dev-a",
    physical: T + 30,
    kind: "rule-subject",
    body: {
      authority: "product",
      preference: "p1",
      about: "person",
      facet: "tone",
      moved: { authority: "agent", agent: "dream", at: original.hlc, device: "dev-a" },
      repair: { ...REPAIR, rule: "rule-subjects-follow-rules", target: "pref:p1" },
    },
  });
  expect(foldRuleSubjects([original, later]).get("p1")!.facet).toBe("working-style");
  expect(foldRuleSubjects([later, copy]).get("p1")!.facet).toBe("working-style");
  expect(foldRuleSubjects([original, later, copy]).get("p1")!.facet).toBe("working-style");
});
