/** The sizes a server adds to a session: its instructions and its tool list. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Figure, Metric } from "../../benchmarks/lib/parts.ts";
import type { Place } from "../../benchmarks/lib/place.ts";
import instructions from "../../benchmarks/metrics/server-instructions.ts";
import toolCounts from "../../benchmarks/metrics/tool-counts.ts";
import toolLists from "../../benchmarks/metrics/tool-lists.ts";
import { synthesiseBrain } from "../../benchmarks/seeds/brain.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { REPO_ROOT, variantBuild } from "./variant-build.ts";

// Tests here start processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** The history does not count here, so the store is as small as it gets. */
const TINY = 200_000;
const SENTENCE = "One sentence more. ";
let work: string;
let place: Place;
let changedPlace: Place;

const asRecord = (figures: readonly Figure[]): Record<string, number> =>
  Object.fromEntries(figures.map(({ name, value }) => [name, value]));

const taken = async (metric: Metric, on: Place): Promise<Record<string, number>> =>
  asRecord(await metric.measure({ build: on.build, repeats: 1, brain: async () => on }));

const onPosix = process.platform === "win32" ? describe.skip : describe;

onPosix("the sizes of the servers", () => {
  beforeAll(async () => {
    work = mkdtempSync(join(tmpdir(), "o2b-server-sizes-"));
    const changed = variantBuild(mkdtempSync(join(work, "build-")), [
      {
        file: "src/mcp/instructions.ts",
        from: "return (\n      `You are @",
        to: `return (\n      \`${SENTENCE}You are @`,
      },
    ]);
    [place, changedPlace] = await Promise.all([
      synthesiseBrain(join(work, "one"), REPO_ROOT, TINY),
      synthesiseBrain(join(work, "changed"), changed, TINY),
    ]);
  });
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  test("the instructions have a figure for each scope and host, equal in two runs", async () => {
    const [one, two, changed] = await Promise.all([
      taken(instructions, place),
      taken(instructions, place),
      taken(instructions, changedPlace),
    ]);
    expect(Object.keys(one)).toHaveLength(9);
    expect(two).toEqual(one);
    for (const [name, value] of Object.entries(one)) {
      expect([name, changed[name]]).toEqual([name, value + SENTENCE.length]);
    }
  });

  test("each server of the plugin and each profile has a list, equal in two runs", async () => {
    const [sizes, again, counts] = await Promise.all([
      taken(toolLists, place),
      taken(toolLists, place),
      taken(toolCounts, place),
    ]);
    expect(again).toEqual(sizes);
    expect(Object.keys(sizes)).toEqual(Object.keys(counts));
    expect(Object.keys(sizes)).toContain("server/open-second-brain-writer");
    expect(Object.keys(sizes)).toContain("profile/minimal");
    expect(counts["profile/writer"]).toBeLessThan(counts["profile/full"]!);
    expect(sizes["profile/writer"]).toBeLessThan(sizes["profile/full"]!);
  });
});
