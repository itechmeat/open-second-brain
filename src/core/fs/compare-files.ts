/**
 * Comparing two files in steps, so that the memory it takes does not grow
 * with them.
 */

import { closeSync, fstatSync, openSync, readSync } from "node:fs";

/** The most bytes of each file {@link compareFiles} holds at a time, whatever their size. */
const COMPARE_CHUNK_BYTES = 1024 * 1024;

/** Fill `buffer` from `fd`; the bytes read, fewer only at the end of the file. */
function readChunk(fd: number, buffer: Buffer): Buffer {
  let filled = 0;
  while (filled < buffer.length) {
    const read = readSync(fd, buffer, filled, buffer.length - filled, null);
    if (read === 0) break;
    filled += read;
  }
  return buffer.subarray(0, filled);
}

/**
 * Compare the file `found` with `whole`, in steps: the same bytes, `whole`
 * cut short (its beginning, or that and zeros where a tail was never
 * written), or something else.
 */
export function compareFiles(found: string, whole: string): "same" | "cut" | "other" {
  const one = openSync(found, "r");
  try {
    const two = openSync(whole, "r");
    try {
      // One byte more than a small file holds, so its end shows in one step.
      const step = Math.min(fstatSync(two).size + 1, COMPARE_CHUNK_BYTES);
      const [a, b] = [Buffer.allocUnsafe(step), Buffer.allocUnsafe(step)];
      let zeros = false;
      for (;;) {
        const [bytes, wanted] = [readChunk(one, a), readChunk(two, b)];
        if (bytes.length > wanted.length) return "other";
        let from = 0;
        if (!zeros && !bytes.equals(wanted.subarray(0, bytes.length))) {
          zeros = true;
          from = bytes.findIndex((byte, i) => byte !== wanted[i]);
        }
        if (zeros && bytes.subarray(from).some((byte) => byte !== 0)) return "other";
        if (bytes.length < wanted.length) return "cut";
        if (bytes.length < a.length) return zeros ? "cut" : "same";
      }
    } finally {
      closeSync(two);
    }
  } finally {
    closeSync(one);
  }
}
