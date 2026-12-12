/**
 * The few C library calls the shared MCP process needs and the runtime
 * does not offer: `flock` (the single-instance lock, `./lock.ts`), `dup`
 * and `shutdown` (the descriptor channel, `./fd-channel.ts`).
 *
 * Reached through `bun:ffi`. Where the library cannot be opened every
 * function is absent and its callers take their own fallback: the lock
 * refuses to start the process (the forwarder then runs its session as a
 * process of its own), and a connection stays on the runtime's socket.
 * Linux and macOS only in this release.
 */

/** The C library functions this process calls. */
export interface Libc {
  flock(fd: number, operation: number): number;
  dup(fd: number): number;
  shutdown(fd: number, how: number): number;
}

/** `shutdown(2)` directions. */
export const SHUT_WR = 1;
export const SHUT_RDWR = 2;

let loaded: Libc | null | undefined;

/** The library names tried, in order, for this platform. */
function candidates(): string[] {
  if (process.platform === "darwin") return ["libc.dylib", "/usr/lib/libSystem.B.dylib"];
  if (process.platform === "linux") return ["libc.so.6", "libc.so"];
  return [];
}

/** The C library, or `null` where it cannot be reached. Loaded once. */
export async function loadLibc(): Promise<Libc | null> {
  if (loaded !== undefined) return loaded;
  try {
    const { dlopen, FFIType } = await import("bun:ffi");
    for (const name of candidates()) {
      try {
        const lib = dlopen(name, {
          flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
          dup: { args: [FFIType.i32], returns: FFIType.i32 },
          shutdown: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
        });
        loaded = {
          flock: (fd, operation) => lib.symbols.flock(fd, operation),
          dup: (fd) => lib.symbols.dup(fd),
          shutdown: (fd, how) => lib.symbols.shutdown(fd, how),
        };
        return loaded;
      } catch {
        // try the next name
      }
    }
  } catch {
    // no FFI in this runtime
  }
  loaded = null;
  return null;
}
