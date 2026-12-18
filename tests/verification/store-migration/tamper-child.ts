/**
 * The tamper child of the store migration backup property: marks itself
 * ready, waits for the backup manifest and target file, then replaces the
 * target file so the backup's test restore sees changed bytes.
 *
 *   bun tests/verification/store-migration/tamper-child.ts <manifest> <target> <ready>
 */
import { existsSync, writeFileSync } from "node:fs";

const [manifest, target, ready] = process.argv.slice(-3);
if (manifest === undefined || target === undefined || ready === undefined) {
  console.error("usage: tamper-child.ts <manifest> <target> <ready>");
  process.exit(2);
}
writeFileSync(ready, "ready");
const wait = new Int32Array(new SharedArrayBuffer(4));
while (!existsSync(manifest)) Atomics.wait(wait, 0, 0, 1);
while (!existsSync(target)) Atomics.wait(wait, 0, 0, 1);
writeFileSync(target, "tampered-bytes");
