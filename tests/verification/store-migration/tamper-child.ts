/**
 * The tamper child of the store migration backup property: marks itself
 * ready, waits for the backup manifest and target file, then replaces the
 * target file so the backup's test restore sees changed bytes. It exits
 * non-zero when the files do not appear within its deadline.
 *
 *   bun tests/verification/store-migration/tamper-child.ts <manifest> <target> <ready>
 */
import { existsSync, writeFileSync } from "node:fs";

const [manifest, target, ready] = process.argv.slice(-3);
if (manifest === undefined || target === undefined || ready === undefined) {
  console.error("usage: tamper-child.ts <manifest> <target> <ready>");
  process.exit(2);
}
/** How long the child waits for the backup before it gives up. */
const DEADLINE_MS = 60_000;
/** The exit code of a child whose backup never wrote the awaited file. */
const EXIT_NEVER_APPEARED = 3;

writeFileSync(ready, "ready");
const wait = new Int32Array(new SharedArrayBuffer(4));
const deadline = Date.now() + DEADLINE_MS;
const waitUntil = (path: string): void => {
  while (!existsSync(path)) {
    if (Date.now() > deadline) {
      console.error(`tamper-child: ${path} never appeared`);
      process.exit(EXIT_NEVER_APPEARED);
    }
    Atomics.wait(wait, 0, 0, 1);
  }
};
waitUntil(manifest);
waitUntil(target);
writeFileSync(target, "tampered-bytes");
