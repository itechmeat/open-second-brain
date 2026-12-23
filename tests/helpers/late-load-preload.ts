/**
 * The preload of the late-load test of the store migration: it hears each
 * change the process makes to a file under one of the watched folders and
 * each module it resolves for the first time, and writes both down in the
 * order they came. A module resolved after the first change is one an
 * install replaced under the running operation could have taken away.
 */
import { spyOn } from "bun:test";
import * as fs from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

const REPO = resolve(import.meta.dir, "..", "..");
const out = process.env["O2B_LATE_LOADS_OUT"]!;
const watched = process.env["O2B_LATE_LOADS_WATCHED"]!.split("\n");
const events: string[] = [];
const seen = new Set<string>();

function note(paths: ReadonlyArray<unknown>): void {
  const hit = paths.find(
    (path) =>
      typeof path === "string" &&
      watched.some((root) => path === root || path.startsWith(root + sep)),
  );
  if (hit !== undefined) events.push(`change ${String(hit)}`);
}

const writeFileSync = fs.writeFileSync;
const one = [
  "writeFileSync",
  "appendFileSync",
  "mkdirSync",
  "rmSync",
  "unlinkSync",
  "rmdirSync",
  "truncateSync",
] as const;
for (const name of one) {
  const real = fs[name] as (...args: unknown[]) => unknown;
  spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
    note([args[0]]);
    return real(...args);
  }) as never);
}
for (const name of ["renameSync", "copyFileSync", "cpSync", "linkSync"] as const) {
  const real = fs[name] as (...args: unknown[]) => unknown;
  spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
    note([args[0], args[1]]);
    return real(...args);
  }) as never);
}
const open = fs.openSync as (...args: unknown[]) => number;
spyOn(fs, "openSync").mockImplementation(((...args: unknown[]) => {
  const flags = args[1] ?? "r";
  const reads =
    typeof flags === "number"
      ? (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT)) === 0
      : flags === "r" || flags === "rs";
  if (!reads) note([args[0]]);
  return open(...args);
}) as never);

Bun.plugin({
  name: "o2b-late-loads",
  setup(build) {
    build.onResolve({ filter: /^\.|^\// }, (args) => {
      const path = args.path.startsWith(".")
        ? resolve(dirname(args.importer), args.path)
        : args.path;
      const file = relative(REPO, path).replaceAll("\\", "/");
      if (file.startsWith("src/") && !seen.has(file)) {
        seen.add(file);
        events.push(`load ${file}`);
      }
      return undefined;
    });
  },
});
process.on("exit", () => writeFileSync(out, `${events.join("\n")}\n`));
