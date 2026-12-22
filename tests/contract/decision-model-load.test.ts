/**
 * The load shape of `core/decision-model`: the module files each entry
 * point and each top-level hook loads may gain no file but the door
 * and its opener against the set measured on the base and pinned here; sets are
 * compared, never counts.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { measureTree } from "../../scripts/boundaries/measure-save.ts";

setDefaultTimeout(60_000);
const REPO = resolve(import.meta.dir, "..", "..");
const PREFIX = "src/core/decision-model/";
/** The door and its opener, which load no other file of the module. */
const DOOR_FILES = ["src/core/decision-model/index.ts", "src/core/decision-model/open.ts"];

const BASE_SETS: Readonly<Record<string, ReadonlyArray<string>>> = {
  "src/mcp/index.ts": [
    "src/core/decision-model/advisory.ts",
    "src/core/decision-model/answerable.ts",
    "src/core/decision-model/answers.ts",
    "src/core/decision-model/config.ts",
    "src/core/decision-model/contract.ts",
    "src/core/decision-model/egress-guard.ts",
    "src/core/decision-model/eval-spec.ts",
    "src/core/decision-model/eval/mark.ts",
    "src/core/decision-model/latency.ts",
    "src/core/decision-model/pair-verdict.ts",
    "src/core/decision-model/presets.ts",
    "src/core/decision-model/provider-entries.ts",
    "src/core/decision-model/provider.ts",
    "src/core/decision-model/questions-skills.ts",
    "src/core/decision-model/questions-topics.ts",
    "src/core/decision-model/questions.ts",
    "src/core/decision-model/record.ts",
    "src/core/decision-model/reports/labels.ts",
    "src/core/decision-model/request-floor.ts",
    "src/core/decision-model/run.ts",
    "src/core/decision-model/state.ts",
    "src/core/decision-model/thresholds.ts",
    "src/core/decision-model/topic-operation-vocabulary.ts",
    "src/core/decision-model/use-thresholds.ts",
  ],
  "hooks/active-inject.ts": [
    "src/core/decision-model/config.ts",
    "src/core/decision-model/contract.ts",
    "src/core/decision-model/egress-guard.ts",
    "src/core/decision-model/eval-spec.ts",
    "src/core/decision-model/eval/mark.ts",
    "src/core/decision-model/latency.ts",
    "src/core/decision-model/presets.ts",
    "src/core/decision-model/provider-entries.ts",
    "src/core/decision-model/provider.ts",
    "src/core/decision-model/questions-skills.ts",
    "src/core/decision-model/questions-topics.ts",
    "src/core/decision-model/questions.ts",
    "src/core/decision-model/record.ts",
    "src/core/decision-model/request-floor.ts",
    "src/core/decision-model/run.ts",
    "src/core/decision-model/state.ts",
    "src/core/decision-model/thresholds.ts",
    "src/core/decision-model/use-thresholds.ts",
  ],
  "hooks/gap-promote.ts": [
    "src/core/decision-model/config.ts",
    "src/core/decision-model/contract.ts",
    "src/core/decision-model/egress-guard.ts",
    "src/core/decision-model/eval-spec.ts",
    "src/core/decision-model/eval/mark.ts",
    "src/core/decision-model/presets.ts",
    "src/core/decision-model/provider-entries.ts",
    "src/core/decision-model/questions-skills.ts",
    "src/core/decision-model/questions-topics.ts",
    "src/core/decision-model/questions.ts",
    "src/core/decision-model/thresholds.ts",
  ],
  "hooks/nav-inject.ts": [
    "src/core/decision-model/config.ts",
    "src/core/decision-model/contract.ts",
    "src/core/decision-model/egress-guard.ts",
    "src/core/decision-model/eval-spec.ts",
    "src/core/decision-model/eval/mark.ts",
    "src/core/decision-model/presets.ts",
    "src/core/decision-model/provider-entries.ts",
    "src/core/decision-model/questions-skills.ts",
    "src/core/decision-model/questions-topics.ts",
    "src/core/decision-model/questions.ts",
    "src/core/decision-model/thresholds.ts",
  ],
  "hooks/neighbour-updates.ts": [
    "src/core/decision-model/config.ts",
    "src/core/decision-model/contract.ts",
    "src/core/decision-model/egress-guard.ts",
    "src/core/decision-model/eval-spec.ts",
    "src/core/decision-model/eval/mark.ts",
    "src/core/decision-model/latency.ts",
    "src/core/decision-model/presets.ts",
    "src/core/decision-model/provider-entries.ts",
    "src/core/decision-model/provider.ts",
    "src/core/decision-model/questions-skills.ts",
    "src/core/decision-model/questions-topics.ts",
    "src/core/decision-model/questions.ts",
    "src/core/decision-model/record.ts",
    "src/core/decision-model/request-floor.ts",
    "src/core/decision-model/run.ts",
    "src/core/decision-model/state.ts",
    "src/core/decision-model/thresholds.ts",
    "src/core/decision-model/use-thresholds.ts",
  ],
  "hooks/recall-inject.ts": [
    "src/core/decision-model/config.ts",
    "src/core/decision-model/contract.ts",
    "src/core/decision-model/egress-guard.ts",
    "src/core/decision-model/eval-spec.ts",
    "src/core/decision-model/eval/mark.ts",
    "src/core/decision-model/presets.ts",
    "src/core/decision-model/provider-entries.ts",
    "src/core/decision-model/questions-skills.ts",
    "src/core/decision-model/questions-topics.ts",
    "src/core/decision-model/questions.ts",
    "src/core/decision-model/record.ts",
    "src/core/decision-model/reports/recall-inject.ts",
    "src/core/decision-model/thresholds.ts",
  ],
  "hooks/session-capture.ts": [
    "src/core/decision-model/config.ts",
    "src/core/decision-model/contract.ts",
    "src/core/decision-model/egress-guard.ts",
    "src/core/decision-model/eval-spec.ts",
    "src/core/decision-model/eval/mark.ts",
    "src/core/decision-model/presets.ts",
    "src/core/decision-model/provider-entries.ts",
    "src/core/decision-model/questions-skills.ts",
    "src/core/decision-model/questions-topics.ts",
    "src/core/decision-model/questions.ts",
    "src/core/decision-model/thresholds.ts",
  ],
  "hooks/stop-log-guardrail.ts": [
    "src/core/decision-model/config.ts",
    "src/core/decision-model/contract.ts",
    "src/core/decision-model/egress-guard.ts",
    "src/core/decision-model/eval-spec.ts",
    "src/core/decision-model/eval/mark.ts",
    "src/core/decision-model/latency.ts",
    "src/core/decision-model/presets.ts",
    "src/core/decision-model/provider-entries.ts",
    "src/core/decision-model/provider.ts",
    "src/core/decision-model/questions-skills.ts",
    "src/core/decision-model/questions-topics.ts",
    "src/core/decision-model/questions.ts",
    "src/core/decision-model/record.ts",
    "src/core/decision-model/request-floor.ts",
    "src/core/decision-model/run.ts",
    "src/core/decision-model/state.ts",
    "src/core/decision-model/thresholds.ts",
    "src/core/decision-model/use-thresholds.ts",
  ],
  "hooks/subagent-inject.ts": [
    "src/core/decision-model/config.ts",
    "src/core/decision-model/contract.ts",
    "src/core/decision-model/egress-guard.ts",
    "src/core/decision-model/eval-spec.ts",
    "src/core/decision-model/eval/mark.ts",
    "src/core/decision-model/presets.ts",
    "src/core/decision-model/provider-entries.ts",
    "src/core/decision-model/questions-skills.ts",
    "src/core/decision-model/questions-topics.ts",
    "src/core/decision-model/questions.ts",
    "src/core/decision-model/thresholds.ts",
  ],
};

const POINTS = [
  "src/cli/main.ts",
  "src/mcp/index.ts",
  "src/openclaw/index.ts",
  ...readdirSync(join(REPO, "hooks"), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => `hooks/${entry.name}`),
];

describe("the load shape of core/decision-model", () => {
  const measured = measureTree(REPO);
  if ("errors" in measured) throw new Error(measured.errors.join("\n"));
  const { loads } = measured.measurement;

  test("no entry point or top-level hook gains module internals; only the door and its opener are allowed", () => {
    for (const point of POINTS) {
      const loaded = loads.get(point);
      // An unmeasured point would compare as empty and pass unseen.
      expect([point, loaded !== undefined]).toEqual([point, true]);
      const current = (loaded?.files ?? []).filter((file) => file.startsWith(PREFIX)).toSorted();
      const base = BASE_SETS[point] ?? [];
      const extras = current.filter((file) => !base.includes(file));
      expect(extras.filter((file) => !DOOR_FILES.includes(file))).toEqual([]);
    }
  });
});
