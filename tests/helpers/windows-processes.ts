/**
 * The process table of Windows, for a test that waits for a detached
 * process: each entry names the process that started it, also once that one
 * has ended. Asked of the system library through `bun:ffi`, because a query
 * of PowerShell takes half a second a look.
 */
import { dlopen, FFIType, ptr } from "bun:ffi";

import { processStartIdentity } from "../../src/core/runtime/index.ts";

export interface WindowsProcess {
  readonly pid: number;
  readonly parent: number;
  /** The name of its program's file. */
  readonly program: string;
}

const SNAPSHOT_PROCESSES = 0x2;
/** `PROCESSENTRY32W` of a 64-bit process: its size, and where the fields read here lie. */
const ENTRY_BYTES = 568;
const PID_AT = 8;
const PARENT_AT = 32;
const PROGRAM_AT = 44;

type Toolhelp = ReturnType<typeof openToolhelp>;
let toolhelp: Toolhelp | undefined;

function openToolhelp() {
  const { ptr: pointer, u32, i32, i64_fast: handle } = FFIType;
  return dlopen("kernel32.dll", {
    CreateToolhelp32Snapshot: { args: [u32, u32], returns: handle },
    Process32FirstW: { args: [handle, pointer], returns: i32 },
    Process32NextW: { args: [handle, pointer], returns: i32 },
    CloseHandle: { args: [handle], returns: i32 },
  }).symbols;
}

/** Every process that runs now. */
export function windowsProcesses(): WindowsProcess[] {
  toolhelp ??= openToolhelp();
  const snapshot = toolhelp.CreateToolhelp32Snapshot(SNAPSHOT_PROCESSES, 0);
  if (Number(snapshot) === -1) throw new Error("Windows gave no list of its processes");
  try {
    const entry = Buffer.alloc(ENTRY_BYTES);
    entry.writeUInt32LE(ENTRY_BYTES, 0);
    const found: WindowsProcess[] = [];
    let more = toolhelp.Process32FirstW(snapshot, ptr(entry));
    // There is always one process, so none is a failed call and not an empty list.
    if (more === 0) throw new Error("Windows named no process in the list of its processes");
    for (; more !== 0; more = toolhelp.Process32NextW(snapshot, ptr(entry))) {
      found.push({
        pid: entry.readUInt32LE(PID_AT),
        parent: entry.readUInt32LE(PARENT_AT),
        program: entry.toString("utf16le", PROGRAM_AT).split("\0", 1)[0]!,
      });
    }
    return found;
  } finally {
    toolhelp.CloseHandle(snapshot);
  }
}

/** When a process started, as a number that grows with time; `null` when it does not run or hides it. */
export type StartOf = (pid: number) => bigint | null;

/** The start of a running process of this user. */
export const windowsStartOf: StartOf = (pid) => {
  const identity = processStartIdentity(pid);
  return identity === null ? null : BigInt(identity.slice("win32:".length));
};

/**
 * The running processes among `known` and all they started, however deep.
 * `known` holds the start of each beside its number, because Windows gives
 * the number of an ended process to another one and leaves it as the parent
 * of those the ended one started: a process older than its parent was not
 * started by it, and a known number with another start is another process.
 * Each one found is added to `known`, so a later look still finds what it
 * started after it has ended itself. Only a start that was read counts, so
 * one that starts another and ends before a look has read its start is not
 * seen, and neither is what it started.
 */
export function runningDescendants(
  known: Map<number, bigint>,
  table: ReadonlyArray<WindowsProcess>,
  startOf: StartOf,
): WindowsProcess[] {
  // A known process whose number another process has now cannot start more
  // children; retire it after this look, which still judges the children of
  // the old generation in `table`.
  const replaced = new Set<number>();
  for (const [pid, start] of known) {
    const now = startOf(pid);
    if (now !== null && now !== start) replaced.add(pid);
  }
  for (let grown = true; grown;) {
    grown = false;
    for (const { pid, parent } of table) {
      const parentStart = known.get(parent);
      if (parentStart === undefined) continue;
      const start = startOf(pid);
      if (start === null || start < parentStart || start === known.get(pid)) continue;
      // Another process has the parent's number now: what started after it is its own.
      const holder = startOf(parent);
      if (holder !== null && holder !== parentStart) {
        replaced.add(parent);
        if (start >= holder) continue;
      }
      known.set(pid, start);
      // Its number is one of them again.
      replaced.delete(pid);
      grown = true;
    }
  }
  // Retiring the old generation keeps the next look from adopting a child of
  // the other process once that process has ended too.
  for (const parent of replaced) known.delete(parent);
  return table.filter(({ pid }) => known.has(pid) && known.get(pid) === startOf(pid));
}
