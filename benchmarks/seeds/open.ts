/** Makes a place's vault the brain of that place, with the store that lies in it. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { CONFIG, o2b, VAULT, type Place, type RunResult } from "../lib/place.ts";
import { SEED_DEVICE } from "./records.ts";

/** The result of a step of a seed; a step that failed ends the seed with its words. */
export async function must(step: Promise<RunResult>, what: string): Promise<RunResult> {
  const result = await step;
  if (result.code !== 0) {
    const said = `${result.stdout}${result.stderr}`.trim().slice(-600);
    throw new Error(`${what} failed with exit code ${result.code}: ${said}`);
  }
  return result;
}

export async function openBrain(place: Place): Promise<void> {
  const vault = join(place.home, VAULT);
  // The place is the machine its history comes from: a board belongs to one machine.
  writeFileSync(join(place.outside, CONFIG), `device_id: "${SEED_DEVICE}"\n`, { mode: 0o600 });
  const names = ["--agent-name", "dev-agent", "--timezone", "UTC"];
  await must(o2b(place, ["init", "--vault", vault, ...names]), "opening the brain");
  // Without it the first session start says that the index is being built, and since when.
  await must(o2b(place, ["search", "index"]), "the search index");
}
