/**
 * The one test for a declared child session (design D8): the value `child`
 * and nothing else, read from the caller of the work running now.
 */
import { describe, expect, test } from "bun:test";

import { openPulse } from "../../../src/core/pulse/index.ts";
import {
  connectionFrom,
  loadSessionRole,
  runInConnection,
} from "../../../src/core/runtime/index.ts";

const { isChildSession, SESSION_ROLE_ENV } = await loadSessionRole();

const VALUES: ReadonlyArray<readonly [value: string | undefined, child: boolean]> = [
  ["child", true],
  [undefined, false],
  ["", false],
  ["main", false],
  ["Child", false],
  ["CHILD", false],
  [" child", false],
  ["child ", false],
];

const envOf = (value: string | undefined): Record<string, string> =>
  value === undefined ? {} : { [SESSION_ROLE_ENV]: value };

describe("the role of a session", () => {
  test.each(VALUES)("the value %p declares a child: %p", (value, child) => {
    expect(isChildSession(envOf(value))).toBe(child);
  });

  test("the board refuses the writes of the same sessions", async () => {
    const board = await openPulse().call();
    for (const [value, child] of VALUES) {
      expect(board.isChildSession(envOf(value))).toBe(child);
    }
  });

  test("the role of a connection wins over that of the process", () => {
    const saved = process.env[SESSION_ROLE_ENV];
    const inConnection = (value: string | undefined): boolean =>
      runInConnection(connectionFrom("one", envOf(value), process.cwd()), () => isChildSession());
    try {
      process.env[SESSION_ROLE_ENV] = "child";
      expect(isChildSession()).toBe(true);
      expect(inConnection(undefined)).toBe(false);
      delete process.env[SESSION_ROLE_ENV];
      expect(isChildSession()).toBe(false);
      expect(inConnection("child")).toBe(true);
    } finally {
      if (saved === undefined) delete process.env[SESSION_ROLE_ENV];
      else process.env[SESSION_ROLE_ENV] = saved;
    }
  });
});
