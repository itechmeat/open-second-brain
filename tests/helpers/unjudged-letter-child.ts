/**
 * A child process that classifies a dead letter while no file has
 * registered the check of an extracted payload: its port is its own and
 * loads no rules code. It prints the category or the error it got.
 */
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { openUpkeep } from "../../src/core/upkeep/index.ts";

const { classifyDeadLetter } = await openUpkeep().deadLetters();
const vault = process.argv[2]!;
const uncalled = (): never => {
  throw new Error("an operation after the payload check was called");
};
const letter = {
  lane: "extract-signals",
  reference: "session",
  attempted: 1,
  found: 0,
  missing: ["items[0]:release-notes"],
  payload: {
    items: [
      { topic: "release-notes", signal: "positive", principle: "Name the theme.", confidence: 0.9 },
    ],
  },
};
const policy = {
  buildCaptureBoundary: uncalled,
  classifyDurability: uncalled,
  isDeadLetterLane: () => true,
  loadBrainConfigDetailedAt: uncalled,
  listPendingLane: uncalled,
  parseSignal: uncalled,
  parseStoreSignal: uncalled,
  resolveDurabilityDenylist: uncalled,
};
let answer: string;
try {
  answer = classifyDeadLetter(
    vault,
    letter as never,
    { platformDirsEnv: processDirsEnv(), policy: policy as never },
    process.argv[3]!,
  ).category;
} catch (err) {
  answer = `${(err as Error).name}: ${(err as { code?: string }).code}`;
}
process.stdout.write(answer);
