/**
 * Child process of the launcher's concurrency tests: one `keepLauncher` step
 * with the options the command line names, its outcome printed as JSON.
 * Two of these run at once against one machine. The trigger is a session
 * start unless a sixth argument names another.
 *
 * A seventh argument names a pause folder. The step then stops at its first
 * parse of the install record once its lock token exists, which is the read
 * that decides under the lock, before any write: it writes `paused` into the
 * folder and waits, without running its event loop, until the test writes
 * `go` there, as a process the system paused past the stale time would.
 */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { launcherDir } from "../../src/core/install/launcher-layout.ts";
import { launcherLockPaths } from "../../src/cli/launcher-lock.ts";
import { keepLauncher, type LauncherTrigger } from "../../src/cli/launcher.ts";

const [root, running, home, data, bin, trigger, pause] = process.argv.slice(2);
// The fixture machines are Linux machines on every host, so the child writes
// the Linux script names and line ends the tests read back.
const dirs = { platform: "linux", home: home!, env: { HOME: home!, XDG_DATA_HOME: data! } };
if (pause !== undefined) pauseUnderLock(launcherLockPaths(launcherDir(dirs)!).owner, pause);

const outcome = await keepLauncher({
  root: root!,
  running: running!,
  trigger: (trigger ?? "session-start") as LauncherTrigger,
  dirs,
  bindir: bin!,
});
process.stdout.write(JSON.stringify(outcome) + "\n");

/** Holds the process inside the first `JSON.parse` that runs while `owner` exists. */
function pauseUnderLock(owner: string, folder: string): void {
  const parse = JSON.parse;
  let done = false;
  JSON.parse = ((text: string, reviver?: Parameters<typeof JSON.parse>[1]) => {
    if (!done && existsSync(owner)) {
      done = true;
      writeFileSync(join(folder, "paused"), "");
      const tick = new Int32Array(new SharedArrayBuffer(4));
      const until = Date.now() + 15_000;
      while (!existsSync(join(folder, "go"))) {
        if (Date.now() > until) {
          process.stderr.write("the test never let the paused step go on\n");
          process.exit(2);
        }
        Atomics.wait(tick, 0, 0, 10);
      }
    }
    return parse(text, reviver);
  }) as typeof JSON.parse;
}
