/**
 * Test isolation that fails closed: a brain store write made by a test
 * runner that did not load the suite's preload (`tests/setup.ts`) is
 * refused before anything is written.
 *
 * The preload points the store root, the config and every per-user
 * directory at throwaway roots of the run, and marks the process with
 * {@link TEST_PRELOAD_ENV}. A test file run without it (from a directory
 * without the repository's `bunfig.toml`, or by another runner) sees the
 * developer's real config, and a store write would land in the real
 * store under the machine's real device id: two sample decisions with
 * their review obligations reached a live store that way.
 *
 * A test runner is recognised by two signs together: the entry file of
 * the process is a `*.test.*` or `*.spec.*` file (`bun test` runs with
 * the first test file as `process.argv[1]`, a run of a folder included),
 * and `NODE_ENV` is set (`bun test`, like the other runners, sets it to
 * `test` when it is not set). A product process (the CLI, a hook, the MCP
 * server) never has a test file as its entry, so this check cannot refuse
 * a product write; a user's own script that happens to be named
 * `*.test.ts`, run with `bun run` and no `NODE_ENV`, is not refused
 * either. Limits: a test run under a `NODE_ENV` the developer set to
 * something else is still recognised (the variable is set); a script
 * named like a test and run with `NODE_ENV` set is refused. A child
 * process a test spawns inherits the marker from the preload's
 * environment; a child of a test run without the preload is not a test
 * runner and is not recognised here.
 */

/** Set to `1` by the suite's preload; inherited by the processes it spawns. */
export const TEST_PRELOAD_ENV = "O2B_TEST_PRELOAD";

/** The entry file of a test runner: `<name>.test.ts`, `.spec.js` and the like. */
const TEST_ENTRY_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

let underTestRunner: boolean | undefined;

/** A store write refused because a test runs without the suite's preload. */
export class UnisolatedTestWriteError extends Error {
  constructor() {
    super(
      "refused a brain store write: this test runs without the suite's preload " +
        "(tests/setup.ts), so it would write the real store of this machine. Run it from " +
        "the repository root (bun test <file>), where bunfig.toml loads the preload.",
    );
    this.name = "UnisolatedTestWriteError";
  }
}

/** Throws {@link UnisolatedTestWriteError} when a test runner without the preload writes. */
export function assertIsolatedTestWrite(): void {
  underTestRunner ??=
    TEST_ENTRY_RE.test(process.argv[1] ?? "") && process.env["NODE_ENV"] !== undefined;
  if (!underTestRunner) return;
  if (process.env[TEST_PRELOAD_ENV] === "1") return;
  throw new UnisolatedTestWriteError();
}
