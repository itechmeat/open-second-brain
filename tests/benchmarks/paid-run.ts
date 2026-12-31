/**
 * A paid run of a test: scenarios, a model and arms as files, and a host
 * made in the test, so no session of a real host is ever started.
 */
import type { Host, SessionRecord, SessionRequest } from "../../benchmarks/lib/parts.ts";
import { plainPlace } from "../../benchmarks/lib/place.ts";
import { loadParts } from "../../benchmarks/lib/registry.ts";
import type { Parts } from "../../benchmarks/lib/parts.ts";
import type { Plan } from "../../benchmarks/lib/plan.ts";
import { ONE_OF_EACH, partsFolder, SCENARIO } from "./parts-folder.ts";

const NO_PARTS = { servers: [], plugins: [], instructions: [] };

/** A session that ended well, with `changes`. */
export function record(changes: Partial<SessionRecord> = {}): SessionRecord {
  return {
    ended: "done",
    charge: 0.5,
    parts: NO_PARTS,
    expected: NO_PARTS,
    use: null,
    seconds: 1,
    turns: [{ trigger: "person", start: 0, end: 1, text: "yes" }],
    calls: [],
    deliveries: [],
    summaries: [],
    notifications: [],
    servers: [],
    cutHooks: [],
    ...changes,
  };
}

export type Answer = (request: SessionRequest, started: number) => SessionRecord;

/** A host that answers with `answer` and keeps what it was asked for. */
export function standIn(answer: Answer = () => record(), changes: Partial<Host> = {}) {
  const requests: SessionRequest[] = [];
  const host: Host = {
    title: "A stand-in",
    isolation: { unavailable: () => null, enter: plainPlace },
    ceiling: (usd) => ["--ceiling", String(usd)],
    unavailable: () => null,
    session: async (request) => {
      requests.push(request);
      return answer(request, requests.length);
    },
    ...changes,
  };
  return { host, requests };
}

/** The parts below `root` with the host of the test. */
export async function partsIn(root: string, host: Host): Promise<Parts> {
  const parts = await loadParts(root);
  const { path } = parts.hosts.get("stand-in")!;
  return { ...parts, hosts: new Map([["stand-in", { id: "stand-in", path, part: host }]]) };
}

/** Parts with `scenarios` scenarios and the host of the test. */
export async function partsWith(root: string, host: Host, scenarios = 1): Promise<Parts> {
  const more = Array.from({ length: scenarios }, (_, index) => [
    `scenarios/S${index + 1}.ts`,
    SCENARIO,
  ]);
  return partsIn(partsFolder(root, { ...ONE_OF_EACH, ...Object.fromEntries(more) }), host);
}

/** A plan over every scenario of `parts` with the arms `base` and `control`. */
export function planFor(
  parts: Parts,
  work: string,
  build: string,
  changes: Partial<Plan> = {},
): Plan {
  return {
    work,
    model: "one",
    scenarios: [...parts.scenarios.keys()],
    arms: ["base", "control"].map((name) => ({ name, build, env: {} })),
    rounds: 1,
    sample: "first",
    workers: 1,
    runCeiling: 100,
    sessionCeiling: 2,
    ...changes,
  };
}
