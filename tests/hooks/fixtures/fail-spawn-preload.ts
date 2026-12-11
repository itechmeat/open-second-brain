/**
 * Preload for a hook run in a child process: every background worker the
 * hook tries to start through `spawnSelfDetached` fails to start, as when
 * the launcher cannot run: the synchronous launcher spawn that reparents
 * the worker, and the direct detached spawn that Windows uses instead.
 * The hook then drains the anticipatory refresh queue itself, under its
 * own deadline.
 */
import { REPARENT_PAYLOAD_ENV } from "../../../src/core/maintenance/o2b-command.ts";

const bun = Bun as unknown as {
  spawn: (argv: unknown, opts?: unknown) => unknown;
  spawnSync: (opts: unknown) => unknown;
};
const spawn = bun.spawn.bind(bun);
bun.spawn = (argv: unknown, opts?: unknown) => {
  if ((opts as { detached?: boolean } | null | undefined)?.detached === true) {
    throw new Error("the background worker could not be started");
  }
  return spawn(argv, opts);
};
const spawnSync = bun.spawnSync.bind(bun);
bun.spawnSync = (opts: unknown) => {
  const payload = (opts as { env?: Record<string, string | undefined> } | null)?.env?.[
    REPARENT_PAYLOAD_ENV
  ];
  if (payload === undefined) return spawnSync(opts);
  return { exitCode: 1, stdout: Buffer.from(""), exitedDueToTimeout: false };
};
