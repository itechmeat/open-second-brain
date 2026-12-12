/**
 * Test helper: fails a test that leaves a process-wide location variable
 * other than it found it.
 *
 * Bun runs many test files in one process (every Windows shard, and any
 * local run without `--parallel`), so a store root, a config path or a
 * per-user directory a test points elsewhere and does not put back is what
 * every later file of the process resolves: a later test then reads a
 * store an earlier file removed and fails far from the cause. The preload
 * (`tests/setup.ts`) takes the values before each test, after every
 * `beforeAll` of the file, and compares them after the test's own
 * `afterEach` hooks have run, so the test that left the value fails, in
 * every grouping of files.
 *
 * Only the locations the preload pins are watched: they decide which
 * store, config, vault and device-local state a test reaches. A file that
 * sets one for all its tests does it in `beforeAll` and restores it in
 * `afterAll`, which the comparison does not see.
 */
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";

/** The variables a test must leave as it found them. */
export const GUARDED_ENV: ReadonlyArray<string> = [
  STORE_ROOT_ENV,
  "OPEN_SECOND_BRAIN_CONFIG",
  "VAULT_DIR",
  "OPEN_SECOND_BRAIN_VAULT",
  "XDG_STATE_HOME",
  "XDG_DATA_HOME",
  "XDG_CONFIG_HOME",
  "LOCALAPPDATA",
  "APPDATA",
];

/** The guarded values now; `undefined` for an unset variable. */
export function guardedEnv(env: NodeJS.ProcessEnv = process.env): Map<string, string | undefined> {
  return new Map(GUARDED_ENV.map((name) => [name, env[name]]));
}

/**
 * The variables whose value differs from `before`, each with both values,
 * or `null` when none does.
 */
export function envLeak(
  before: ReadonlyMap<string, string | undefined>,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const moved = [...before].filter(([name, was]) => env[name] !== was);
  if (moved.length === 0) return null;
  const shown = (v: string | undefined): string => (v === undefined ? "unset" : JSON.stringify(v));
  return (
    "the test left process-wide variables other than it found them, so every later test " +
    "file of this process would read them: " +
    moved.map(([name, was]) => `${name} was ${shown(was)}, is ${shown(env[name])}`).join("; ") +
    ". Restore each in the afterEach of the test that set it, in the reverse order of setting."
  );
}
