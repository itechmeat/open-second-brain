/**
 * Preload for a hook run in a child process: when it exits, the path of
 * every file it opened through `node:fs` is written, one per line, to the
 * file `RECORD_OPENS_TO` names.
 */
import { writeFileSync } from "node:fs";

import { tellOpens } from "../../helpers/read-counter.ts";

export const RECORD_OPENS_ENV = "RECORD_OPENS_TO";

const target = process.env[RECORD_OPENS_ENV];
if (target !== undefined && target !== "") {
  const paths: string[] = [];
  tellOpens((path) => void paths.push(path));
  process.on("exit", () => {
    // The write below is no read of the hook.
    const read = paths.join("\n");
    writeFileSync(target, read);
  });
}
