/**
 * What changes between a check and the step it guards: a page edited after
 * its copy reached the archive, a brain folder that becomes a link while a
 * rollback imports, a store configured anew while a repair or a migration
 * waits. Each step looks again right before it writes, and stops there.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  cpSync,
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { readMigrationGate } from "../../../src/core/migration-gate.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { StoreWriteError } from "../../../src/core/store/store-write.ts";
import { repairLaneEntryIds } from "../../../src/core/store-migration/lane-id-repair.ts";
import { MigrationGateBusyError } from "../../../src/core/store-migration/quiesce.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { dream } from "../../helpers/dream.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { UNDO_OPERATIONS } from "../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";
import { makeFleet, type Fleet, type Machine } from "./fixtures/fleet.ts";
import { runMigration } from "./fixtures/migrate.ts";
import { removeLegacyTree, rollback } from "./fixtures/outcome.ts";
import { stopFs, treeOf, type StoppedFs } from "./fixtures/stopped-fs.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let fleet: Fleet | null = null;
let faults: StoppedFs | null = null;
afterEach(() => {
  faults?.restore();
  faults = null;
  fleet?.cleanup();
  fleet = null;
});

function machine(): Machine {
  fleet = makeFleet(["dev-a"]);
  const a = fleet.machine("dev-a");
  a.use();
  return a;
}

function switched(): Machine {
  const a = machine();
  expect(runMigration(a.vault, { settleMs: 0 }).ok).toBe(true);
  a.use();
  return a;
}

/** A second store of this machine, empty. */
function otherStore(): string {
  const root = join(fleet!.parent, "other-store");
  initStore({ root });
  return root;
}

const recordsIn = (root: string): number =>
  ["shared", "private"].flatMap((partition) =>
    readPartition(join(root, partition)).flatMap((shard) => shard.all),
  ).length;

test("a page edited after its copy reached the archive is not deleted from the vault", () => {
  const a = switched();
  const page = join(a.vault, "Brain", "preferences", "pref-open.md");
  let edited = false;
  // The vault on a volume of its own: the first original to go is the moment
  // every copy is made.
  faults = stopFs(0, [], a.vault, (name, paths) => {
    if (edited || name !== "unlinkSync" || !paths[0]!.startsWith(join(a.vault, "Brain"))) return;
    edited = true;
    writeFileSync(page, `${readFileSync(page, "utf8")}\nEdited late.\n`);
  });
  expect(() =>
    removeLegacyTree(a.vault, a.store(), {
      agent: "tester",
      force: true,
      now: new Date("2026-11-08T10:00:00.000Z"),
    }),
  ).toThrow("changed while it was moved");
  expect(edited).toBe(true);
  expect(readFileSync(page, "utf8")).toContain("Edited late.");
});

test.skipIf(IS_WINDOWS)(
  "a brain folder that becomes a link while a rollback imports is refused, and nothing beyond it changes",
  () => {
    const a = switched();
    a.write(
      "Brain/preferences/pref-late.md",
      "---\nid: pref-late\nprinciple: Late rule\nstatus: active\n---\nBody.\n",
    );
    const brain = join(a.vault, "Brain");
    const outside = join(fleet!.parent, "outside");
    let before: Map<string, string> | null = null;
    const swap = (): void => {
      if (before !== null) return;
      cpSync(brain, outside, { recursive: true });
      writeFileSync(join(outside, "pinned.md"), "The text of another place.\n");
      renameSync(brain, join(fleet!.parent, "moved"));
      symlinkSync(outside, brain);
      before = treeOf(outside);
    };
    // The late page is converted by these operations, inside the import.
    const preferenceText = Object.fromEntries(
      Object.entries(UNDO_OPERATIONS.preferenceText).map(([name, value]) => [
        name,
        typeof value !== "function"
          ? value
          : (...args: unknown[]) => {
              const result = (value as (...a: unknown[]) => unknown)(...args);
              swap();
              return result;
            },
      ]),
    ) as unknown as typeof UNDO_OPERATIONS.preferenceText;
    expect(() => rollback(a.vault, { preferenceText })).toThrow();
    expect(before).not.toBeNull();
    expect(treeOf(outside)).toEqual(before!);
  },
);

describe("a store configured anew", () => {
  /** A page an earlier release filed under the id of the file beside it. */
  function misfiled(a: Machine): void {
    appendRecord(a.store(), {
      partition: "shared",
      stream: "events",
      kind: "lane-entry",
      agent: "tester",
      body: {
        authority: "agent",
        lane: "entities",
        entry: "x.json",
        fields: { kind: "note" },
        text: "Page.\n",
        migrated: { key: "Brain/entities/x.json.md", sum: "a".repeat(64) },
      },
    });
  }

  test("between the read and the write of a lane id repair receives none of its records", () => {
    const a = machine();
    misfiled(a);
    const other = otherStore();
    const own = recordsIn(a.storeRoot);
    const site = migrationSite();
    const at = {
      ...site,
      // The first thing the repair asks once it has the store it reads.
      device: () => {
        process.env[STORE_ROOT_ENV] = other;
        return site.device();
      },
    };
    expect(() => repairLaneEntryIds(null, at)).toThrow(StoreWriteError);
    expect(recordsIn(other)).toBe(0);
    expect(recordsIn(a.storeRoot)).toBe(own);
  });

  test("while a migration waits for its gate stops it before its first write", () => {
    const a = machine();
    const other = otherStore();
    const own = recordsIn(a.storeRoot);
    const tree = treeOf(a.vault);
    expect(() =>
      runMigration(a.vault, {
        settleMs: 0,
        hooks: {
          beforeGate: () => {
            process.env[STORE_ROOT_ENV] = other;
          },
        },
      }),
    ).toThrow(MigrationGateBusyError);
    expect(recordsIn(other)).toBe(0);
    expect(recordsIn(a.storeRoot)).toBe(own);
    expect(treeOf(a.vault)).toEqual(tree);
    expect(readMigrationGate()).toBeNull();
  });
});

test("a dream pass names a lane id repair that failed, and goes on", () => {
  const a = switched();
  appendRecord(a.store(), {
    partition: "shared",
    stream: "events",
    kind: "lane-entry",
    agent: "tester",
    body: {
      authority: "agent",
      lane: "entities",
      entry: "x.json",
      fields: { kind: "note" },
      text: "Page.\n",
      migrated: { key: "Brain/entities/x.json.md", sum: "a".repeat(64) },
    },
  });
  // A folder where the repair records its pass: its last write fails.
  const marker = join(a.store().deviceStateDir, "lane-ids-repaired.json");
  rmSync(marker, { force: true });
  cpSync(join(a.vault, "Brain", "preferences"), marker, { recursive: true });
  const summary = dream(a.vault, { agentName: "tester" });
  const named = summary.warnings.filter((w) => w.code === "lane-id-repair-failed");
  expect(named).toHaveLength(1);
  expect(named[0]!.message).toContain("the next pass tries again");
  expect(existsSync(marker)).toBe(true);
});
