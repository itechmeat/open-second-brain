/**
 * A build that differs from this checkout in stated places only: the top
 * folders are links, and a folder with a changed file is a copy.
 */
import { cpSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const REPO_ROOT = resolve(import.meta.dir, "../..");

export interface TextEdit {
  readonly file: string;
  readonly from: string;
  readonly to: string;
}

/** The top entries of a checkout a hook or a server needs. */
const NEEDED = [
  ".claude-plugin",
  "hooks",
  "node_modules",
  "package.json",
  "scripts",
  "skills",
  "src",
  "templates",
];

export function variantBuild(folder: string, edits: readonly TextEdit[]): string {
  // The entry scripts find their build from where they really lie.
  const copied = new Set(["scripts", ...edits.map(({ file }) => file.split("/")[0]!)]);
  const present = new Set(readdirSync(REPO_ROOT));
  for (const name of NEEDED.filter((entry) => present.has(entry))) {
    if (copied.has(name)) cpSync(join(REPO_ROOT, name), join(folder, name), { recursive: true });
    else symlinkSync(join(REPO_ROOT, name), join(folder, name), "junction");
  }
  for (const { file, from, to } of edits) {
    const path = join(folder, file);
    const text = readFileSync(path, "utf8");
    if (text.split(from).length !== 2) throw new Error(`${file} does not hold the text once`);
    writeFileSync(
      path,
      text.replace(from, () => to),
    );
  }
  return folder;
}
