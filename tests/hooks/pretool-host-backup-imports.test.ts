/**
 * The host-backup hook stays stdlib-only at load: it imports nothing from
 * `src/core` statically, so a broken core build can cost the receipt but
 * never the backup or the deny, and the flag-off path loads the hook and
 * its payload reader alone.
 */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HOOK = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "hooks",
  "pretool-host-backup.ts",
);

test("no core module is imported statically", () => {
  const source = readFileSync(HOOK, "utf8");
  const statics = [...source.matchAll(/^import[^;]*?from\s+"(\.\.\/src\/[^"]+)";/gms)].map(
    (m) => m[1],
  );
  expect(statics).toEqual([]);
});

test("the static helper is the payload reader alone: the lock wait budget loads lazily, after the flag", () => {
  const source = readFileSync(HOOK, "utf8");
  const helpers = [...source.matchAll(/^import[^;]*?from\s+"(\.\/lib\/[^"]+)";/gms)].map(
    (m) => m[1],
  );
  // `lock-wait.ts` pulls a core module in: a build where it fails to load
  // must not stop the backup or the deny, so it is imported inside a try.
  // The name of the host is the receipt's alone and loads inside its try.
  expect(helpers).toEqual(["./lib/stdin.ts"]);
});
