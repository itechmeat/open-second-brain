/**
 * The sizes of the free level: one figure for each receiver of a start
 * text, equal in two runs, and moved only by the text that changed.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import startText from "../../benchmarks/metrics/start-text.ts";
import type { Figure } from "../../benchmarks/lib/parts.ts";
import type { Place } from "../../benchmarks/lib/place.ts";
import { settle } from "../../benchmarks/lib/rest.ts";
import { synthesiseBrain } from "../../benchmarks/seeds/brain.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { REPO_ROOT, variantBuild } from "./variant-build.ts";

// Tests here start processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** The history does not count here, so the store is as small as it gets. */
const TINY = 200_000;
const SENTENCE = " One sentence more.";
const RECEIVERS = [
  "main/startup",
  "main/compact",
  "subagent/start",
  "subagent/compact",
  "child/startup",
];

let work: string;
let runs: Array<Record<string, number>>;
const places: Place[] = [];

const asRecord = (figures: readonly Figure[]): Record<string, number> =>
  Object.fromEntries(figures.map(({ name, value }) => [name, value]));

async function measure(name: string, build: string): Promise<Record<string, number>> {
  let made = 0;
  const brain = async (): Promise<Place> => {
    const place = await synthesiseBrain(join(work, `${name}-${++made}`), build, TINY);
    places.push(place);
    return place;
  };
  return asRecord(await startText.measure({ build, repeats: 1, brain }));
}

// The hooks are started through their shell entry, which Windows has in another form.
const onPosix = process.platform === "win32" ? describe.skip : describe;

onPosix("the start text of each receiver", () => {
  beforeAll(async () => {
    work = mkdtempSync(join(tmpdir(), "o2b-sizes-"));
    const changed = variantBuild(mkdtempSync(join(work, "build-")), [
      {
        file: "hooks/lib/subagent-delivery.ts",
        from: "return (await loadSessionRole()).REPORTING_LINE",
        to: `return (await loadSessionRole()).REPORTING_LINE + "${SENTENCE}"`,
      },
    ]);
    runs = await Promise.all([
      measure("one", REPO_ROOT),
      measure("two", REPO_ROOT),
      measure("changed", changed),
    ]);
  });
  // The capture hook of a session start leaves a worker behind.
  afterAll(async () => {
    await Promise.all(places.map(settle));
    rmSync(work, { recursive: true, force: true });
  });

  test("there is one figure for each receiver, and each got a text", () => {
    expect(Object.keys(runs[0]!)).toEqual(RECEIVERS);
    for (const [receiver, value] of Object.entries(runs[0]!)) {
      expect([receiver, value > 500]).toEqual([receiver, true]);
    }
  });

  test("two runs give equal figures", () => {
    expect(runs[1]).toEqual(runs[0]!);
  });

  test("a sentence added to the text of a subagent raises its two figures and no other", () => {
    expect(runs[2]).toEqual({
      ...runs[0]!,
      "subagent/start": runs[0]!["subagent/start"]! + SENTENCE.length,
      "subagent/compact": runs[0]!["subagent/compact"]! + SENTENCE.length,
    });
  });
});
