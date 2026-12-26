/**
 * A process that bounds its synchronous waits answers other callers on the
 * thread the index is built on: the walk over the notes lets the event loop
 * run now and then there, and nowhere else.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";

import { armSynchronousStretch } from "../../../src/core/lock-wait-allowance.ts";
import { openSearch } from "../../../src/core/search/index.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";

const { indexVault } = await openSearch().index();

const NOTES = 12;
/** What one note costs here; all of them are several slices of the walk. */
const NOTE_MS = 70;

let fixture: ReturnType<typeof createTempVault>;
let disarm: () => void = () => {};

beforeEach(() => {
  fixture = createTempVault("indexer-shared-thread");
  for (let i = 0; i < NOTES; i += 1) writeMd(fixture.vault, `note-${i}.md`, `# ${i}\n\nText.`);
});

afterEach(() => {
  disarm();
  disarm = () => {};
  fixture.cleanup();
});

/** How often other work ran between the first note and the last. */
async function turnsDuringWalk(): Promise<number> {
  let turns = 0;
  let first: number | null = null;
  let last = 0;
  const beat = setInterval(() => (turns += 1), 1);
  const stats = await indexVault(makeConfig({ vault: fixture.vault, dbPath: fixture.dbPath }), {
    onFile: () => {
      first ??= turns;
      last = turns;
      Bun.sleepSync(NOTE_MS);
    },
  }).finally(() => clearInterval(beat));
  expect(stats.added).toBe(NOTES);
  return last - (first ?? 0);
}

test("the walk lets others run where the process bounds its waits", async () => {
  disarm = armSynchronousStretch();
  expect(await turnsDuringWalk()).toBeGreaterThanOrEqual(2);
});

test("the walk is not interrupted anywhere else", async () => {
  expect(await turnsDuringWalk()).toBe(0);
});
