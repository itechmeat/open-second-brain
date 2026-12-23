/**
 * `o2b store` loads the move into the vault, and the store migration
 * behind it, when that verb runs. The verbs that only look at the store
 * and the usage text load neither, and a wrong flag is refused before the
 * move is loaded.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { traceCliRoute, type RouteTrace } from "../helpers/route-load-trace.ts";
import {
  copyFixture,
  envFor,
  makeFixture,
  ROUTE_NOW_ISO,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const COMMAND = "src/cli/store-move.ts";
const MOVE = "src/core/store-migration/move-into-vault.ts";

let fixture: Fixture;

beforeAll(() => {
  fixture = makeFixture("o2b-store-move-import-");
});

afterAll(() => {
  fixture.cleanup();
});

function trace(args: ReadonlyArray<string>): RouteTrace {
  const copy = copyFixture(fixture);
  try {
    return traceCliRoute(["store", ...args], envFor(copy), copy.root, ROUTE_NOW_ISO);
  } finally {
    copy.cleanup();
  }
}

describe("o2b store loads the move with its verb", () => {
  test("store path loads neither the command nor the move", () => {
    const { files, exitCode } = trace(["path"]);
    expect(exitCode).toBe(0);
    expect(files).toContain("src/cli/store.ts");
    expect(files.filter((f) => f === COMMAND || f === MOVE)).toEqual([]);
  });

  test("the usage of the bare command names the move and loads neither", () => {
    const { files, stdout } = trace([]);
    expect(stdout).toContain(
      "usage: o2b store move-into-vault [--dry-run] [--carry] [--config <file>] [--json]\n",
    );
    expect(files).toContain("src/cli/store.ts");
    expect(files.filter((f) => f === COMMAND || f === MOVE)).toEqual([]);
  });

  test("the verb loads both", () => {
    const { files, exitCode } = trace(["move-into-vault", "--dry-run"]);
    // The fixture has no store to move: that refusal is an answer of the plan.
    expect(exitCode).toBe(1);
    expect(files).toEqual(expect.arrayContaining([COMMAND, MOVE]));
  });

  test("a wrong flag is refused before the move is loaded", () => {
    const { files, exitCode } = trace(["move-into-vault", "--no-such-flag"]);
    expect(exitCode).toBe(2);
    expect(files).toContain(COMMAND);
    expect(files).not.toContain(MOVE);
  });
});
