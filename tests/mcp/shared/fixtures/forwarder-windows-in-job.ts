/**
 * An agent host of Windows that keeps its programs in a job: it puts itself into
 * a job object with the limits `<limits>` (a number), runs the command after it
 * with its own standard handles, and ends with the code of that command. The
 * runtime keeps what it starts in a job of its own, which lets everybody out: so
 * the command is in two jobs, one in the other, as under a host that starts a
 * launcher.
 *
 *   bun forwarder-windows-in-job.ts <limits> <program> [argv...]
 */

import { dlopen, FFIType, ptr } from "bun:ffi";

const [limits, ...cmd] = process.argv.slice(2);
const { ptr: pointer, u32, i32, i64_fast: handle } = FFIType;
const kernel = dlopen("kernel32.dll", {
  CreateJobObjectW: { args: [pointer, pointer], returns: handle },
  SetInformationJobObject: { args: [handle, i32, pointer, u32], returns: i32 },
  AssignProcessToJobObject: { args: [handle, handle], returns: i32 },
  GetCurrentProcess: { args: [], returns: handle },
}).symbols;

// JOBOBJECT_EXTENDED_LIMIT_INFORMATION, whose third 64-bit word holds the flags.
const EXTENDED_LIMITS = 9;
const information = new BigUint64Array(18);
information[2] = BigInt(limits!);
const job = kernel.CreateJobObjectW(null, null);
if (
  kernel.SetInformationJobObject(job, EXTENDED_LIMITS, ptr(information), information.byteLength) ===
    0 ||
  kernel.AssignProcessToJobObject(job, kernel.GetCurrentProcess()) === 0
) {
  throw new Error("this process cannot be put into a job");
}
const ran = Bun.spawn({ cmd, stdio: ["inherit", "inherit", "inherit"] });
process.exit(await ran.exited);
