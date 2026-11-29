/**
 * Whether the session can show a window (change task-board, WP18; design
 * D11.1; spec board-show "A desktop is detected from the session").
 *
 * macOS and Windows are a desktop unless the session is a remote shell.
 * Other systems are a desktop only when `DISPLAY` or `WAYLAND_DISPLAY` is
 * set and the session is not a remote shell. A remote shell is a session
 * with `SSH_CONNECTION`, `SSH_CLIENT` or `SSH_TTY` set, on every system,
 * even with a forwarded display. The environment and the platform are
 * passed in; nothing here reads the process's own.
 */

/** The variables that mark a remote shell. */
const REMOTE_SHELL_VARIABLES = ["SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"] as const;

/** The variables that name a display on systems other than macOS and Windows. */
const DISPLAY_VARIABLES = ["DISPLAY", "WAYLAND_DISPLAY"] as const;

/** Why a session is not a desktop: a remote shell, or no display. */
export type NoDesktopReason = "remote-shell" | "no-display";

const set = (env: Readonly<Record<string, string | undefined>>, name: string): boolean =>
  (env[name] ?? "") !== "";

/** Why the session is not a desktop, or `null` when it is one. */
export function noDesktopReason(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
): NoDesktopReason | null {
  if (REMOTE_SHELL_VARIABLES.some((name) => set(env, name))) return "remote-shell";
  if (platform === "darwin" || platform === "win32") return null;
  return DISPLAY_VARIABLES.some((name) => set(env, name)) ? null : "no-display";
}

/** Whether the session is a desktop (see the module docblock). */
export function isDesktop(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
): boolean {
  return noDesktopReason(env, platform) === null;
}
