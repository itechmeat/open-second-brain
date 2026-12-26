/**
 * Windows stand-in for the secrets store's `0600` / `0700` modes.
 *
 * On POSIX the keyfile is created `0600` inside a `0700` directory, so
 * no other local account can read the key. Windows ignores those mode
 * arguments: the file and the directory inherit whatever ACL their
 * parent carries, which under a vault on a shared or synced drive can
 * include every authenticated user. The equivalent there is an explicit
 * ACL - inheritance removed, one full-control entry for the current
 * user - which `icacls` sets.
 *
 * Best-effort by design, like the modes it replaces: the key is already
 * written when this runs, and failing that write because an ACL tool is
 * missing or refused would lose nothing an attacker wants and break
 * every secret operation. A failure is reported on stderr as a warning
 * that names the path, and the caller carries on.
 *
 * The threat model is unchanged (see `crypto.ts`): same-user processes
 * and administrators still read the key.
 */

import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { resolve, win32 } from "node:path";

import type { OwnerProtection, OwnerRestriction, OwnerWarning } from "../paths/index.ts";
import { commandWaitCut, waitingForCommand } from "./connection-context.ts";

/** How long `icacls`, `whoami` or `reg` may take before its answer counts as none. */
const TOOL_TIMEOUT_MS = 10_000;

/**
 * Absolute path of a System32 tool. A bare `icacls.exe` is looked up in the
 * current directory before PATH, so a copy planted in whatever directory
 * the process runs in would be the one handed the secrets path.
 */
export function system32Tool(
  name: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const root = env["SystemRoot"] || env["windir"] || "C:\\Windows";
  return win32.join(root, "System32", name);
}

/** Run a System32 tool within its limit. */
function runTool(name: string, argv: ReadonlyArray<string>): SpawnSyncReturns<string> {
  return waitingForCommand(TOOL_TIMEOUT_MS, (timeout) =>
    spawnSync(system32Tool(name), [...argv], { encoding: "utf8", windowsHide: true, timeout }),
  );
}

/** Whether a missing answer may only mean that this process waits for less than the tool's limit. */
const waitsForLess = (): boolean => commandWaitCut(TOOL_TIMEOUT_MS);

/** The current user as `whoami` reports it: the account name and its SID. */
export interface WindowsIdentity {
  readonly name: string;
  readonly sid: string;
}

/**
 * Parse `whoami /user /fo csv /nh`, one line: `"host\\user","S-1-5-21-..."`.
 * Returns null for anything else.
 */
export function parseWhoamiUser(stdout: string): WindowsIdentity | null {
  const m = /^\s*"([^"]+)","(S-1-\d+(?:-\d+)+)"\s*$/m.exec(stdout);
  return m ? { name: m[1]!, sid: m[2]! } : null;
}

let cachedIdentity: WindowsIdentity | null | undefined;

/**
 * The current user's account name and SID, from the process token via
 * `whoami`, or null when it cannot be read. Cached for the process.
 *
 * The ACL grants by SID, never by name. A name has to come from somewhere
 * a parent process can rewrite (`%USERNAME%`, `%USERDOMAIN%`) or has to be
 * mapped back to an account by `icacls` (`AzureAD\\...` on an Entra-joined
 * machine may not map), and `/inheritance:r` then leaves the key readable
 * by whoever that name resolved to and nobody else.
 */
export function currentWindowsIdentity(): WindowsIdentity | null {
  if (cachedIdentity !== undefined) return cachedIdentity;
  try {
    const proc = runTool("whoami.exe", ["/user", "/fo", "csv", "/nh"]);
    cachedIdentity =
      proc.error === undefined && proc.status === 0 ? parseWhoamiUser(proc.stdout) : null;
  } catch {
    cachedIdentity = null;
  }
  if (cachedIdentity === null && waitsForLess()) {
    // Asked again by the next caller, whose stretch may leave the tool more time.
    cachedIdentity = undefined;
    return null;
  }
  return cachedIdentity;
}

/** Where Windows keeps the profile folder of each account, by SID. */
const PROFILE_LIST_KEY = "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList";

/**
 * The folder in what `reg query <profile> /v ProfileImagePath` prints, or
 * null for anything but a plain absolute path. `reg` writes in the code page
 * of the console, so a name past ASCII cannot be read with certainty and is
 * null too.
 */
export function parseProfileFolder(stdout: string): string | null {
  const folder = /^\s+ProfileImagePath\s+REG_(?:EXPAND_)?SZ\s+(\S.*?)\s*$/m.exec(stdout)?.[1];
  return folder !== undefined && /^[A-Za-z]:\\[ -~]+$/.test(folder) && !/[%?]/.test(folder)
    ? folder
    : null;
}

let cachedProfileFolder: string | null | undefined;

/** The profile folder Windows itself records for this account, or null when it cannot be read. */
function windowsProfileFolder(): string | null {
  if (cachedProfileFolder !== undefined) return cachedProfileFolder;
  if (!waitsForLess()) cachedProfileFolder = null;
  const identity = currentWindowsIdentity();
  if (identity === null) return null;
  const key = `${PROFILE_LIST_KEY}\\${identity.sid}`;
  const proc = runTool("reg.exe", ["query", key, "/v", "ProfileImagePath"]);
  const folder = succeeded(proc) ? parseProfileFolder(proc.stdout) : null;
  // The code page may have put a like letter for one it lacks: that folder is not there.
  if (folder !== null && existsSync(folder)) cachedProfileFolder = folder;
  return cachedProfileFolder ?? null;
}

/**
 * This account's home folder by the system's own record, which `HOME` and
 * `USERPROFILE` do not change. On Windows the runtime answers `userInfo()`
 * from `USERPROFILE`, so the registry is asked there, in two short
 * processes. Where no record can be read it is the home the environment names.
 */
export function accountHome(
  platform: string = process.platform,
  profileFolder: () => string | null = windowsProfileFolder,
): string {
  if (platform === "win32") return profileFolder() ?? homedir();
  try {
    return userInfo().homedir;
  } catch {
    return homedir();
  }
}

/**
 * The `icacls` argument vector that leaves `path` readable and writable
 * by the account with SID `sid` alone: `/inheritance:r` drops every
 * inherited entry, `/grant:r` replaces any explicit grant for that account
 * with full control (`*S-1-...` is how `icacls` takes a SID). A directory's
 * grant carries `(OI)(CI)` so the files created in it later (the ciphertext
 * store, its temp file) inherit the same single entry instead of the
 * creator's default ACL.
 */
export function ownerOnlyAclArgv(
  path: string,
  sid: string,
  kind: "file" | "directory",
): ReadonlyArray<string> {
  const rights = kind === "directory" ? "(OI)(CI)F" : "F";
  return [path, "/inheritance:r", "/grant:r", `*${sid}:${rights}`];
}

/**
 * Restrict a path after its reset, within the tool's own limit whatever
 * the process waited before: stopped here, the path would stay open to every
 * account it inherits.
 */
function restrictAfterReset(argv: ReadonlyArray<string>): SpawnSyncReturns<string> {
  // The time is spent, so what follows gets less; the shorter limit is not used.
  return waitingForCommand(TOOL_TIMEOUT_MS, () =>
    spawnSync(system32Tool("icacls.exe"), [...argv], {
      encoding: "utf8",
      windowsHide: true,
      timeout: TOOL_TIMEOUT_MS,
    }),
  );
}

/** Run `icacls` with `argv`. */
function icacls(argv: ReadonlyArray<string>): SpawnSyncReturns<string> {
  return runTool("icacls.exe", argv);
}

const succeeded = (proc: SpawnSyncReturns<string>): boolean =>
  proc.error === undefined && proc.status === 0;

/**
 * Whether the listing `icacls <path>` printed holds one entry. The entries
 * end at the first blank line, ahead of the localised summary.
 */
export function listsOneEntry(stdout: string): boolean {
  const lines = stdout.split(/\r?\n/);
  const end = lines.findIndex((line) => line.trim() === "");
  return (end === -1 ? lines.length : end) === 1;
}

/** Paths this process already restricted; see {@link restrictToOwner}. */
const restricted = new Set<string>();

/**
 * Restrict `path` to the current user on Windows; a no-op elsewhere,
 * where the POSIX mode set at creation already does it. Returns whether
 * the ACL is in place, and warns on stderr when it is not. `platform` is
 * a test seam.
 *
 * Idempotent, and meant to be called on every load rather than only when
 * the file is created: a secrets directory that arrived with a copied or
 * restored vault carries whatever ACL it inherited at its new place. Each
 * path is set once per process; a failure is retried on the next call.
 */
function restrictPathToOwner(
  path: string,
  kind: "file" | "directory",
  platform: NodeJS.Platform = process.platform,
  force = false,
): boolean {
  if (platform !== "win32") return true;
  const key = `${kind}:${resolve(path).toLowerCase()}`;
  if (!force && restricted.has(key)) return true;
  let detail: string;
  let outcome = "it keeps its inherited ACL";
  try {
    const identity = currentWindowsIdentity();
    if (identity === null) {
      detail = "the current user's SID could not be read (whoami /user)";
    } else {
      // Restricted first, so a path is never opened to more accounts than
      // it was. `/inheritance:r` and `/grant:r` leave another account's
      // EXPLICIT entry in place, and a directory restored with its ACL
      // (robocopy /COPYALL, a backup tool) can carry one - an explicit
      // Everyone:R would survive. Only a path that still lists more than the
      // one entry is reset, which replaces every explicit entry with the
      // inherited ones, and restricted again. A listing that failed shows
      // nothing, so it is reported and the path stays as restricted as it is.
      const restrict = ownerOnlyAclArgv(path, identity.sid, kind);
      let proc = icacls(restrict);
      if (succeeded(proc)) {
        const listed = icacls([path]);
        if (!succeeded(listed)) {
          proc = listed;
          outcome = "whether another account may still open it could not be checked";
        } else if (!listsOneEntry(listed.stdout)) {
          const reset = icacls([path, "/reset"]);
          // A reset that was stopped may have opened the path already.
          const again = restrictAfterReset(restrict);
          proc = succeeded(reset) ? again : reset;
          if (succeeded(again) && !succeeded(reset)) {
            outcome = "an account that was given rights on it by name may still have them";
          }
        }
      }
      if (succeeded(proc)) {
        restricted.add(key);
        return true;
      }
      detail =
        proc.error !== undefined
          ? proc.error.message
          : `icacls exited ${proc.status ?? proc.signal}: ${(proc.stderr || proc.stdout).trim()}`;
    }
  } catch (err) {
    detail = err instanceof Error ? err.message : String(err);
  }
  process.stderr.write(
    `warning: could not restrict secrets ${kind} to the current user, ` +
      `${outcome}: ${path}: ${detail}\n`,
  );
  return false;
}

/**
 * The warning channel of the custody files, as the host writes it: the
 * text on standard error, the way the files wrote it themselves before
 * the channel moved into the owner-protection input.
 */
function warnOnStandardError(text: string): void {
  process.stderr.write(text);
}

const hostRestriction: OwnerRestriction & { readonly warn: OwnerWarning } = Object.assign(
  restrictPathToOwner,
  { warn: warnOnStandardError },
);

/**
 * {@link restrictPathToOwner} with its warning channel, as the custody
 * files take it: the only value of the branded `OwnerProtection` type.
 */
export const restrictToOwner = hostRestriction as OwnerProtection;
