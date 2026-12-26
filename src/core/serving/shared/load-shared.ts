/**
 * The operations of the shared serving process, loaded on demand. Each
 * function holds the literal dynamic import of the one file it needs, at
 * the call that needs it: the control channel and the inspection of
 * handed-over processes (socket and session code), the process lock, the
 * folder of the addresses, the listener after the lock is held, and the
 * pulse watch module. Importing this file, or the door that re-exports it by name,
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

/**
 * The process lock of a shared key, loaded at the call that takes or inspects
 * it. On Windows the system library it locks with comes with it: an update
 * loads the lock before it writes and takes it afterwards, when the files on
 * disk may be another release's.
 */
export async function loadSharedLock() {
  const { takeExistingSharedLock, takePlace, takeSharedLock } = await import("./lock.ts");
  if (process.platform === "win32") await (await import("./win32.ts")).loadWin32();
  return { takeExistingSharedLock, takePlace, takeSharedLock };
}

/**
 * Make the folder of the addresses where it is missing, for this user alone:
 * `null`, or why the shared process cannot use the one that is there.
 */
export async function prepareSharedFolder(dir: string): Promise<string | null> {
  const { prepareFolder } = await import("./address.ts");
  return prepareFolder(dir);
}

/** The shared listener, loaded only after the process lock is held. */
export async function loadSharedListener() {
  const [{ startSharedServer }, { SharedAddressError }] = await Promise.all([
    import("./server.ts"),
    import("./address.ts"),
  ]);
  return { startSharedServer, SharedAddressError };
}

/** What the forwarder and the shared process say to each other before the session's lines. */
export async function loadSharedProtocol() {
  const protocol = await import("./protocol.ts");
  const { ASK_BYTE, inheritedFacts, readSurroundings, SHARED_PROTOCOL } = protocol;
  const { surroundingsProblem, THERE_LINE } = protocol;
  return {
    ASK_BYTE,
    inheritedFacts,
    readSurroundings,
    SHARED_PROTOCOL,
    surroundingsProblem,
    THERE_LINE,
  };
}

/** The pulse watch module a shared process runs, loaded at the start that runs it. */
export async function loadSharedWatchModule() {
  const { pulseWatchModule, WatchModuleConfigError } = await import("./watch-module.ts");
  return { pulseWatchModule, WatchModuleConfigError };
}
