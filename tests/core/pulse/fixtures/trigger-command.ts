/**
 * The change command of the trigger tests. It appends three JSON lines to
 * the file it names: a start mark with its pid, the document it received
 * on standard input, and, after sleeping, an end mark; then it exits with
 * the status it is given.
 *
 * Arguments: `<out file> [<exit status> [<sleep ms> [<release file>]]]>`.
 *
 * With a release file, the sleep ends the moment that file exists (it is
 * removed then, so one release ends one run) or when the sleep ran out,
 * whichever comes first: a test lets a run outlast its own steps without
 * waiting the sleep out, and the run still ends by itself, with its end
 * mark and its status.
 */
import { appendFileSync, existsSync, rmSync } from "node:fs";

const [out, status = "0", sleep = "0", release] = process.argv.slice(2) as [
  string,
  string?,
  string?,
  string?,
];
const line = (value: unknown): void => appendFileSync(out, `${JSON.stringify(value)}\n`);

line({ mark: "start", pid: process.pid });
const input = await Bun.stdin.text();
line({ mark: "payload", pid: process.pid, payload: JSON.parse(input) as unknown });
if (Number(sleep) > 0) {
  if (release === undefined) {
    Bun.sleepSync(Number(sleep));
  } else {
    const until = Date.now() + Number(sleep);
    while (!existsSync(release) && Date.now() < until) Bun.sleepSync(20);
    rmSync(release, { force: true });
  }
}
line({ mark: "end", pid: process.pid });
process.exit(Number(status));
