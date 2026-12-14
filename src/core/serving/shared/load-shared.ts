/**
 * The operations of the shared serving process, loaded on demand. Each
 * function holds the literal dynamic import of the one file it needs, at
 * the call that needs it: the control channel and the inspection of
 * handed-over processes (socket and session code), the process lock, the C
 * library, the listener after the lock is held, and the pulse watch
 * module. Importing this file, or the door that re-exports it by name,
 * loads none of them, nor `node:net`, `bun:ffi`, the configuration or the
 * pulse watch.
 */

import type { HandedOverProcess } from "./handed-over.ts";

/**
 * Send one control line to the shared process on `socketPath` and read the
 * one-line answer, or `null` when nothing answers within `timeoutMs`
 * (5 seconds by default) or the answer is not JSON.
 */
export async function sharedControlRequest(
  socketPath: string,
  request: object,
  timeoutMs?: number,
): Promise<Record<string, unknown> | null> {
  const { controlRequest } = await import("./control.ts");
  return timeoutMs === undefined
    ? controlRequest(socketPath, request)
    : controlRequest(socketPath, request, timeoutMs);
}

/**
 * The handed-over processes that answer in `dir`, in name order, each
 * asked within `timeoutMs` (the reader's own default when absent).
 */
export async function findHandedOverProcesses(
  dir: string,
  timeoutMs?: number,
): Promise<HandedOverProcess[]> {
  const { handedOverProcesses } = await import("./handed-over.ts");
  return timeoutMs === undefined ? handedOverProcesses(dir) : handedOverProcesses(dir, timeoutMs);
}

/** The process lock of a shared key, loaded at the call that takes or inspects it. */
export async function loadSharedLock() {
  const { takeExistingSharedLock, takeSharedLock } = await import("./lock.ts");
  return { takeExistingSharedLock, takeSharedLock };
}

/** Whether the C library the shared process needs (`flock`, the descriptor hand-over) loads here. */
export async function sharedLibcAvailable(): Promise<boolean> {
  const { loadLibc } = await import("./libc.ts");
  return (await loadLibc()) !== null;
}

/** The shared listener, loaded only after the process lock is held. */
export async function loadSharedListener() {
  const { startSharedServer } = await import("./server.ts");
  return { startSharedServer };
}

/** The pulse watch module a shared process runs, loaded at the start that runs it. */
export async function loadSharedWatchModule() {
  const { pulseWatchModule, WatchModuleConfigError } = await import("./watch-module.ts");
  return { pulseWatchModule, WatchModuleConfigError };
}
