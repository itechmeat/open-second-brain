/**
 * Typed graph semantics (unit 2) - the Brain-layer backlink index
 * records a `relation` per ref when the carrying frontmatter field is a
 * known relation, generalising the prior `superseded_by` handling to the
 * full vocabulary via the single relation-vocab boundary.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openLinkGraph } from "../../../src/core/brain/link-graph/index.ts";
import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";

const { buildBacklinkIndex } = await openLinkGraph().backlinks();

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-backlinks-relation-"));
  bootstrapBrain(vault);
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

test("a contradicts frontmatter field tags its ref with relation 'contradicts'", () => {
  writeFileSync(
    join(vault, "Brain", "preferences", "pref-foo.md"),
    [
      "---",
      "kind: preference",
      "topic: foo",
      "_status: confirmed",
      "principle: example",
      "contradicts: [[pref-bar]]",
      "---",
      "",
      "body",
    ].join("\n"),
  );
  const idx = buildBacklinkIndex(vault, undefined, { policy: testRulePolicy });
  const refs = idx.get("pref-bar") ?? [];
  expect(refs.length).toBe(1);
  expect(refs[0]?.relation).toBe("contradicts");
  expect(refs[0]?.field).toBe("contradicts");
});

test("a retired pref's superseded_by ref carries relation 'superseded_by'", () => {
  writeFileSync(
    join(vault, "Brain", "retired", "ret-old.md"),
    [
      "---",
      "kind: retired",
      "topic: old",
      "_status: retired",
      "principle: stale rule",
      "superseded_by: [[pref-new]]",
      "---",
      "",
      "body",
    ].join("\n"),
  );
  const idx = buildBacklinkIndex(vault, undefined, { policy: testRulePolicy });
  const refs = idx.get("pref-new") ?? [];
  const superseded = refs.find((r) => r.field === "superseded_by");
  expect(superseded).toBeDefined();
  expect(superseded?.relation).toBe("superseded_by");
});

test("preference-specific relation fields carry relation tokens", () => {
  writeFileSync(
    join(vault, "Brain", "preferences", "pref-foo.md"),
    [
      "---",
      "kind: brain-preference",
      "id: pref-foo",
      "topic: foo",
      "_status: confirmed",
      "principle: example",
      "depends_on: [[pref-base]]",
      "refines: [[pref-draft]]",
      "---",
      "",
      "body",
    ].join("\n"),
  );
  const idx = buildBacklinkIndex(vault, undefined, { policy: testRulePolicy });

  const depends = idx.get("pref-base") ?? [];
  expect(depends).toHaveLength(1);
  expect(depends[0]?.field).toBe("depends_on");
  expect(depends[0]?.relation).toBe("depends_on");

  const refines = idx.get("pref-draft") ?? [];
  expect(refines).toHaveLength(1);
  expect(refines[0]?.field).toBe("refines");
  expect(refines[0]?.relation).toBe("refines");
});

test("a non-vocabulary field (supersedes) carries no relation", () => {
  // `supersedes` is the inverse of `superseded_by` and is deliberately
  // NOT part of the relation vocabulary, so its ref must stay untyped.
  writeFileSync(
    join(vault, "Brain", "preferences", "pref-foo.md"),
    [
      "---",
      "kind: preference",
      "topic: foo",
      "_status: confirmed",
      "principle: example",
      "supersedes: pref-old",
      "---",
      "",
      "body",
    ].join("\n"),
  );
  const idx = buildBacklinkIndex(vault, undefined, { policy: testRulePolicy });
  const refs = idx.get("pref-old") ?? [];
  expect(refs.length).toBe(1);
  expect(refs[0]?.field).toBe("supersedes");
  expect(refs[0]?.relation).toBeUndefined();
});
