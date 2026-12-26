/**
 * The process table of Windows, for a test that waits for a detached
 * process: each entry names the process that started it, also once that one
 * has ended. Asked of the system library through `bun:ffi`, because a query
 * of PowerShell takes half a second a look.
 */
import { dlopen, FFIType, ptr } from "bun:ffi";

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
    for (
      let more = toolhelp.Process32FirstW(snapshot, ptr(entry));
      more !== 0;
      more = toolhelp.Process32NextW(snapshot, ptr(entry))
    ) {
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

/**
 * The running processes among `known` and all they started, however deep.
 * Each one found is added to `known`, so a later look still finds what it
 * started after it has ended itself.
 */
export function runningDescendants(
  known: Set<number>,
  table: ReadonlyArray<WindowsProcess>,
): WindowsProcess[] {
  for (let before = -1; before !== known.size;) {
    before = known.size;
    for (const { pid, parent } of table) if (known.has(parent)) known.add(pid);
  }
  return table.filter(({ pid }) => known.has(pid));
}
