/**
 * The direction of the dream module: every import of the unit that passes
 * a door, points at a relocation shim, or takes a host file or a module
 * that comes later in the catalogue. The list is exact both ways, so a new
 * edge fails and a removed one leaves the list in the same change. It only
 * shrinks: each port the unit takes instead of a file removes rows.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { resolve } from "node:path";

import { moduleListing } from "../../scripts/boundaries/measure-module.ts";
import { measureTree } from "../../scripts/boundaries/measure-save.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");

/** The recorded edges by kind, each the path the unit imports. */
const EDGES: Readonly<Record<string, ReadonlyArray<string>>> = {
  host: [
    "src/core/config.ts",
    "src/core/runtime/collect-garbage.ts",
    "src/core/runtime/platform-dirs.ts",
    "src/core/runtime/process-alive.ts",
    "src/core/runtime/run-program.ts",
  ],
  inner: [
    "src/core/brain/policy/config-exports.ts",
    "src/core/brain/policy/load.ts",
    "src/core/decision-model/config-types.ts",
    "src/core/decision-model/config.ts",
    "src/core/decision-model/contract.ts",
    "src/core/decision-model/egress-guard.ts",
    "src/core/decision-model/questions-topics.ts",
    "src/core/decision-model/questions.ts",
    "src/core/decision-model/request-floor.ts",
    "src/core/decision-model/run.ts",
    "src/core/decision-model/state.ts",
    "src/core/decision-model/topic-operation-vocabulary.ts",
    "src/core/decision-model/use-thresholds.ts",
    "src/core/rules/active.ts",
    "src/core/rules/confidence.ts",
    "src/core/rules/evidence-read.ts",
    "src/core/rules/evidence.ts",
    "src/core/rules/expiration.ts",
    "src/core/rules/lessons.ts",
    "src/core/rules/lifecycle/signal-records.ts",
    "src/core/rules/lifecycle/tombstone-read.ts",
    "src/core/rules/memory-pages.ts",
    "src/core/rules/merge-candidates.ts",
    "src/core/rules/preference-body.ts",
    "src/core/rules/preference-store.ts",
    "src/core/rules/preference-txn.ts",
    "src/core/rules/preference.ts",
    "src/core/rules/retire-siblings.ts",
    "src/core/rules/rule-state-place.ts",
    "src/core/rules/signal-archive.ts",
    "src/core/rules/signal-state.ts",
    "src/core/rules/signal.ts",
    "src/core/rules/trust/self-approval-guardrail.ts",
    "src/core/search/freshness-trend.ts",
  ],
  later: ["src/core/commitments/decisions/receipts.ts"],
};

describe("the direction of the dream module", () => {
  test("the edges to inner files, shims, host files and later modules are exactly the recorded ones", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const result = moduleListing(measured.measurement.inputs, "core/dream");
    if (!("listing" in result)) throw new Error("core/dream has no listing");
    const found: Record<string, string[]> = {};
    for (const { marker, path } of result.listing.markers) (found[marker] ??= []).push(path);
    expect(found).toEqual(
      Object.fromEntries(Object.entries(EDGES).map(([marker, paths]) => [marker, [...paths]])),
    );
  });
});
