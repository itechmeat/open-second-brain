/**
 * A brain with something to say in every lane of a session start, and the
 * hooks that read it: rules, an open item on the pulse board, topics, cards,
 * the pinned note of its project, rules that await classification and a dream
 * digest nobody has seen. Each hook runs as a process of its own over it.
 */
import { expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  placeEnvironment,
  projectFolder,
  STORE,
  VAULT,
  type Place,
} from "../../../benchmarks/lib/place.ts";
import { synthesiseBrain } from "../../../benchmarks/seeds/brain.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { inspectStore } from "../../../src/core/store/store-inspect.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { deviceStateDirFor } from "../../../src/core/store/store-paths.ts";

const REPO = join(import.meta.dir, "..", "..", "..");
/** The history does not count here, so the store is as small as it gets. */
const TINY = 200_000;
const DREAM_RUN = "dream-2026-12-11-100000";

/** What only the owner's own session is told, by lane. */
export const OWNERS_LANES: Readonly<Record<string, string>> = {
  "the pulse block": "Pulse board, project harbor",
  "the topic heads": "## Topics in this project",
  "the pinned note": "The control totals of the export are next.",
  "the cards": "## Ready on the board",
  "the request to classify rules": "7 confirmed rule(s) await classification",
};
/** The note the seed holds is one of an earlier version, which goes to no session. */
export const EARLIER_NOTE = "The trial balance of June is open";
/** Told once, to the first session that starts. */
export const PENDING_DIGEST = "Dream digest:";
export const A_RULE = "Use Decimal for money, never float.";

export interface HookSaid {
  /** The text handed to the agent, "" when the hook says nothing. */
  readonly text: string;
  readonly event: string | null;
  readonly stderr: string;
}

export interface ToldBrain {
  readonly place: Place;
  /** The folder of this device's state for the brain. */
  readonly state: string;
  runHook(
    hook: string,
    payload: Record<string, unknown>,
    env?: Record<string, string>,
  ): Promise<HookSaid>;
}

/** Make the brain in `work`. It needs the shell entry of the product, which Windows has in another form. */
export async function toldBrain(work: string): Promise<ToldBrain> {
  const place = await synthesiseBrain(join(work, "place"), REPO, TINY);
  const pin = ["tool-call", "brain_pinned_context", "--tool-arg", "operation=write"];
  const note = ["--tool-arg", `content=${OWNERS_LANES["the pinned note"]}`];
  const pinned = await place.run([join(REPO, "scripts", "o2b"), ...pin, ...note], {
    cwd: projectFolder(place),
  });
  expect(pinned).toMatchObject({ code: 0 });
  const store = join(place.outside, STORE);
  const { storeId } = inspectStore(store)!;
  const state = deviceStateDirFor(storeId, {
    platform: process.platform,
    env: placeEnvironment(place.home, []),
    home: place.home,
  });
  mkdirSync(state, { recursive: true });
  writeFileSync(
    join(state, "rules-summary.json"),
    JSON.stringify({
      at: "2026-12-11T00:00:00Z",
      unclassified: 7,
      held_back: 0,
      strikes: {},
      limit: 3,
      person: [],
      person_shared: [],
      owner: [],
      owner_shared: [],
    }),
  );
  appendRecord(openStore({ root: store, device: "dev-dream" }), {
    partition: "shared",
    stream: "log",
    kind: "log-event",
    agent: "t",
    body: {
      timestamp: "2026-12-11T10:00:00Z",
      event_type: "dream",
      body: { run_id: DREAM_RUN, new_unconfirmed: ["Close the month in order."] },
    },
  });
  const where = await place.run([
    process.execPath,
    "-e",
    `const { workrunPath } = await import(${JSON.stringify(join(REPO, "src/core/dream/dream-workrun.ts"))});
     console.log(workrunPath(${JSON.stringify(join(place.home, VAULT))}, ${JSON.stringify(DREAM_RUN)}));`,
  ]);
  expect(where.stderr).toBe("");
  const finished = where.stdout.trim();
  mkdirSync(dirname(finished), { recursive: true });
  writeFileSync(finished, '{"phase":"finalized"}\n');

  return {
    place,
    state,
    async runHook(hook, payload, env = {}) {
      const argv = [process.execPath, "run", join(REPO, "hooks", `${hook}.ts`)];
      const { code, stdout, stderr } = await place.run(argv, {
        cwd: projectFolder(place),
        stdin: JSON.stringify({ cwd: projectFolder(place), ...payload }),
        env,
      });
      expect(code).toBe(0);
      if (stdout.trim() === "") return { text: "", event: null, stderr };
      const { hookSpecificOutput: said } = JSON.parse(stdout) as {
        hookSpecificOutput: { hookEventName: string; additionalContext: string };
      };
      return { text: said.additionalContext, event: said.hookEventName, stderr };
    },
  };
}
