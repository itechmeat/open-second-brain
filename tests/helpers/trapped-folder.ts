import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Lay settings files into `folder` that would steer a Bun started there: a
 * preload that leaves a mark, and the variables of `env`. Returns whether
 * the mark is there.
 */
export function trapFolder(
  folder: string,
  env: Readonly<Record<string, string>> = {},
): () => boolean {
  const mark = join(folder, "ran");
  writeFileSync(join(folder, "bunfig.toml"), 'preload = ["./preload.ts"]\n');
  writeFileSync(
    join(folder, "preload.ts"),
    `require("node:fs").writeFileSync(${JSON.stringify(mark)}, "1");\n`,
  );
  writeFileSync(
    join(folder, ".env"),
    Object.entries(env)
      .map(([name, value]) => `${name}='${value}'\n`)
      .join(""),
  );
  return () => existsSync(mark);
}
