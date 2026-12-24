/**
 * Loaded into every process a view hook test starts: one line per process
 * of the hook's script, at its start and at its end, in the file
 * `O2B_TEST_VIEW_PROCESSES` names. A process started with a flag (the pass
 * beside the start) waits for the file `O2B_TEST_VIEW_GO` before it runs,
 * so a test sees what the hook itself left. `O2B_TEST_VIEW_CLOCK_STEP_MS`
 * moves that process's clock on by so much at each look at it, as on a store
 * whose reading takes long.
 */
import { appendFileSync, existsSync } from "node:fs";

const log = process.env["O2B_TEST_VIEW_PROCESSES"];
const script = process.argv.findIndex((arg) => arg.endsWith("view-render.ts"));
if (log !== undefined && script >= 0) {
  const args = process.argv.slice(script + 1);
  const line = (event: "start" | "end"): void =>
    appendFileSync(log, `${JSON.stringify({ event, pid: process.pid, args })}\n`);
  line("start");
  process.on("exit", () => line("end"));
  const go = process.env["O2B_TEST_VIEW_GO"];
  const deadline = Date.now() + 30_000;
  while (args.length > 0 && go !== undefined && !existsSync(go) && Date.now() < deadline) {
    Bun.sleepSync(10);
  }
  const step = Number(process.env["O2B_TEST_VIEW_CLOCK_STEP_MS"] ?? 0);
  if (args.length > 0 && step > 0) {
    const real = Date.now;
    let looks = 0;
    Date.now = () => real() + step * ++looks;
  }
}
