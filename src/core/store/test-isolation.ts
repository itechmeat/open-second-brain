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
 * A test runner is recognised by the entry file of the process: `bun
 * test` runs with the test file as `process.argv[1]`. A product process
 * (the CLI, a hook, the MCP server) never has a `*.test.*` or `*.spec.*`
 * file as its entry, so this check cannot refuse a product write. A child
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
  underTestRunner ??= TEST_ENTRY_RE.test(process.argv[1] ?? "");
  if (!underTestRunner) return;
  if (process.env[TEST_PRELOAD_ENV] === "1") return;
  throw new UnisolatedTestWriteError();
}
