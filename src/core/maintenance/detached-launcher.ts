/**
 * The host implementation of the detached-launch port: the argv prefix and
 * the detached spawn of `o2b-command.ts`, read from its module namespace at
 * call time so a test that spies on that helper sees every launch.
 */

import * as command from "./o2b-command.ts";
import type { PulseLaunchOperations } from "../pulse/view-operations.ts";
import type { DetachedCommandLauncher } from "../store-migration/detached-launcher.ts";

/** One host launch port over `o2b-command.ts`. */
function launchPort(): {
  readonly command: () => ReadonlyArray<string>;
  readonly spawnDetached: (
    argv: ReadonlyArray<string>,
    options: {
      readonly env?: Readonly<Record<string, string | undefined>>;
      readonly stderrLog?: string;
      readonly appendStderrLog?: boolean;
    },
  ) => { readonly pid: number };
} {
  return {
    command: () => command.o2bCommand(),
    spawnDetached: (argv, options) => command.spawnSelfDetached(argv, options),
  };
}

export function hostDetachedLauncher(): DetachedCommandLauncher {
  const port = launchPort();
  return {
    command: () => port.command(),
    spawn: (argv, options) => {
      port.spawnDetached(argv, options);
    },
  };
}

/** The host launch operations of the pulse board's change command and watch service. */
export const HOST_PULSE_LAUNCH: PulseLaunchOperations = Object.freeze({
  o2bCommand: () => launchPort().command(),
  spawnSelfDetached: (
    argv: ReadonlyArray<string>,
    options: {
      readonly env?: Readonly<Record<string, string | undefined>>;
      readonly stderrLog?: string;
      readonly appendStderrLog?: boolean;
    },
  ) => launchPort().spawnDetached(argv, options),
});
