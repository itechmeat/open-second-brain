/**
 * Prints the job object this process was started into, as JSON:
 * `{"inside":false,"limits":0}` outside of every job, else the limit flags of
 * the innermost one. Started detached, it is in no job of the runtime that
 * started it, so what it finds is a job of the machine.
 */

import { dlopen, FFIType, ptr } from "bun:ffi";

const { ptr: pointer, u32, i32, i64_fast: handle } = FFIType;
const kernel = dlopen("kernel32.dll", {
  GetCurrentProcess: { args: [], returns: handle },
  IsProcessInJob: { args: [handle, handle, pointer], returns: i32 },
  QueryInformationJobObject: { args: [handle, i32, pointer, u32, pointer], returns: i32 },
}).symbols;

const inside = new Int32Array(1);
if (kernel.IsProcessInJob(kernel.GetCurrentProcess(), 0, ptr(inside)) === 0) {
  throw new Error("the system does not say whether this process is in a job");
}
// JOBOBJECT_EXTENDED_LIMIT_INFORMATION, whose third 64-bit word holds the flags.
const EXTENDED_LIMITS = 9;
const information = new BigUint64Array(18);
if (
  inside[0] !== 0 &&
  kernel.QueryInformationJobObject(
    0,
    EXTENDED_LIMITS,
    ptr(information),
    information.byteLength,
    null,
  ) === 0
) {
  throw new Error("the system does not tell the limits of the job of this process");
}
const limits = Number(information[2]! & 0xffffffffn);
console.log(JSON.stringify({ inside: inside[0] !== 0, limits }));
