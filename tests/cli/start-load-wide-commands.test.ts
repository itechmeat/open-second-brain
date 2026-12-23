/**
 * The wide commands of `tests/helpers/released-start-load.ts` against
 * their load in release 2.6.4.
 */
import { describe, setDefaultTimeout } from "bun:test";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { commandStartLoadCases } from "../helpers/command-start-load.ts";
import { RELEASED_WIDE_COMMANDS } from "../helpers/released-start-load.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

describe("the start load of the wide commands", () => {
  commandStartLoadCases(RELEASED_WIDE_COMMANDS);
});
