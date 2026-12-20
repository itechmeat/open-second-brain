/**
 * A second process for the start tests of the page's packaged files: it
 * starts the page's listener with the files read from the web folder it is
 * given, on a port the system chooses, prints the outcome as one JSON line
 * (`kind`, and `message` when the start failed) and closes what it bound.
 * A read that waits (a FIFO put in a file's place) holds this process, not
 * the test's, which kills it at its time limit.
 *
 * Arguments: `<web folder> <device state folder>`.
 */
import { startPulseWeb } from "../../../../src/core/pages/pulse/web-port.ts";
import { PulseWebRevision } from "../../../../src/core/pages/pulse/web-server.ts";
import { oneProject } from "./web-boards.ts";

const [webDir, deviceStateDir] = process.argv.slice(2) as [string, string];
const start = await startPulseWeb({
  store: { storeId: "store-start-worker", deviceStateDir },
  settings: { enabled: true, bind: "127.0.0.1", hosts: [], token: null, refusal: null },
  board: () => oneProject([]),
  revision: new PulseWebRevision(),
  basePort: 0,
  webDir,
});
if (start.kind === "bound") await start.listener.close();
const outcome =
  start.kind === "listener-failed"
    ? { kind: start.kind, message: start.message }
    : { kind: start.kind };
process.stdout.write(`${JSON.stringify(outcome)}\n`);
