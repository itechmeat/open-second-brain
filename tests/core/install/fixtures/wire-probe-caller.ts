/**
 * A program that checks a connection and is ended before the check is over:
 * by its own exit once its input ends, or by a signal from outside.
 */
import { openInstall } from "../../../../src/core/install/index.ts";

const { args, home } = JSON.parse(process.argv.at(-1)!) as { args: string[]; home: string };
const { probeWire } = await openInstall().connection();
void probeWire({
  entry: { command: process.execPath, args, env: {} },
  expected: [],
  env: process.env,
  home,
  timeoutMs: 60_000,
});
process.stdin.on("end", () => process.exit(0)).resume();
