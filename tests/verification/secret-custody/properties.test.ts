/**
 * The generated properties of the secret custody invariants on the real
 * module through its door: every drawn history holds and every counted
 * situation is reached by at least ten histories with the fixed seed. A
 * counter below the threshold fails although no history failed, and an
 * observation that breaks an invariant's facts is told apart.
 */
import { describe, expect, test } from "bun:test";

import {
  counterProblems,
  holds,
  INVARIANTS,
  PROPERTY_SEED,
  runProperty,
  SITUATION_THRESHOLD,
  SITUATIONS,
} from "./properties.ts";
import { observedArgv, type Obs } from "./conformance.ts";

const OBS: Obs = {
  id: 0,
  op: "invoke",
  caller: "c1",
  vault: "v1",
  executed: true,
  keyForm: "raw",
  keyHeld: false,
  argv: "echo",
  storedArgv: "echo",
  entryPresent: true,
  rawKind: "literal",
  rawSecret: true,
  protectedKind: "redacted",
  authorized: false,
  tokenKind: "current",
  tokenGen: 0,
  tokenStatus: "none",
  tokenCurrent: 0,
  tokenPrev: 0,
  tokenHasPrev: false,
  tokenDeadline: -999,
  tokenAccess: "write",
  tokenEnd: 999,
  wantedAccess: "read",
  claimedAccess: "read",
  acted: false,
  at: -1,
};

describe("the secret custody generated properties", () => {
  test("the seed and the threshold are fixed", () => {
    expect([PROPERTY_SEED, SITUATION_THRESHOLD]).toEqual([20261220, 10]);
  });

  test("an invocation observes the vector the host operation received, so a changed vector breaks authority", () => {
    const requested = ["tool", "echo"];
    expect(observedArgv("tool echo", requested, [])).toBe("echo");
    expect(observedArgv("tool echo", requested, [["tool", "echo"]])).toBe("echo");
    expect(observedArgv("tool echo", ["tool", "cat"], [])).toBe("cat");
    const changed = observedArgv("tool echo", requested, [["tool", "cat"]]);
    expect(changed).toBe("cat");
    expect(observedArgv("tool echo", requested, [["tool", "echo", "extra"]])).toBe("cat");
    expect(holds("invocationAuthority", { ...OBS, argv: changed })).toBe(false);
  });

  test("each invariant's facts tell a breaking observation apart", () => {
    expect(holds("invocationAuthority", OBS)).toBe(true);
    expect(holds("invocationAuthority", { ...OBS, argv: "cat" })).toBe(false);
    expect(holds("invocationAuthority", { ...OBS, keyForm: "wrapped" })).toBe(false);
    expect(holds("protectionClean", OBS)).toBe(true);
    expect(holds("protectionClean", { ...OBS, protectedKind: "leaked" })).toBe(false);
    const auth = { ...OBS, op: "auth", authorized: true, tokenStatus: "active", tokenCurrent: 2 };
    expect(holds("credentialAuthority", { ...auth, tokenKind: "current", tokenGen: 2 })).toBe(true);
    const previous = {
      ...auth,
      tokenKind: "previous",
      tokenHasPrev: true,
      tokenPrev: 1,
      tokenDeadline: 0,
    };
    expect(holds("credentialAuthority", { ...previous, at: -1 })).toBe(true);
    expect(holds("credentialAuthority", { ...previous, at: 0 })).toBe(false);
    expect(holds("credentialAuthority", { ...auth, tokenStatus: "revoked", tokenGen: 2 })).toBe(
      false,
    );
    const ended = { ...auth, tokenGen: 2, tokenEnd: 0 };
    expect(holds("credentialAuthority", { ...ended, at: -1 })).toBe(true);
    expect(holds("credentialAuthority", { ...ended, at: 0 })).toBe(false);
    expect(holds("credentialAuthority", { ...ended, tokenEnd: Number.NaN })).toBe(false);
    expect(holds("credentialAuthority", { ...ended, at: 0, authorized: false, acted: true })).toBe(
      false,
    );
    const wrote = { ...auth, acted: true, wantedAccess: "write", claimedAccess: "write" };
    expect(holds("credentialScope", wrote)).toBe(true);
    expect(holds("credentialScope", { ...wrote, tokenAccess: "read" })).toBe(false);
    expect(holds("credentialScope", { ...wrote, tokenAccess: "admin" })).toBe(false);
    expect(holds("credentialScope", { ...wrote, tokenAccess: "read", acted: false })).toBe(true);
    expect(holds("credentialScope", { ...wrote, tokenAccess: "read", wantedAccess: "read" })).toBe(
      true,
    );
  });

  test("a generator that misses a situation fails its counter although no history failed", () => {
    const counts = Object.fromEntries(
      Object.keys(SITUATIONS.credentialAuthority).map((name) => [name, SITUATION_THRESHOLD]),
    );
    expect(counterProblems("credentialAuthority", counts)).toEqual([]);
    expect(counterProblems("credentialAuthority", { ...counts, previousExpired: 9 })).toEqual([
      "credentialAuthority: previousExpired reached in 9 histories, below 10",
    ]);
  });

  for (const invariant of INVARIANTS) {
    test(`${invariant} holds and reaches every situation`, async () => {
      const counts = await runProperty(invariant);
      for (const name of Object.keys(SITUATIONS[invariant])) {
        expect([name, (counts[name] ?? 0) >= SITUATION_THRESHOLD]).toEqual([name, true]);
      }
    }, 300_000);
  }
});
