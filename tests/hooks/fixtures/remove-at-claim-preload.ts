/**
 * Preload for a worker of the capture outbox: the file `REMOVE_AT_CLAIM` is
 * removed when the worker claims its first entry, after it read its place.
 */
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (String(to).endsWith("-a1.json")) {
    fs.rmSync(process.env["REMOVE_AT_CLAIM"]!, { force: true });
  }
  rename(from, to);
};
syncBuiltinESMExports();
