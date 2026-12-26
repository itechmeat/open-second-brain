/**
 * What a child of the capture worker answers of a failure, and what the
 * worker makes of it: a vault that is not the bound one and a damaged list
 * of bindings share one code, and the worker still tells them apart.
 */
import { expect, test } from "bun:test";

import { answerOf, failureAnswer } from "../../hooks/lib/capture-worker.ts";
import { isTemporaryRefusal, isUnboundVaultRefusal } from "../../src/core/store/write-refusal.ts";
import {
  VaultBindingMismatchError,
  VaultBindingsUnreadableError,
} from "../../src/core/vault-adapter/vault-binding.ts";

/** The failure of a child as its worker has it. */
function rebuilt(error: unknown): unknown {
  try {
    answerOf(JSON.stringify(failureAnswer(error)));
  } catch (failure) {
    return failure;
  }
  throw new Error("a failure was taken for an outcome");
}

test("the worker judges the failure of a child as the child did", () => {
  const cases: ReadonlyArray<readonly [Error, boolean]> = [
    [new VaultBindingMismatchError("/vault", "other"), true],
    [new VaultBindingsUnreadableError("/list"), false],
  ];
  for (const [error, unbound] of cases) {
    const failure = rebuilt(error);
    expect(isTemporaryRefusal(failure)).toBe(true);
    expect(isUnboundVaultRefusal(failure)).toBe(unbound);
    expect((failure as Error).name).toBe(error.name);
  }
});

test("the answer names a class and a code, never a part of the message", () => {
  const refused = Object.assign(new Error("a path"), { code: "ENOENT" });
  expect((rebuilt(refused) as Error).name).toBe("ENOENT");
  expect(JSON.stringify(failureAnswer(refused))).not.toContain("a path");
  expect((rebuilt(new TypeError("a path")) as Error).name).toBe("TypeError");
});
