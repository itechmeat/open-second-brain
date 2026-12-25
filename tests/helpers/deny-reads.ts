/**
 * Folders and files that cannot be read, on every platform: the reads of
 * `node:fs` fail for them the way they fail on a path without permission.
 * `chmod` denies nothing to root and nothing on Windows
 * (`tests/helpers/platform.ts`), and this needs neither.
 */

import { spyOn } from "bun:test";
import * as fs from "node:fs";
import { resolve, sep } from "node:path";

type AnyRead = (...args: unknown[]) => unknown;

/** The reads that are denied; `atPath` ones fail at the path itself, all of them below it. */
const DENIED = [
  { name: "readdirSync", call: "scandir", atPath: true },
  { name: "readFileSync", call: "open", atPath: true },
  { name: "accessSync", call: "access", atPath: true },
  // A folder without permission can be examined; what is in it cannot.
  { name: "statSync", call: "stat", atPath: false },
] as const;

/**
 * Deny the reads of `paths` and of everything below them until the returned
 * function is called. `code` is the error the system answers with, `only`
 * narrows what fails: a file whose content alone cannot be read, say.
 */
export function denyReads(
  paths: ReadonlyArray<string>,
  code = "EACCES",
  only: ReadonlyArray<(typeof DENIED)[number]["name"]> = DENIED.map((d) => d.name),
): () => void {
  // A read may name a path by the links above it, as in the temp folder of macOS.
  const denied = paths.flatMap((path) => [resolve(path), fs.realpathSync(path)]);
  const covers = (path: string, atPath: boolean): boolean =>
    denied.some((d) => (path === d ? atPath : path.startsWith(d.endsWith(sep) ? d : d + sep)));
  const spies = DENIED.filter((d) => only.includes(d.name)).map(({ name, call, atPath }) => {
    const target = fs as unknown as Record<string, AnyRead>;
    const original = target[name]!;
    return spyOn(target, name).mockImplementation((...args: unknown[]) => {
      const path = args[0];
      if (typeof path === "string" && covers(path, atPath)) {
        throw Object.assign(new Error(`${code}: denied by the test, ${call} '${path}'`), {
          code,
          path,
          syscall: call,
        });
      }
      return original(...args);
    });
  });
  return () => {
    for (const spy of spies) spy.mockRestore();
  };
}
