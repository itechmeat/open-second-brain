/**
 * The calls of the Windows system library the shared MCP process needs and
 * the runtime does not offer: the single-instance lock (`./lock.ts`) and the
 * folder only this user may own.
 *
 * Loaded on Windows only, through `bun:ffi`. Where the library cannot be
 * reached the process refuses to start, and a session runs a server of its
 * own.
 */

import { existsSync, mkdirSync } from "node:fs";
import { dirname, win32 } from "node:path";

/** An open handle of the system; the library gives -1 for none. */
type Handle = number | bigint;

/** The system calls this process makes, in its own words. */
export interface Win32 {
  /**
   * Open `path` for reading and writing, shared with every other opener but
   * never with a removal: while one handle is open the file stays.
   */
  open(path: string, how: OpenHow): Handle | OpenFailure;
  /** Lock the whole file for this handle alone, without waiting. */
  lock(handle: Handle): boolean;
  close(handle: Handle): void;
  /**
   * Make `dir` with this user as its owner and an access list of the user, the
   * system and the administrators; one of this user's that is there gets that
   * list again, whatever it had been opened to.
   */
  makeFolder(dir: string): boolean;
  /** Why `dir` is no folder of this user's, `null` when it is one. */
  folderProblem(dir: string): string | null;
}

/**
 * One that must be there, one that is made when it is missing, or one made for
 * a moment, which the system removes once nobody has it open any more.
 */
export type OpenHow = "existing" | "made" | "momentary";

/** An open that failed, with the number the system gave. */
export interface OpenFailure {
  readonly error: number;
}

const NO_HANDLE = -1;

const GENERIC_READ_WRITE = 0xc0000000;
const SHARE_READ_WRITE = 0x3;
const OPEN_EXISTING = 3;
const OPEN_ALWAYS = 4;
const ATTRIBUTE_NORMAL = 0x80;
const DELETE_ON_CLOSE = 0x04000000;

const LOCK_FAIL_AT_ONCE = 0x1;
const LOCK_EXCLUSIVE = 0x2;
const WHOLE_FILE = 0xffffffff;

const NO_ATTRIBUTES = 0xffffffff;
const ATTRIBUTE_DIRECTORY = 0x10;
const ATTRIBUTE_REPARSE_POINT = 0x400;

const FILE_OBJECT = 1;
const OWNER_INFORMATION = 1;
/** The access list, and that it takes nothing from the folder above. */
const PROTECTED_LIST_INFORMATION = 0x80000004;
const TOKEN_QUERY = 0x8;
const TOKEN_USER = 1;
const SDDL_REVISION = 1;

/** The owners beside the user: what a program with raised rights makes belongs to them. */
const ADMINISTRATORS_SID = "S-1-5-32-544";
const SYSTEM_SID = "S-1-5-18";

/** `text` as the system reads it: UTF-16 with its end. */
const wide = (text: string): Uint8Array => Buffer.from(`${text}\0`, "utf16le");

/** Above this length the system takes a path only in its long form. */
const LONG_PATH = 240;

/** `path` as the system opens it. */
const wideName = (path: string): Uint8Array =>
  wide(path.length < LONG_PATH ? path : win32.toNamespacedPath(path));

let loaded: Win32 | null | undefined;

/** The system library, or `null` where it cannot be reached. Loaded once. */
export async function loadWin32(): Promise<Win32 | null> {
  if (loaded !== undefined) return loaded;
  loaded = process.platform === "win32" ? await openLibraries() : null;
  return loaded;
}

async function openLibraries(): Promise<Win32 | null> {
  try {
    const { dlopen, FFIType, read } = await import("bun:ffi");
    // A buffer is handed over itself, never as its address: an address keeps nothing alive.
    const { ptr: pointer, u32, i32, i64_fast: handle } = FFIType;
    const kernel = dlopen("kernel32.dll", {
      CreateFileW: { args: [pointer, u32, u32, pointer, u32, u32, handle], returns: handle },
      LockFileEx: { args: [handle, u32, u32, u32, u32, pointer], returns: i32 },
      CloseHandle: { args: [handle], returns: i32 },
      GetLastError: { args: [], returns: u32 },
      GetFileAttributesW: { args: [pointer], returns: u32 },
      CreateDirectoryW: { args: [pointer, pointer], returns: i32 },
      GetCurrentProcess: { args: [], returns: handle },
      LocalFree: { args: [handle], returns: handle },
    }).symbols;
    const security = dlopen("advapi32.dll", {
      OpenProcessToken: { args: [handle, u32, pointer], returns: i32 },
      GetTokenInformation: { args: [handle, u32, pointer, u32, pointer], returns: i32 },
      ConvertSidToStringSidW: { args: [handle, pointer], returns: i32 },
      ConvertStringSecurityDescriptorToSecurityDescriptorW: {
        args: [pointer, u32, pointer, pointer],
        returns: i32,
      },
      GetNamedSecurityInfoW: {
        args: [pointer, u32, u32, pointer, pointer, pointer, pointer, pointer],
        returns: u32,
      },
      SetFileSecurityW: { args: [pointer, u32, handle], returns: i32 },
    }).symbols;

    /** The text at `address`, up to its end, with the memory given back. */
    const takeText = (address: number): string => {
      const units: number[] = [];
      for (let at = 0; ; at += 2) {
        const unit = read.u16(address as Parameters<typeof read.u16>[0], at);
        if (unit === 0) break;
        units.push(unit);
      }
      kernel.LocalFree(address);
      return String.fromCharCode(...units);
    };
    /** One place for a pointer the system writes. */
    const cell = (): BigUint64Array => new BigUint64Array(1);
    const sidText = (sid: bigint): string | null => {
      const out = cell();
      return security.ConvertSidToStringSidW(sid, out) === 0 ? null : takeText(Number(out[0]));
    };
    const readUser = (): string | null => {
      const token = cell();
      if (security.OpenProcessToken(kernel.GetCurrentProcess(), TOKEN_QUERY, token) === 0) {
        return null;
      }
      const user = new BigUint64Array(32);
      const size = new Uint32Array(1);
      try {
        const told = security.GetTokenInformation(
          token[0]!,
          TOKEN_USER,
          user,
          user.byteLength,
          size,
        );
        return told === 0 ? null : sidText(user[0]!);
      } finally {
        kernel.CloseHandle(token[0]!);
      }
    };
    let user: string | null | undefined;
    const userSid = (): string | null => (user ??= readUser());

    const folderProblem = (dir: string): string | null => {
      const attributes = kernel.GetFileAttributesW(wideName(dir));
      if (attributes === NO_ATTRIBUTES) return `${dir} is not there`;
      if ((attributes & ATTRIBUTE_DIRECTORY) === 0) return `${dir} is no folder`;
      if ((attributes & ATTRIBUTE_REPARSE_POINT) !== 0) return `${dir} is a link`;
      const owner = cell();
      const descriptor = cell();
      const failed = security.GetNamedSecurityInfoW(
        wideName(dir),
        FILE_OBJECT,
        OWNER_INFORMATION,
        owner,
        null,
        null,
        null,
        descriptor,
      );
      if (failed !== 0) return `the owner of ${dir} cannot be read (${failed})`;
      try {
        const sid = sidText(owner[0]!);
        const ours = [userSid(), ADMINISTRATORS_SID, SYSTEM_SID];
        return sid !== null && ours.includes(sid) ? null : `${dir} belongs to somebody else`;
      } finally {
        kernel.LocalFree(descriptor[0]!);
      }
    };

    return {
      open(path, how) {
        const opened = kernel.CreateFileW(
          wideName(path),
          GENERIC_READ_WRITE,
          SHARE_READ_WRITE,
          null,
          how === "existing" ? OPEN_EXISTING : OPEN_ALWAYS,
          how === "momentary" ? ATTRIBUTE_NORMAL | DELETE_ON_CLOSE : ATTRIBUTE_NORMAL,
          0,
        );
        return Number(opened) === NO_HANDLE ? { error: kernel.GetLastError() } : opened;
      },
      lock(file) {
        const from = new Uint8Array(32); // OVERLAPPED: from the first byte, no event
        const how = LOCK_FAIL_AT_ONCE | LOCK_EXCLUSIVE;
        return kernel.LockFileEx(file, how, 0, WHOLE_FILE, WHOLE_FILE, from) !== 0;
      },
      close(file) {
        kernel.CloseHandle(file);
      },
      makeFolder(dir) {
        const sid = userSid();
        if (sid === null) return false;
        try {
          mkdirSync(dirname(dir), { recursive: true });
        } catch {
          return false;
        }
        const all = (who: string): string => `(A;OICI;FA;;;${who})`;
        const wanted = `O:${sid}D:P${all(sid)}${all("SY")}${all("BA")}`;
        const descriptor = cell();
        const made = security.ConvertStringSecurityDescriptorToSecurityDescriptorW(
          wide(wanted),
          SDDL_REVISION,
          descriptor,
          null,
        );
        if (made === 0) return false;
        // SECURITY_ATTRIBUTES: its length, the descriptor, not inherited.
        const attributes = new BigUint64Array([24n, descriptor[0]!, 0n]);
        try {
          const name = wideName(dir);
          if (kernel.CreateDirectoryW(name, attributes) !== 0) return true;
          if (folderProblem(dir) !== null) return existsSync(dir); // its caller says why
          const list = PROTECTED_LIST_INFORMATION;
          return security.SetFileSecurityW(name, list, descriptor[0]!) !== 0;
        } finally {
          kernel.LocalFree(descriptor[0]!);
        }
      },
      folderProblem,
    };
  } catch {
    return null; // no library, or no `bun:ffi` in this runtime
  }
}
