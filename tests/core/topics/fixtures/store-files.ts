/**
 * What the refusal tests read and break: every file of a folder by its
 * bytes, and one shard of a store made unreadable in part or in a body.
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });
}

/** Every file under `dir` with its content, by its path inside `dir`. */
export function fileContents(dir: string): Record<string, string> {
  return Object.fromEntries(
    filesUnder(dir)
      .toSorted()
      .map((path) => [relative(dir, path), readFileSync(path, "latin1")]),
  );
}

/** Put a line no reader can parse into the newest shard of `stream`. */
export function breakShard(
  root: string,
  stream: string,
  partition: "shared" | "private" = "shared",
): void {
  const shard = filesUnder(join(root, partition, stream))
    .toSorted()
    .at(-1);
  if (shard === undefined) throw new Error(`no ${partition} shard of ${stream}`);
  const lines = readFileSync(shard, "utf8").split("\n");
  writeFileSync(shard, [lines[0], "{broken", ...lines.slice(1)].join("\n"));
}

/** Remove every body kept beside its record, as before a sync delivered it. */
export function dropBlobs(root: string, partition: "shared" | "private" = "shared"): void {
  const blobs = filesUnder(join(root, partition, "blobs"));
  if (blobs.length === 0) throw new Error(`no blob in ${partition}`);
  for (const blob of blobs) rmSync(blob);
}
