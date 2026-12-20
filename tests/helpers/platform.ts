/**
 * Platform facts that decide whether a test's fixture can be built at all.
 *
 * Several suites build an "unreadable file" or "unwritable directory" by
 * dropping POSIX permission bits (`chmod 000`, `chmod 0o500`) and then pin the
 * named refusal the product prints for it. Two hosts cannot build that
 * state, and on both the test would fail for a reason that says nothing
 * about the product:
 *
 * - root reads and writes through any mode bits, so the chmod is a no-op;
 * - Windows maps `chmod` onto the single read-only attribute: it never
 *   removes read access, and a read-only directory still accepts new
 *   entries, so the denial the test waits for never happens.
 *
 * Tests gate on these constants instead of re-deriving the check inline, so
 * the reason a skip exists is written down once.
 */

import { join } from "node:path";

/** True when the process runs as root, which ignores permission bits. */
export const RUNNING_AS_ROOT = typeof process.getuid === "function" && process.getuid() === 0;

/** True on native Windows, where `chmod` cannot deny read or directory writes. */
export const IS_WINDOWS = process.platform === "win32";

/**
 * True when `chmod` cannot produce a permission-denied fixture on this host:
 * root on POSIX, or any user on Windows.
 */
export const CHMOD_CANNOT_DENY = RUNNING_AS_ROOT || IS_WINDOWS;

/**
 * The baseline environment names the production secret invocation is
 * expected to supply. Kept test-owned so a change to the host's list is
 * caught instead of followed; the binding suite asserts the production
 * list against this one.
 */
export const EXPECTED_SECRET_CHILD_ENV: ReadonlyArray<string> = [
  "PATH",
  "HOME",
  "SHELL",
  "USER",
  "LANG",
  "LC_ALL",
  "TZ",
  "TMPDIR",
  "TEMP",
  "TMP",
];

/**
 * Environment names a Windows child process carries in addition to the
 * caller's baseline. The process API fills the system variables a Windows
 * program needs to start even when the caller passes a minimal environment.
 */
export const WINDOWS_CHILD_REQUIRED_ENV: ReadonlyArray<string> = [
  "HOMEDRIVE",
  "HOMEPATH",
  "LOGONSERVER",
  "SYSTEMDRIVE",
  "SYSTEMROOT",
  "USERDOMAIN",
  "USERNAME",
  "USERPROFILE",
  "WINDIR",
];

/**
 * Every environment name a child of the production secret invocation may
 * carry: the baseline names, the Windows system names the process API
 * fills on win32, and the one injected name.
 */
export function allowedChildEnvironmentNames(
  baseline: ReadonlyArray<string>,
  injection: string,
): ReadonlyArray<string> {
  return [...baseline, ...(IS_WINDOWS ? WINDOWS_CHILD_REQUIRED_ENV : []), injection];
}

/**
 * The environment entries that point a child process's home at `home`.
 *
 * Suites that spawn a hook or the CLI with a minimal environment
 * (`{ PATH, HOME }`) rely on HOME to keep the child off the operator's real
 * config. That holds on POSIX only. A Windows child with no `USERPROFILE`
 * or `%LOCALAPPDATA%` resolves its home through the OS profile API, so the
 * product's per-user roots (`src/core/runtime/platform-dirs.ts`) land in the
 * operator's REAL `%LOCALAPPDATA%\open-second-brain` - where a hook that
 * mints a device id then writes a config file. On win32 this also sets the
 * three Windows variables under `home`, the layout Windows itself uses.
 */
export function homeEnv(home: string): Record<string, string> {
  // The preload pins freshen on read off for this process; a child spawned
  // with a minimal environment needs it pinned too, or a search it runs
  // starts real background indexers into a vault the test then deletes.
  // The same holds for the automatic store migration: a hook or a server
  // start on a legacy fixture vault would start a real migration worker;
  // for the dream session trigger, which would start a real pass; and for
  // the content repairs, which would start a real repair worker.
  const freshenOff = {
    OPEN_SECOND_BRAIN_SEARCH_FRESHEN_INTERVAL_S: "0",
    OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION: "false",
    OPEN_SECOND_BRAIN_DREAM_AUTO: "false",
    O2B_REPAIRS_OFF: "all",
  };
  if (!IS_WINDOWS) return { HOME: home, ...freshenOff };
  return {
    ...freshenOff,
    HOME: home,
    USERPROFILE: home,
    LOCALAPPDATA: join(home, "AppData", "Local"),
    APPDATA: join(home, "AppData", "Roaming"),
  };
}
