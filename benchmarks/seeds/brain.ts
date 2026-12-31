/** The brain a metric is taken on: a place whose store the builder filled. */
import { join } from "node:path";

import { makeFolders, o2b, plainPlace, projectFolder, STORE, type Place } from "../lib/place.ts";
import { must, openBrain } from "./open.ts";
import { buildStore, PINNED_NOTE } from "./store.ts";

const SEED = 20260615;

/** `bytes` is the size of its store. */
export async function synthesiseBrain(
  outside: string,
  build: string,
  bytes: number,
): Promise<Place> {
  makeFolders(outside);
  buildStore(join(outside, STORE), { seed: SEED, now: Date.now(), bytes });
  const place = plainPlace(outside, build);
  await openBrain(place);
  const repository = ["git", "init", "-q", "-b", "main"];
  await must(place.run(repository, { cwd: projectFolder(place) }), "the repository");
  const pin = ["--tool-arg", "operation=write", "--tool-arg", `content=${PINNED_NOTE}`];
  const written = o2b(place, ["tool-call", "brain_pinned_context", ...pin], {
    cwd: projectFolder(place),
  });
  await must(written, "the note of the current task");
  return place;
}
