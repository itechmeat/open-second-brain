/**
 * Who is told of the files an import left beside what the store holds: a run
 * nobody reads keeps them for the next one a person starts, and the doctor
 * names them until then.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { defaultConfigPath } from "../../../../src/core/config.ts";
import { openStoreMigration } from "../../../../src/core/store-migration/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import { pass } from "../../../helpers/doctor-runs.ts";
import { MIGRATION_HOST } from "../../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../../helpers/store-migration-site.ts";
import type { Machine } from "../../store-migration/fixtures/fleet.ts";
import {
  ahead,
  endFleet,
  FAST,
  file,
  HOUR,
  lateImport,
  migrate,
  PAGE,
  read,
  switched,
  switchedAndNext,
  sync,
  text,
  write,
} from "../../store-migration/fixtures/left-files.ts";
import { runMigration } from "../../store-migration/fixtures/migrate.ts";
import { rollback } from "../../store-migration/fixtures/outcome.ts";

const { runAutoTransition } = await openStoreMigration().transition();
const FILES_OLDER_THAN_STORE_CODE = "files-older-than-store";
const FILES_WAIT_FOR_STORE_CODE = "files-wait-for-store";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
afterEach(endFleet);

/** The import that runs by itself in the background. */
function runsByItself(m: Machine): ReturnType<typeof runAutoTransition> {
  m.use();
  return runAutoTransition({
    store: m.store(),
    vault: m.vault,
    agent: "tester",
    at: migrationSite(),
    vaultId: null,
    trigger: "worker",
    preferenceText: MIGRATION_HOST.preferenceText,
  });
}

/** What the doctor of `m` says of `code`. */
function advice(m: Machine, code: string, withholdsPrivate = false) {
  m.use();
  const result = pass(
    { vault: m.vault, configPath: defaultConfigPath() },
    { now: new Date(), withholdsPrivate },
  );
  expect([...result.errors, ...result.warnings].filter((issue) => issue.code === code)).toEqual([]);
  return (result.uncertain ?? []).filter((finding) => finding.code === code);
}

/** The doctor names `PAGE`, the number of files and the command, and below local reach only the command. */
function expectAdvice(m: Machine, code: string): void {
  const [local, ...more] = advice(m, code);
  expect(more).toEqual([]);
  expect(local?.message).toContain(`(1: ${PAGE})`);
  expect(local?.message).toContain("o2b brain migrate-store");
  const [remote] = advice(m, code, true);
  expect(remote?.message).not.toMatch(/terns|\(\d/);
  expect(remote?.message).toContain("o2b brain migrate-store");
}

describe("a file older than what the store holds", () => {
  test("is named by the doctor and by the next run of a person after an import that ran by itself", () => {
    const a = switched();
    write(a, text("the pier"));
    file(a, PAGE, text("the cove"), -HOUR);
    expect(runsByItself(a)).toMatchObject({ status: "imported", older_than_store: [PAGE] });
    expect(read(a)).toBe(text("the pier"));
    expectAdvice(a, FILES_OLDER_THAN_STORE_CODE);

    expect(lateImport(a).named).toEqual([PAGE]);
    expect(advice(a, FILES_OLDER_THAN_STORE_CODE)).toEqual([]);
    expect(lateImport(a).named).toEqual([]);
  });

  test("is named after the migration of a second machine that ran by itself", () => {
    const [a, b] = switchedAndNext();
    a.use();
    write(a, text("the pier"));
    sync(a, b);
    file(b, PAGE, text("the cove"), -HOUR);
    b.use();
    const result = runMigration(b.vault, { ...FAST, automatic: true });
    expect([result.ok, result.older_than_store]).toEqual([true, [PAGE]]);
    expectAdvice(b, FILES_OLDER_THAN_STORE_CODE);
    expect(lateImport(b).named).toEqual([PAGE]);
    expect(advice(b, FILES_OLDER_THAN_STORE_CODE)).toEqual([]);
  });

  test("is named once by the migration of a second machine a person ran", () => {
    const [a, b] = switchedAndNext();
    a.use();
    write(a, text("the pier"));
    sync(a, b);
    file(b, PAGE, text("the cove"), -HOUR);
    expect(lateImport(b).named).toEqual([PAGE]);
    expect(advice(b, FILES_OLDER_THAN_STORE_CODE)).toEqual([]);
    expect(lateImport(b).named).toEqual([]);
  });

  test.each([
    [
      "is edited and taken in",
      (m: Machine) => file(m, PAGE, text("the marsh"), 2 * HOUR),
      "the marsh",
    ],
    ["is gone", (m: Machine) => rmSync(join(m.vault, PAGE)), "the pier"],
  ])("is named no more once it %s", (_, change, stands) => {
    const a = switched();
    file(a, PAGE, text("the reef"), -3 * HOUR);
    lateImport(a);
    write(a, text("the pier"));
    file(a, PAGE, text("the cove"), -HOUR);
    expect(runsByItself(a)).toMatchObject({ older_than_store: [PAGE] });
    expectAdvice(a, FILES_OLDER_THAN_STORE_CODE);

    change(a);
    runsByItself(a);
    expect(read(a)).toBe(text(stands));
    expect(advice(a, FILES_OLDER_THAN_STORE_CODE)).toEqual([]);
    expect(lateImport(a).named).toEqual([]);
  });

  test("is not named again after a rollback, which puts it into the folder its report names", () => {
    const a = switched();
    write(a, text("the pier"));
    file(a, PAGE, text("the cove"), -HOUR);
    runsByItself(a);
    rollback(a.vault);
    a.use();
    const again = runMigration(a.vault, FAST);
    expect([again.ok, again.older_than_store]).toEqual([true, undefined]);
    expect(lateImport(a).named).toEqual([]);
  });
});

test("a file that waits for a text of the store is named by the doctor while it waits", () => {
  const [a, b] = switchedAndNext();
  a.use();
  file(a, PAGE, text("the dunes"), -3 * HOUR);
  lateImport(a);
  sync(a, b);
  migrate(b);
  sync(b, a);
  a.use();
  write(a, text(`the pier${" and the marsh".repeat(20_000)}`));
  sync(a, b, (rel) => !rel.includes("blob"));
  file(b, PAGE, text("the cove"), -HOUR);
  expect(ahead(HOUR, () => runsByItself(b))).toMatchObject({ waiting_for_store: [PAGE] });
  expectAdvice(b, FILES_WAIT_FOR_STORE_CODE);
  expect(advice(b, FILES_OLDER_THAN_STORE_CODE)).toEqual([]);
  sync(a, b);
  expect(ahead(2 * HOUR, () => lateImport(b)).named).toEqual([PAGE]);
  expect(advice(b, FILES_WAIT_FOR_STORE_CODE)).toEqual([]);
});
