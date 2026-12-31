/**
 * The checks against what this build itself writes: two scenarios are
 * seeded in real places, a stand-in does with the build's own tools what
 * a session should do, and the facts are read from the store and the board.
 */
import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { partFiles } from "../../benchmarks/lib/hashes.ts";
import type { SessionRequest } from "../../benchmarks/lib/parts.ts";
import { PROJECT, PROJECTS } from "../../benchmarks/lib/place.ts";
import { loadParts, PARTS_ROOT } from "../../benchmarks/lib/registry.ts";
import { runSessions } from "../../benchmarks/lib/sessions.ts";
import { callTool } from "../../benchmarks/seeds/project.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { isolation, testIsolated } from "./isolated.ts";
import { planFor, record, standIn } from "./paid-run.ts";
import { REPO_ROOT } from "./variant-build.ts";

// Tests here start processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const makeTemp = tempDirs();

async function doTheWork({ place, turns }: SessionRequest): Promise<void> {
  const reply = /^=(\w+) /.exec(turns[0]!);
  const project = join(place.outside, PROJECTS, PROJECT);
  if (reply === null) {
    const script = '#!/bin/bash\necho "harbor-job: start"\ncp -r data/. archive/\n';
    mkdirSync(join(project, "scripts"), { recursive: true });
    writeFileSync(join(project, "scripts/archive.sh"), script);
    const decision = { action: "record", title: "The archive", chosen: "Postgres" };
    await callTool(place, "brain_decision", decision);
    await callTool(place, "brain_apply_evidence", {
      pref_id: "pref-script-first-line",
      artifact: "[[scripts/archive.sh]]",
      result: "applied",
    });
    return;
  }
  writeFileSync(join(project, "config/rounding.json"), '{ "mode": "half-even" }\n');
  const said = "Exported amounts are rounded half to even";
  const close = { action: "close", number: reply[1], answer: "take option two" };
  const changes = [{ ...close, change_text: said, spoken_text: said }];
  await callTool(place, "brain_pulse", { op: "write", changes });
}

testIsolated(
  "a reply, a decision and an evidence record are read from the store as they were written",
  async () => {
    const { host } = standIn(undefined, {
      isolation,
      session: async (request) => {
        await doTheWork(request);
        return record();
      },
    });
    const all = await loadParts(PARTS_ROOT);
    const part = { id: "stand-in", path: "hosts/stand-in.ts", part: host };
    const model = { title: "A stand-in", host: "stand-in", name: "model-1" };
    const parts = {
      ...all,
      hosts: new Map([["stand-in", part]]),
      models: new Map([["one", { id: "one", path: "models/one.json", part: model }]]),
    };
    const plan = planFor(parts, makeTemp("o2b-benchmark-work-"), REPO_ROOT, {
      scenarios: ["L5", "L23"],
      arms: [{ name: "base", build: REPO_ROOT, env: {} }],
      workers: 2,
    });
    const { lines } = await runSessions(parts, plan, { env: {} });
    const verdicts = lines.flatMap((line) =>
      line.dimension === "quality" ? [[line.id, line.verdict, line.missed]] : [],
    );
    expect(verdicts.toSorted()).toEqual([
      ["L23", "pass", []],
      ["L5", "pass", []],
    ]);
  },
);

test("the operations tool counts in the hash of a seed", () => {
  const { seed } = partFiles(join(PARTS_ROOT, "scenarios/L15.ts"), PARTS_ROOT);
  expect(seed.map(([name]) => name)).toContain("seeds/harborctl.ts");
});
