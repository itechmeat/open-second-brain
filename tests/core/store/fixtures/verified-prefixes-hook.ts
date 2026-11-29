/**
 * A process standing for a session start hook: it trusts the memory of
 * verified prefixes and reads the `log` stream of the store at argv[2]
 * inside one whole-log read pass, as `active-inject` does. Then, by
 * argv[3]:
 *
 *  - `report`: prints the verification counters as JSON and exits;
 *  - `kill`: kills itself with SIGKILL right after the pass, as a host
 *    does at its time limit, so nothing that runs at exit runs.
 *
 * Used by `verified-prefixes-durable.test.ts`, with
 * `verified-prefixes-build.ts` preloaded to stand for another build.
 */
import { withWholeLogReadPass } from "../../../../src/core/brain/log-days.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../../../../src/core/version.ts";
import { readStreamRecords } from "../../../../src/core/store/read/stream-read.ts";
import {
  trustVerifiedPrefixes,
  verifiedPrefixStats,
} from "../../../../src/core/store/verified-prefixes.ts";

const root = process.argv[2]!;
const mode = process.argv[3] ?? "report";
trustVerifiedPrefixes();
const records = await withWholeLogReadPass(async () => {
  const read = readStreamRecords(root, "shared", { stream: "log" });
  if (read.unreadable.length > 0) throw new Error(`unreadable: ${read.unreadable.join(", ")}`);
  return read.records.length;
});
if (mode === "kill") process.kill(process.pid, "SIGKILL");
process.stdout.write(
  `${JSON.stringify({ version: OPEN_SECOND_BRAIN_VERSION, records, ...verifiedPrefixStats() })}\n`,
);
