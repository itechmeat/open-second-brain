/**
 * The host implementation of the detached-launch port: the argv prefix and
 * the detached spawn of `o2b-command.ts`, read from its module namespace at
 * call time so a test that spies on that helper sees every launch.
 */

import * as command from "./o2b-command.ts";
import type { DetachedCommandLauncher } from "../store-migration/detached-launcher.ts";

export function hostDetachedLauncher(): DetachedCommandLauncher {
  return {
    command: () => command.o2bCommand(),
    spawn: (argv, options) => {
      command.spawnSelfDetached(argv, options);
    },
  };
}
