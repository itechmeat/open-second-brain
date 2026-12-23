/**
 * The refusals install and the runtime take from the paths kernel are the
 * classes the secrets door exports. The names the policy files forward are
 * held in `tests/core/brain.policy.test.ts`, the reference grammar in
 * `tests/core/secret-ref.test.ts`.
 */

import { describe, expect, test } from "bun:test";

import * as secrets from "../../src/core/brain/secrets/index.ts";
import * as paths from "../../src/core/paths/index.ts";

describe("the refusals of a secret store that cannot be read", () => {
  test("each is one class through both doors", () => {
    expect(secrets.SecretStoreLockedError).toBe(paths.SecretStoreLockedError);
    expect(secrets.SecretStoreKeyfileMissingError).toBe(paths.SecretStoreKeyfileMissingError);
    expect(secrets.SECRET_STORE_PASSPHRASE_ENV).toBe(paths.SECRET_STORE_PASSPHRASE_ENV);
  });

  test("each keeps the path of the key file out of its text", () => {
    for (const refusal of [
      new paths.SecretStoreLockedError("/scratch/keyfile"),
      new paths.SecretStoreKeyfileMissingError("/scratch/keyfile"),
    ]) {
      expect(refusal.message).not.toContain("/scratch");
      expect(refusal.keyPath).toBe("/scratch/keyfile");
    }
  });
});
