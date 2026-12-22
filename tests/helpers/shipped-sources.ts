/** The shipped TypeScript of the repository, read folder by folder for tests that check its text. */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Glob } from "bun";

const ROOT = resolve(import.meta.dir, "..", "..");

export interface ShippedSource {
  /** The path from the repository root, with forward slashes. */
  readonly path: string;
  readonly text: string;
}

/** Every TypeScript file below `folder`, a literal top-level folder at each call. */
export function sourcesBelow(folder: string): ShippedSource[] {
  return [...new Glob("**/*.ts").scanSync({ cwd: join(ROOT, folder) })].map((file) => ({
    path: `${folder}/${file.replaceAll("\\", "/")}`,
    text: readFileSync(join(ROOT, folder, file), "utf8"),
  }));
}
