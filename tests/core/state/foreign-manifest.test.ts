/**
 * A state move manifest another release wrote: a `schema_version` or a
 * `source_type` this release does not know refuses the way back before
 * anything is read into a plan, and nothing in either root changes. The
 * manifest is sealed again after each change, so the refusal is of its
 * form and not of a broken digest.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { sealWithDigest } from "../../../src/core/integrity/index.ts";
import {
  applyStateMigration,
  MIGRATION_MANIFEST_FILE,
  planStateMigration,
  planStateRollback,
  StateMigrationError,
} from "../../../src/core/store-migration/state-migrate.ts";
import { STATE_SURFACE_ID, STATE_SURFACES } from "../../../src/core/state/surfaces.ts";
import type { OwnerCopies } from "../../../src/core/store-migration/destinations.ts";
import { OWNER_COPIES } from "../../helpers/store-migration-operations.ts";
import { digestVaultTree } from "../../helpers/vault-digest.ts";

const temps: string[] = [];

afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "o2b-foreign-manifest-"));
  temps.push(dir);
  return dir;
}

/** Older forms of the operation take the plan alone; a later one the owner protection too. */
const apply = applyStateMigration as (
  plan: ReturnType<typeof planStateMigration>,
  owner: OwnerCopies,
) => unknown;

/** A vault whose state was moved, and the root it was moved to. */
function movedVault(): { vault: string; destination: string } {
  const vault = tempDir();
  const surface = STATE_SURFACES.find((s) => s.id === STATE_SURFACE_ID.searchIndex)!;
  const path = surface.derive(vault, null);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "index-bytes");
  const destination = join(tempDir(), "state");
  apply(planStateMigration({ vault, destination, env: {}, config: {} }), OWNER_COPIES);
  return { vault, destination };
}

function editManifest(destination: string, change: Record<string, unknown>): void {
  const path = join(destination, MIGRATION_MANIFEST_FILE);
  const body = { ...JSON.parse(readFileSync(path, "utf8")), ...change, digest: undefined };
  // Read back, so a field given as undefined is absent from what is sealed.
  const absent = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
  writeFileSync(path, `${JSON.stringify(sealWithDigest(absent), null, 2)}\n`);
}

const digests = (vault: string, destination: string): string[] =>
  [vault, destination].map((root) => digestVaultTree(root, { mtime: true }));

describe("a state move manifest this release does not know", () => {
  test.each([
    ["a newer schema_version", { schema_version: 99 }, /declares schema_version 99/],
    ["a schema_version of another type", { schema_version: "1" }, /declares schema_version 1/],
    ["no schema_version", { schema_version: undefined }, /declares schema_version undefined/],
    ["another source_type", { source_type: "team-share" }, /was taken from a team-share/],
    ["no source_type", { source_type: undefined }, /was taken from a undefined/],
  ])("%s is refused and neither root changes", (_name, change, message) => {
    const { vault, destination } = movedVault();
    editManifest(destination, change);
    const before = digests(vault, destination);
    const plan = (): unknown => planStateRollback({ destination });
    expect(plan).toThrow(StateMigrationError);
    expect(plan).toThrow(message);
    expect(digests(vault, destination)).toEqual(before);
    expect(readdirSync(destination)).toContain(MIGRATION_MANIFEST_FILE);
  });

  test("the same edit with the known values still plans: the refusal is of the form alone", () => {
    const { destination } = movedVault();
    editManifest(destination, {});
    expect(planStateRollback({ destination }).refusals).toEqual([]);
  });
});
