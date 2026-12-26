/**
 * Preload that numbers every change a process makes to its files and, when
 * `KILL_AT` holds a number, kills the process with SIGKILL right before the
 * change of that number. The names of the changes made go to the file
 * `STEPS_TO` names, one per line, the one that was not made included.
 *
 * The functions are replaced on the default export and synced into the
 * named imports of `node:fs`, so the code under test needs no seam.
 */
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename, dirname } from "node:path";

const killAt = Number(process.env["KILL_AT"] ?? 0);
const stepsTo = process.env["STEPS_TO"];
if (stepsTo === undefined) throw new Error("STEPS_TO is not set");
const appendStep = fs.appendFileSync;

let made = 0;

/** `<folder>/<name>` without what differs from run to run. */
function shapeOf(path: unknown): string {
  if (typeof path !== "string") return "an open file";
  const name = `${basename(dirname(path))}/${basename(path)}`;
  // The holder of a mutex and the count of skipped writes are written
  // under a random name first.
  return name
    .replace(/(-holder|\/\.[a-z-]+\.json)\..*\.tmp$/, "$1.#.tmp")
    .replaceAll(/[0-9a-f]{16,}|\d{4,}/g, "#");
}

const CHANGES = [
  "appendFileSync",
  "linkSync",
  "mkdirSync",
  "openSync",
  "renameSync",
  "rmSync",
  "rmdirSync",
  "unlinkSync",
  "writeFileSync",
  "writeSync",
] as const;

const functions = fs as unknown as Record<string, (...args: unknown[]) => unknown>;
for (const change of CHANGES) {
  const original = functions[change]!;
  functions[change] = (...args) => {
    // An open for reading changes nothing.
    if (change === "openSync" && (args[1] === undefined || args[1] === "r")) {
      return original(...args);
    }
    made += 1;
    appendStep(stepsTo, `${change} ${shapeOf(args[0])}\n`);
    if (made === killAt) process.kill(process.pid, "SIGKILL");
    return original(...args);
  };
}
syncBuiltinESMExports();
