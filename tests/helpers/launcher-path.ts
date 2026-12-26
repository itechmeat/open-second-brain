/**
 * The search path of this process with the launcher of this checkout and the
 * runtime of this run first: a registration names `o2b` alone, so a test that
 * starts one for real would find the version installed on the machine, or
 * none.
 */
import { delimiter, dirname, join } from "node:path";

const SCRIPTS = join(import.meta.dir, "..", "..", "scripts");

export function pathWithLauncher(path: string = process.env["PATH"] ?? ""): string {
  return [SCRIPTS, dirname(process.execPath), path].join(delimiter);
}
