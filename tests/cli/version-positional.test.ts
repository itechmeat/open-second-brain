/**
 * `o2b version extra` is a usage error, spelled the same by both spellings.
 *
 * `version` is the one verb the thin entry answers without the dispatcher
 * (design o2b-y3bre), so its `CliError` is mapped in `main.ts` and not in
 * the dispatcher's handler. The mapping is pinned by the exact lines, so
 * the entry cannot drift from what the dispatcher prints for every other
 * usage error: `error: <message>`, exit 2, nothing on stdout.
 */

import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { runCli } from "../helpers/run-cli.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const REFUSAL =
  "error: version takes no positional arguments: extra\nusage: o2b version [--json]\n";

describe("o2b version with a positional argument", () => {
  for (const spelling of [
    ["version", "extra"],
    ["--version", "extra"],
  ]) {
    test(`o2b ${spelling.join(" ")} prints the usage error and exits 2`, async () => {
      // Sequential by construction: `runCli` refuses a concurrent
      // in-process run by name.
      const result = await runCli(spelling);
      expect({ code: result.returncode, stdout: result.stdout, stderr: result.stderr }).toEqual({
        code: 2,
        stdout: "",
        stderr: REFUSAL,
      });
    });
  }

  test("the usage error is not wrapped in the --json envelope", async () => {
    // `version` renders its own JSON, so it is never wrapped by the
    // fallback envelope - a usage error included.
    const result = await runCli(["version", "extra", "--json"]);
    expect({ code: result.returncode, stdout: result.stdout, stderr: result.stderr }).toEqual({
      code: 2,
      stdout: "",
      stderr: REFUSAL,
    });
  });
});
