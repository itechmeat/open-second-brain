/**
 * The preload's guard on process-wide location variables
 * (`./env-leak-guard.ts`): a value left other than it was found is named
 * with both values; an unchanged set, or a variable put back, is no leak.
 */
import { describe, expect, test } from "bun:test";

import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { GUARDED_ENV, envLeak, guardedEnv } from "./env-leak-guard.ts";

describe("envLeak", () => {
  test("watches the store root and the config path", () => {
    expect(GUARDED_ENV).toContain(STORE_ROOT_ENV);
    expect(GUARDED_ENV).toContain("OPEN_SECOND_BRAIN_CONFIG");
  });

  test("an unchanged environment, or one put back, is no leak", () => {
    const env = { [STORE_ROOT_ENV]: "/a/store", OPEN_SECOND_BRAIN_CONFIG: "/a/config.yaml" };
    const before = guardedEnv(env);
    expect(envLeak(before, { ...env })).toBeNull();
    // A variable no guard names may change.
    expect(envLeak(before, { ...env, SOME_OTHER: "x" })).toBeNull();
  });

  test("a moved store root and an unset config are both named, with both values", () => {
    const before = guardedEnv({
      [STORE_ROOT_ENV]: "/a/store",
      OPEN_SECOND_BRAIN_CONFIG: "/a/config.yaml",
    });
    const leak = envLeak(before, { [STORE_ROOT_ENV]: "/b/store" });
    expect(leak).toContain(`${STORE_ROOT_ENV} was "/a/store", is "/b/store"`);
    expect(leak).toContain('OPEN_SECOND_BRAIN_CONFIG was "/a/config.yaml", is unset');
  });

  test("a variable set where it was unset is named", () => {
    const before = guardedEnv({});
    expect(envLeak(before, { XDG_STATE_HOME: "/s" })).toContain(
      'XDG_STATE_HOME was unset, is "/s"',
    );
  });
});
