/**
 * Stops a run between, or in the middle of, two changes to the file
 * system, and lets the vault look like another volume than the rest of the
 * machine. Both are spies on `node:fs`, so a test needs no second volume
 * and the product gains no seam for it.
 *
 * A stop is an error thrown after the chosen change was made in part: a
 * copy leaves some files whole, one cut in half and the rest missing; a
 * recursive delete leaves half of the files; any other change is made
 * whole. That is what a killed process leaves at that point.
 */
import { spyOn } from "bun:test";
import * as fs from "node:fs";
import { join, sep } from "node:path";

export const STOPPED = "stopped by the test";

export interface StoppedFs {
  /** Whether the chosen change was reached, so the run was stopped. */
  stopped(): boolean;
  restore(): void;
}

function under(path: unknown, root: string): boolean {
  const text = String(path);
  return text === root || text.startsWith(root + sep);
}

/** Every file and link below `path` (or `path` itself), sorted. */
export function filesBelow(path: string): string[] {
  const stat = fs.lstatSync(path, { throwIfNoEntry: false });
  if (stat === undefined) return [];
  if (!stat.isDirectory()) return [path];
  return fs
    .readdirSync(path)
    .toSorted()
    .flatMap((name) => filesBelow(join(path, name)));
}

/** The files below `root`, by path relative to it, with their bytes. */
export function treeOf(root: string): Map<string, string> {
  return new Map(
    filesBelow(root).map((path) => [
      path
        .slice(root.length + 1)
        .split(sep)
        .join("/"),
      fs.readFileSync(path, "latin1"),
    ]),
  );
}

export function cutInHalf(path: string): void {
  fs.truncateSync(path, Math.floor(fs.statSync(path).size / 2));
}

/**
 * Stop at the `at`-th change (from 1; 0 never stops) that touches one of
 * `watched`. With `volume`, a rename between it and anywhere else fails as
 * it does across file systems. `made` hears of each change before it is made.
 */
export function stopFs(
  at: number,
  watched: ReadonlyArray<string>,
  volume: string | null = null,
  made: (name: string, paths: ReadonlyArray<string>) => void = () => {},
): StoppedFs {
  let seen = 0;
  let hit = false;
  // A real call may call another function of the module: only the outer one counts.
  let inside = false;
  const real = {
    cpSync: fs.cpSync,
    copyFileSync: fs.copyFileSync,
    rmSync: fs.rmSync,
    renameSync: fs.renameSync,
    unlinkSync: fs.unlinkSync,
    rmdirSync: fs.rmdirSync,
  };
  type Name = keyof typeof real;
  const change = (name: Name, args: unknown[]): unknown => {
    const call = (): unknown => {
      const outer = inside;
      inside = true;
      try {
        return (real[name] as (...a: unknown[]) => unknown)(...args);
      } finally {
        inside = outer;
      }
    };
    if (inside) return call();
    const copies = name === "cpSync" || name === "copyFileSync";
    // The other calls take options after their one path.
    const named = args.slice(0, copies || name === "renameSync" ? 2 : 1);
    const paths = copies ? args.slice(1, 2) : named;
    if (
      name === "renameSync" &&
      volume !== null &&
      under(args[0], volume) !== under(args[1], volume)
    ) {
      throw Object.assign(new Error("EXDEV: cross-device link not permitted"), { code: "EXDEV" });
    }
    made(name, named.map(String));
    if (hit || !paths.some((path) => watched.some((root) => under(path, root)))) return call();
    seen += 1;
    if (seen !== at) return call();
    hit = true;
    const target = fs.lstatSync(String(args[0]), { throwIfNoEntry: false });
    if (name === "rmSync" && target?.isDirectory() === true) {
      const files = filesBelow(String(args[0]));
      for (const file of files.slice(0, Math.ceil(files.length / 2))) real.unlinkSync(file);
    } else {
      call();
      if (copies) {
        const files = filesBelow(String(args[1]));
        const middle = Math.floor(files.length / 2);
        for (const file of files.slice(middle + 1)) real.unlinkSync(file);
        if (files[middle] !== undefined) cutInHalf(files[middle]);
      }
    }
    throw new Error(STOPPED);
  };
  const spies = (Object.keys(real) as Name[]).map((name) =>
    spyOn(fs, name).mockImplementation(((...args: unknown[]) => change(name, args)) as never),
  );
  return {
    stopped: () => hit,
    restore: () => {
      for (const spy of spies) spy.mockRestore();
    },
  };
}
