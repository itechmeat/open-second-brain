/**
 * A process that ends while the commands of two runners still run. It
 * prints how many exit listeners the two runners added, starts one
 * command with each and exits once both have written their process id.
 *
 * Arguments: the script the commands run, and a folder for the two ids.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

import { machineCommand } from "../../src/core/paths/index.ts";
import { createCustomTaskRunner } from "../../src/core/runtime/custom-task-host.ts";

const [script, folder] = process.argv.slice(2) as [string, string];
const before = process.listenerCount("exit");
const files = ["first", "second"].map((name) => join(folder, name));
for (const file of files) {
  const runner = createCustomTaskRunner({
    specs: [
      {
        name: "wait",
        id: "custom:wait",
        command: machineCommand(`"${process.execPath}" "${script}" wait "${file}"`)!,
        timeoutSeconds: 60,
      },
    ],
  });
  void runner.run("custom:wait", { env: runner.environment() });
}
const until = Date.now() + 10_000;
while (!files.every((file) => existsSync(file)) && Date.now() < until) await Bun.sleep(20);
process.stdout.write(String(process.listenerCount("exit") - before));
process.exit(0);
