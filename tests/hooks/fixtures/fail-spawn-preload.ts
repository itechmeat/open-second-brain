/**
 * Preload for a hook run in a child process: every background worker the
 * hook tries to start through the reparenting launcher
 * (`spawnSelfDetached`) fails to start, as when the launcher cannot run.
 * The hook then drains the anticipatory refresh queue itself, under its
 * own deadline.
 */
import { REPARENT_PAYLOAD_ENV } from "../../../src/core/maintenance/o2b-command.ts";

const bun = Bun as unknown as {
  spawnSync: (opts: unknown) => unknown;
};
const spawnSync = bun.spawnSync.bind(bun);
bun.spawnSync = (opts: unknown) => {
  const payload = (opts as { env?: Record<string, string | undefined> } | null)?.env?.[
    REPARENT_PAYLOAD_ENV
  ];
  if (payload === undefined) return spawnSync(opts);
  return { exitCode: 1, stdout: Buffer.from(""), exitedDueToTimeout: false };
};
