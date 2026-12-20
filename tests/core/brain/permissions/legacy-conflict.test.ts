/**
 * The legacy permissions conflict (OpenSpec change
 * `decouple-store-and-diagnostics`, Decision 3): whether a legacy
 * permissions file holds deny rules the stored document does not hold the
 * same way. The transition import refuses to bind over it and the doctor's
 * legacy-only check warns about it, so both read one predicate.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { legacyPermissionsConflict } from "../../../../src/core/brain/policy/permissions/legacy-conflict.ts";
import { PERMISSIONS_DOCUMENT_REL } from "../../../../src/core/brain/policy/permissions/document.ts";
import { tempDirs } from "../../../helpers/temp-dir.ts";
import { createPermissionWarningWriter } from "../../../../src/core/runtime/permission-warnings.ts";

const mkTemp = tempDirs();

const DENY_ALL = "version: 1\ndefault_action: deny\n";
const DENY_ALL_REORDERED = "default_action: deny\nversion: 1\n";
const ALLOW_ALL = "version: 1\ndefault_action: allow\n";
const MALFORMED = "version: 1\ndefault_action: [\n";

let vault: string;
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function vaultWith(text: string | null): string {
  vault = mkTemp("o2b-legacy-conflict-");
  if (text !== null) {
    const path = join(vault, ...PERMISSIONS_DOCUMENT_REL.split("/"));
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, text);
  }
  return vault;
}

describe("legacyPermissionsConflict", () => {
  test("no legacy file is no conflict", () => {
    expect(legacyPermissionsConflict(vaultWith(null), null, createPermissionWarningWriter())).toBe(
      false,
    );
  });

  test("a legacy file that denies nothing is no conflict", () => {
    expect(
      legacyPermissionsConflict(vaultWith(ALLOW_ALL), null, createPermissionWarningWriter()),
    ).toBe(false);
  });

  test("deny rules with no stored document conflict", () => {
    expect(
      legacyPermissionsConflict(vaultWith(DENY_ALL), null, createPermissionWarningWriter()),
    ).toBe(true);
  });

  test("deny rules the stored document holds the same way do not conflict, layout aside", () => {
    expect(
      legacyPermissionsConflict(vaultWith(DENY_ALL), DENY_ALL, createPermissionWarningWriter()),
    ).toBe(false);
    expect(
      legacyPermissionsConflict(
        vaultWith(DENY_ALL),
        DENY_ALL_REORDERED,
        createPermissionWarningWriter(),
      ),
    ).toBe(false);
  });

  test("deny rules the stored document does not hold conflict", () => {
    expect(
      legacyPermissionsConflict(vaultWith(DENY_ALL), ALLOW_ALL, createPermissionWarningWriter()),
    ).toBe(true);
  });

  test("a stored document that cannot be parsed conflicts with deny rules", () => {
    expect(
      legacyPermissionsConflict(vaultWith(DENY_ALL), MALFORMED, createPermissionWarningWriter()),
    ).toBe(true);
  });

  test("a malformed legacy file conflicts unless the stored text is its exact text", () => {
    expect(
      legacyPermissionsConflict(vaultWith(MALFORMED), null, createPermissionWarningWriter()),
    ).toBe(true);
    expect(
      legacyPermissionsConflict(vaultWith(MALFORMED), ALLOW_ALL, createPermissionWarningWriter()),
    ).toBe(true);
    expect(
      legacyPermissionsConflict(vaultWith(MALFORMED), MALFORMED, createPermissionWarningWriter()),
    ).toBe(false);
  });
});
