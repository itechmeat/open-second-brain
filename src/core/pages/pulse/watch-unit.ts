/**
 * Where the operating-system unit of the pulse board's watch service lives
 * (design D10.1, D10.2), and the machine switch that keeps the service
 * from starting by itself.
 *
 * The installer keeps one unit per machine while the machine needs the
 * service: a systemd user unit on Linux
 * (`${XDG_CONFIG_HOME:-~/.config}/systemd/user/open-second-brain-pulse-watch.service`)
 * and a launchd agent on macOS
 * (`~/Library/LaunchAgents/open-second-brain.pulse-watch.plist`); Windows
 * gets none. `o2b brain pulse watch status` reports `installed` from the
 * presence of that file, and a session start starts no service of its own
 * while the file is there: the unit starts the service at login and
 * restarts it on failure.
 *
 * The machine switch `OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO=false` (or `0`,
 * `off`, `no`) keeps the service from starting by itself on this machine:
 * no session starts it, and the installer sets up no unit and removes the
 * one it set up. `o2b brain pulse watch` and `o2b brain pulse open` still
 * start it on request.
 */

import { statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

import { DEVICE_ID_ENV } from "../../config.ts";
import type { PlatformDirsEnv } from "../../runtime/platform-dirs.ts";
import { STORE_ROOT_ENV } from "../../store/constants.ts";
import { VIEW_TARGET_ENV } from "../../paths/index.ts";

/** The machine switch: `false` keeps the watch service from starting by itself here. */
export const PULSE_WATCH_AUTO_ENV = "OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO";

/**
 * The exit code of `o2b brain pulse watch` when it cannot start on its
 * configuration: the machine is not on the brain store, the machine
 * config cannot be read, or the state file cannot be written. The
 * systemd unit does not restart on it (`RestartPreventExitStatus`); the
 * launchd agent restarts at most once a minute. 78 is the configuration
 * error of the BSD exit codes.
 */
export const PULSE_WATCH_CONFIG_EXIT = 78;

/**
 * The variables of the environment that decide which machine config,
 * store, device, vault, view folder and per-user folders the service uses,
 * named by the constants their readers read (`resolveConfiguredStoreRoot`,
 * `readDeviceId`, `resolveVault`, `resolveViewTarget`, the XDG bases of
 * `platform-dirs.ts`), and the service's own switch. The unit carries
 * those set in the installer run's environment, so the service finds what
 * the installer found; the machine config's path it carries always. None
 * of them holds a secret (the access token is a config key).
 */
export const PULSE_WATCH_UNIT_ENV: ReadonlyArray<string> = Object.freeze([
  STORE_ROOT_ENV,
  DEVICE_ID_ENV,
  // `resolveVault` reads the variable by this name first.
  "VAULT_DIR",
  VIEW_TARGET_ENV,
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
  PULSE_WATCH_AUTO_ENV,
  // The shared switch (`SHARED_SERVER_SWITCH_ENV`, `src/core/serving/shared-socket.ts`):
  // set in the installer run, the service runs as the shared MCP process.
  "OPEN_SECOND_BRAIN_SHARED_SERVER",
]);

/** Whether `text` holds a control character, which no unit line can carry. */
export function holdsControlCharacter(text: string): boolean {
  // oxlint-disable-next-line no-control-regex -- the control characters are what this looks for
  return /[\u0000-\u001f\u007f]/.test(text);
}

/**
 * `value` with a leading `~` or `~/` expanded against `home`, as the
 * product's readers expand it (`expandHome` of `store-paths.ts` and
 * `view/target.ts`); every other form as it is.
 */
function expandedHome(value: string, home: string): string {
  if (value === "~") return home;
  return value.startsWith("~/") ? join(home, value.slice(2)) : value;
}

/**
 * The variables of {@link PULSE_WATCH_UNIT_ENV} that are set in `dirs`'
 * environment, in the list's order. A leading `~` or `~/` is expanded
 * against the home of the installer run, as the product's readers would
 * expand it there, so the service does not depend on the home its manager
 * gives it (`HOME` itself is not carried); every other form is carried
 * exactly as set (`off`, a relative value: the service's readers read it).
 * A value with a control character is left out. Pure.
 */
export function pulseWatchUnitEnvironment(dirs: PlatformDirsEnv): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const name of PULSE_WATCH_UNIT_ENV) {
    const value = dirs.env[name];
    if (value === undefined || holdsControlCharacter(value)) continue;
    out[name] = expandedHome(value, dirs.home);
  }
  return out;
}

/** The name of the systemd user unit. */
export const PULSE_WATCH_SYSTEMD_UNIT = "open-second-brain-pulse-watch.service";

/** The label of the launchd agent, and the name of its file without the extension. */
export const PULSE_WATCH_LAUNCHD_LABEL = "open-second-brain.pulse-watch";

/** Whether the machine switch keeps the watch service from starting by itself. */
export function pulseWatchAutoOff(env: Readonly<Record<string, string | undefined>>): boolean {
  const raw = env[PULSE_WATCH_AUTO_ENV]?.trim().toLowerCase();
  return raw === "false" || raw === "0" || raw === "off" || raw === "no";
}

/** The kind of a unit: a systemd user unit or a launchd agent. */
export type PulseWatchUnitKind = "systemd" | "launchd";

/** Where the unit of this machine lives. */
export interface PulseWatchUnitPlace {
  readonly kind: PulseWatchUnitKind;
  /** The unit's file. */
  readonly path: string;
  /** The systemd unit's name, or the launchd agent's label. */
  readonly name: string;
}

function nonEmpty(value: string | undefined): string | null {
  return value !== undefined && value.trim() !== "" ? value : null;
}

/**
 * The unit's place on `dirs`' machine: the systemd user unit on Linux,
 * the launchd agent on macOS, `null` elsewhere. Pure.
 */
export function pulseWatchUnitPlace(dirs: PlatformDirsEnv): PulseWatchUnitPlace | null {
  if (dirs.platform === "linux") {
    // systemd reads a user's units from the XDG config base, ignoring a relative one.
    const xdg = nonEmpty(dirs.env["XDG_CONFIG_HOME"]);
    const base = xdg !== null && isAbsolute(xdg) ? xdg : join(dirs.home, ".config");
    return {
      kind: "systemd",
      path: join(base, "systemd", "user", PULSE_WATCH_SYSTEMD_UNIT),
      name: PULSE_WATCH_SYSTEMD_UNIT,
    };
  }
  if (dirs.platform === "darwin") {
    return {
      kind: "launchd",
      path: join(dirs.home, "Library", "LaunchAgents", `${PULSE_WATCH_LAUNCHD_LABEL}.plist`),
      name: PULSE_WATCH_LAUNCHD_LABEL,
    };
  }
  return null;
}

/**
 * The link `systemctl --user enable` makes for the systemd unit (in
 * `default.target.wants/` beside it), `null` for a launchd agent.
 */
export function pulseWatchUnitWantsLink(place: PulseWatchUnitPlace): string | null {
  if (place.kind !== "systemd") return null;
  return join(dirname(place.path), "default.target.wants", place.name);
}

/** Whether the installer's unit is on `dirs`' machine: its file is there. Never throws. */
export function pulseWatchUnitInstalled(dirs: PlatformDirsEnv): boolean {
  const place = pulseWatchUnitPlace(dirs);
  if (place === null) return false;
  try {
    return statSync(place.path).isFile();
  } catch {
    return false;
  }
}
