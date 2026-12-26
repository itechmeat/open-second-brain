/**
 * Another program of Windows that has a file open and shares it with nobody, as
 * a scanner does: it says `held` once it has `<file>` and lets it go after
 * `<ms>` milliseconds.
 *
 *   bun forwarder-windows-held-file.ts <file> <ms>
 */

import { dlopen, FFIType } from "bun:ffi";

const [file, ms] = process.argv.slice(2);
const { ptr: pointer, u32, i64_fast: handle } = FFIType;
const kernel = dlopen("kernel32.dll", {
  CreateFileW: { args: [pointer, u32, u32, pointer, u32, u32, handle], returns: handle },
}).symbols;

const READ = 0x80000000;
const OPEN_EXISTING = 3;
const name = Buffer.from(`${file}\0`, "utf16le");
if (Number(kernel.CreateFileW(name, READ, 0, null, OPEN_EXISTING, 0, 0)) === -1) {
  throw new Error(`${file} cannot be opened`);
}
process.stdout.write("held");
// The end of the process closes the file.
setTimeout(() => process.exit(0), Number(ms));
