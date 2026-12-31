/** Where raw results, tools and brains of the benchmark lie: never in the repository. */
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";

const REPOSITORY = resolve(import.meta.dir, "../..");

/** The folder a run uses when none is named. */
export function defaultWork(env: Readonly<Record<string, string | undefined>> = process.env) {
  return join(env["XDG_CACHE_HOME"] || join(homedir(), ".cache"), "o2b-benchmark");
}

export function insideRepository(folder: string): boolean {
  const from = relative(REPOSITORY, resolve(folder));
  return !from.startsWith("..") && !isAbsolute(from);
}
