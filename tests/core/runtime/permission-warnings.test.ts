/**
 * The host warning writer of the permissions document: one emission for
 * one store through the loader, the parser and both legacy conflict
 * predicates, and one emission for each of two stores with the same
 * defect.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  loadPermissionsDocument,
  parsePermissionsDocumentText,
  PERMISSIONS_DOCUMENT_REL,
} from "../../../src/core/brain/policy/permissions/document.ts";
import {
  denyRulesOutside,
  legacyPermissionsConflict,
} from "../../../src/core/brain/policy/permissions/legacy-conflict.ts";
import {
  createPermissionWarningWriter,
  permissionWarningScope,
  permissionWarningSinkFor,
  permissionWarningWriterFor,
} from "../../../src/core/runtime/permission-warnings.ts";
import { storesStateDir } from "../../../src/core/store/store-paths.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

const mkTemp = tempDirs();
const DEFECTIVE = "version: 1\ndefault_action: allow\nfuture_key: 1\n";
const CONFIG_ENV = "OPEN_SECOND_BRAIN_CONFIG";

const SWITCH_MARKER_FILE = "store-only.json";

const savedConfig = process.env[CONFIG_ENV];
const envs: StoreEnv[] = [];
afterEach(() => {
  for (const e of envs.splice(0).toReversed()) e.cleanup();
  if (savedConfig === undefined) delete process.env[CONFIG_ENV];
  else process.env[CONFIG_ENV] = savedConfig;
});

function freshVault(prefix: string): { vault: string; docPath: string } {
  const vault = mkTemp(prefix);
  const docPath = join(vault, ...PERMISSIONS_DOCUMENT_REL.split("/"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
  writeFileSync(docPath, DEFECTIVE, "utf8");
  return { vault, docPath };
}

function captureWarnings(fn: () => void): string[] {
  const lines: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array): boolean => {
    lines.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  }) as typeof process.stderr.write;
  try {
    fn();
  } finally {
    process.stderr.write = original;
  }
  return lines;
}

describe("permission warning writers", () => {
  test("one emission for one store through the loader, the parser and both predicates", () => {
    const { vault, docPath } = freshVault("o2b-perm-warn-one-");
    const writer = permissionWarningWriterFor(vault);
    const warnings = captureWarnings(() => {
      const loaded = loadPermissionsDocument(vault, writer);
      expect(loaded.document).not.toBeNull();
      parsePermissionsDocumentText(DEFECTIVE, docPath, writer);
      expect(legacyPermissionsConflict(vault, null, writer)).toBe(false);
      expect(denyRulesOutside(loaded.document, null, writer)).toBe(false);
    });
    const text = warnings.join("");
    expect(text.match(/future_key/g)?.length).toBe(1);
    expect(text).toContain(docPath);
    expect(text).toContain("unknown field ignored (forward-compat)");
  });

  test("two stores with the same defect each emit once, and a fresh writer emits again", () => {
    const first = freshVault("o2b-perm-warn-store-a-");
    const second = freshVault("o2b-perm-warn-store-b-");
    const warnings = captureWarnings(() => {
      loadPermissionsDocument(first.vault, permissionWarningWriterFor(first.vault));
      loadPermissionsDocument(second.vault, permissionWarningWriterFor(second.vault));
      loadPermissionsDocument(first.vault, permissionWarningWriterFor(first.vault));
    });
    const text = warnings.join("");
    expect(text.match(/future_key/g)?.length).toBe(2);
    expect(text).toContain(first.docPath);
    expect(text).toContain(second.docPath);
    const fresh = captureWarnings(() => {
      loadPermissionsDocument(first.vault, createPermissionWarningWriter());
    });
    expect(fresh.join("").match(/future_key/g)?.length).toBe(1);
  });

  test("two store-only scopes that read the shared setting under one label each emit once", () => {
    const label = "shared setting permissions.document";
    const first = mkTemp("o2b-perm-warn-label-a-");
    const second = mkTemp("o2b-perm-warn-label-b-");
    const warnings = captureWarnings(() => {
      parsePermissionsDocumentText(DEFECTIVE, label, permissionWarningWriterFor(first));
      parsePermissionsDocumentText(DEFECTIVE, label, permissionWarningWriterFor(second));
      parsePermissionsDocumentText(DEFECTIVE, label, permissionWarningWriterFor(first));
    });
    expect(warnings.join("").match(/future_key/g)?.length).toBe(2);
  });

  test("one writer is kept per scope", () => {
    const scope = mkTemp("o2b-perm-warn-scope-");
    expect(permissionWarningWriterFor(scope)).toBe(permissionWarningWriterFor(scope));
    expect(permissionWarningWriterFor(scope)).not.toBe(
      permissionWarningWriterFor(`${scope}-other`),
    );
  });
  test("a sink that names no configuration shares the writer of the default configuration", () => {
    const home = mkTemp("o2b-perm-warn-default-");
    const configPath = join(home, "config.yaml");
    process.env[CONFIG_ENV] = configPath;
    const label = join(home, "shared setting permissions.document");
    const warnings = captureWarnings(() => {
      parsePermissionsDocumentText(DEFECTIVE, label, permissionWarningSinkFor(null));
      parsePermissionsDocumentText(DEFECTIVE, label, permissionWarningSinkFor(null, configPath));
      parsePermissionsDocumentText(DEFECTIVE, label, permissionWarningSinkFor(null, null));
    });
    expect(warnings.join("").match(/future_key/g)?.length).toBe(1);
  });

  test("a vault whose layout cannot be told keeps its warning instead of failing the read", () => {
    const home = mkTemp("o2b-perm-warn-unexaminable-");
    const vault = join(home, "vault");
    writeFileSync(vault, "not a directory\n", "utf8");
    const configPath = join(home, "config.yaml");
    const label = join(home, "permissions.yaml");
    const warnings = captureWarnings(() => {
      parsePermissionsDocumentText(DEFECTIVE, label, permissionWarningSinkFor(vault, configPath));
    });
    expect(warnings.join("").match(/future_key/g)?.length).toBe(1);
  });
  test("naming the store scope of a switched machine persists no switch marker", () => {
    const e = makeStoreEnv("o2b-perm-warn-switched-");
    envs.push(e);
    switchDevice(e.storeRoot);
    const marker = join(storesStateDir(), SWITCH_MARKER_FILE);
    const markerBefore = existsSync(marker) ? readFileSync(marker, "utf8") : null;
    const label = join(e.storeRoot, "shared setting permissions.document");
    const warnings = captureWarnings(() => {
      parsePermissionsDocumentText(
        DEFECTIVE,
        label,
        permissionWarningSinkFor(e.vault, e.configPath),
      );
    });
    expect(warnings.join("").match(/future_key/g)?.length).toBe(1);
    expect(permissionWarningScope(e.vault, e.configPath)).not.toBe(e.vault);
    expect(existsSync(marker) ? readFileSync(marker, "utf8") : null).toBe(markerBefore);
  });
});
