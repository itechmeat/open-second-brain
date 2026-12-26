/**
 * What a pass writes while the brain is stopped. A frozen vault gets no
 * content record from a page, with the view folder inside the vault as
 * well as outside it, and the edited page stays as the owner left it. A
 * held migration gate refuses a pass into a view folder inside the vault,
 * and a pass into one outside changes no file of the vault. Each case first shows that the same pass stores the edit on a free vault.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { resetFreezeMarkerCache } from "../../../src/core/store/freeze-gate.ts";
import { openPolicy } from "../../../src/core/brain/policy/index.ts";
import { resetVaultIdentityPins } from "../../../src/core/brain/vault-identity.ts";
import { holdMigrationGate, releaseMigrationGate } from "../../../src/core/migration-gate.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { VIEW_TARGET_ENV } from "../../../src/core/paths/index.ts";
import {
  runViewPass,
  type ViewPassOptions,
  type ViewPassReport,
} from "../../../src/core/view/render.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { treeEntries } from "../../helpers/vault-digest.ts";
import { partitionRecords, switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { seedPreference, seedSetting } from "./fixtures/seed.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

const SEEDED = Date.UTC(2026, 10, 6, 10, 0, 0);
const RUN = "run-view-gate";

let env: StoreEnv | undefined;
const savedTarget = process.env[VIEW_TARGET_ENV];

function forget(): void {
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
}

afterEach(() => {
  env?.cleanup();
  env = undefined;
  if (savedTarget === undefined) delete process.env[VIEW_TARGET_ENV];
  else process.env[VIEW_TARGET_ENV] = savedTarget;
  forget();
});

interface Bed {
  readonly env: StoreEnv;
  readonly view: string;
  readonly page: string;
  readonly seedLater: () => void;
  readonly pass: (
    hooks?: ViewPassOptions["hooks"],
    more?: Partial<ViewPassOptions>,
  ) => ViewPassReport;
  /** Every record of the store the owner's edit of a page could have made. */
  readonly humanRecords: () => number;
}

/** A machine that writes the view, with one rule rendered. */
function bed(keepsPages: boolean, inVault: boolean): Bed {
  env = makeStoreEnv("o2b-view-stopped-", { dualWrite: false, legacyTree: keepsPages });
  const e = env;
  const view = inVault ? join(e.vault, "Memory view") : join(e.parent, "view");
  process.env[VIEW_TARGET_ENV] = view;
  if (!keepsPages) switchDevice(e.storeRoot);
  forget();
  const store = () => openStore({ root: e.storeRoot, device: "dev-a" });
  seedPreference(store(), SEEDED, "pref-a", { principle: "Rule A.", status: "confirmed" });
  claimViewWriter(store(), { agent: "t" });
  const pass = (hooks?: ViewPassOptions["hooks"], more: Partial<ViewPassOptions> = {}) =>
    runViewPass(store(), {
      ...(hooks !== undefined ? { hooks } : {}),
      ...more,
      pulse: VIEW_PULSE,
      board: VIEW_BOARD,
      rules: VIEW_RULES,
      topics: VIEW_TOPICS,
      target: view,
      vault: e.vault,
      agent: "t",
    });
  pass();
  expect(pass().status).toBe("rendered");
  return {
    env: e,
    view,
    page: join(view, "about-me.md"),
    pass,
    seedLater: () =>
      seedPreference(store(), SEEDED + 9, "pref-b", { principle: "Rule B.", status: "confirmed" }),
    humanRecords: () =>
      partitionRecords(e.storeRoot, "shared").filter(
        (r) => r.kind === "view-replaced" || r.body["authority"] === "human",
      ).length,
  };
}

function editPage(b: Bed): string {
  const text = readFileSync(b.page, "utf8");
  expect(text).toContain("- Rule A.");
  const edited = text.replace("- Rule A.", "- Rule A, in my words.");
  writeFileSync(b.page, edited);
  return edited;
}

const freezing = (e: StoreEnv) =>
  openPolicy({
    vault: e.vault,
    configPath: e.configPath,
    deviceProvider: () => "dev-a",
  }).freeze();

const freeze = async (e: StoreEnv): Promise<void> =>
  void (await freezing(e)).freezeVault({ agent: "@operator", reason: "hold" });

const unfreeze = async (e: StoreEnv): Promise<void> => {
  (await freezing(e)).unfreezeVault({ agent: "@operator" });
  resetFreezeMarkerCache();
};

const MACHINES = [
  ["switched machine", false],
  ["machine that keeps its pages", true],
] as const;
const FOLDERS = [
  ["inside the vault", true],
  ["outside the vault", false],
] as const;
const CASES = MACHINES.flatMap(([machine, keeps]) =>
  FOLDERS.map(([place, inside]) => [machine, place, keeps, inside] as const),
);

describe("a frozen vault", () => {
  test.each(CASES)(
    "on a %s with the view folder %s takes no edit",
    async (_m, _p, keepsPages, inVault) => {
      const b = bed(keepsPages, inVault);
      const before = b.humanRecords();
      const edited = editPage(b);
      await freeze(b.env);
      expect(() => b.pass()).toThrow(/frozen/);
      expect(b.humanRecords()).toBe(before);
      expect(readFileSync(b.page, "utf8")).toBe(edited);

      await unfreeze(b.env);
      expect(b.pass().status).toBe("rendered");
      expect(b.humanRecords()).toBeGreaterThan(before);
      expect(readFileSync(b.page, "utf8")).toContain("in my words");
    },
  );

  test.each(CASES)(
    "on a %s with the view folder %s still gets its pages",
    async (_m, _p, keepsPages, inVault) => {
      const b = bed(keepsPages, inVault);
      b.seedLater();
      await freeze(b.env);
      const report = b.pass();
      expect(
        report.status === "rendered" && report.pages.find((p) => p.page === "about-me.md"),
      ).toMatchObject({ status: "written" });
      expect(readFileSync(b.page, "utf8")).toContain("- Rule B.");
    },
  );
});

test("a pass on a frozen vault whose time ends on a board file still fails with the refusal", async () => {
  const b = bed(false, false);
  const store = openStore({ root: b.env.storeRoot, device: "dev-a" });
  seedSetting(store, SEEDED + 9, "board.vault_board", "on");
  b.pass();
  const board = join(b.view, "board.md");
  editPage(b);
  writeFileSync(board, `${readFileSync(board, "utf8")}\nmy own line\n`);
  await freeze(b.env);
  let late = 0;
  const pass = () =>
    b.pass(undefined, {
      now: () => Date.now() + late,
      readUntilMs: Date.now() + 60_000,
      // Asked first between two pages, when the store has been read.
      shouldStop: () => {
        late = 120_000;
        return false;
      },
    });
  expect(pass).toThrow(/frozen/);
  expect(late).toBeGreaterThan(0);
});

test("a frozen vault the pass was given by its configuration takes no edit under another brain's environment", async () => {
  env = makeStoreEnv("o2b-view-stopped-", { dualWrite: false, legacyTree: false });
  const e = env;
  delete process.env[STORE_ROOT_ENV];
  delete process.env[VIEW_TARGET_ENV];
  const view = join(e.parent, "view");
  writeFileSync(e.configPath, `vault: ${e.vault}\nstore_root: ${e.storeRoot}\n`);
  const other = join(e.parent, "other");
  initStore({ root: join(other, "store"), partitions: ["shared", "private"] });
  writeFileSync(
    join(other, "config.yaml"),
    `vault: ${join(other, "vault")}\nstore_root: ${join(other, "store")}\n`,
  );
  forget();
  const store = openStore({ root: e.storeRoot, device: "dev-a" });
  seedPreference(store, SEEDED, "pref-a", { principle: "Rule A.", status: "confirmed" });
  claimViewWriter(store, { agent: "t" });
  const pass = () =>
    runViewPass(store, {
      pulse: VIEW_PULSE,
      board: VIEW_BOARD,
      rules: VIEW_RULES,
      topics: VIEW_TOPICS,
      target: view,
      vault: e.vault,
      agent: "t",
      configPath: e.configPath,
    });
  pass();
  pass();
  await freeze(e);
  const page = join(view, "about-me.md");
  const edited = readFileSync(page, "utf8").replace("- Rule A.", "- Rule A, in my words.");
  writeFileSync(page, edited);

  process.env["OPEN_SECOND_BRAIN_CONFIG"] = join(other, "config.yaml");
  forget();
  expect(pass).toThrow(/frozen/);
  expect(readFileSync(page, "utf8")).toBe(edited);
});

describe("a held migration gate", () => {
  test.each(CASES)(
    "on a %s with the view folder %s changes no file of the vault",
    (_m, _p, keepsPages, inVault) => {
      const b = bed(keepsPages, inVault);
      b.seedLater();
      holdMigrationGate(b.env.vault, RUN);
      const before = treeEntries(b.env.vault);
      if (inVault) expect(() => b.pass()).toThrow(/migration/);
      else expect(b.pass().status).toBe("rendered");
      expect([...treeEntries(b.env.vault)]).toEqual([...before]);
      releaseMigrationGate(b.env.vault, RUN);
      expect(b.pass().status).toBe("rendered");
      expect(readFileSync(b.page, "utf8")).toContain("- Rule B.");
    },
  );

  test.each([[true], [false]])(
    "takes no edit on a machine that keeps its pages (folder inside: %p)",
    (inVault) => {
      const b = bed(true, inVault);
      const before = b.humanRecords();
      const edited = editPage(b);
      holdMigrationGate(b.env.vault, RUN);
      forget();
      expect(() => b.pass()).toThrow(/migration/);
      expect(b.humanRecords()).toBe(before);
      expect(readFileSync(b.page, "utf8")).toBe(edited);
      releaseMigrationGate(b.env.vault, RUN);
      forget();
      b.pass();
      expect(b.humanRecords()).toBeGreaterThan(before);
    },
  );

  test.each([
    ["switched machine", false],
    ["machine that keeps its pages", true],
  ])(
    "that closes during a pass on a %s stops every later page, the pulse page too",
    (_m, keeps) => {
      const b = bed(keeps, true);
      b.seedLater();
      // No page of the board yet: the pass would make it.
      unlinkSync(join(b.view, "pulse.md"));
      let open: Map<string, unknown> | undefined;
      expect(() =>
        b.pass({
          beforeCapture: () => {
            if (open !== undefined) return;
            open = new Map(treeEntries(b.env.vault));
            holdMigrationGate(b.env.vault, RUN);
          },
        }),
      ).toThrow(/migration/);
      const after = new Map<string, unknown>(treeEntries(b.env.vault));
      const changed = [...after].filter(
        ([rel, entry]) => rel.endsWith(".md") && !Bun.deepEquals(open!.get(rel), entry),
      );
      // Only the page whose replacement had begun.
      expect(changed).toHaveLength(1);
      expect(existsSync(join(b.view, "pulse.md"))).toBe(false);

      releaseMigrationGate(b.env.vault, RUN);
      expect(b.pass().status).toBe("rendered");
      expect(readFileSync(join(b.view, "rules.md"), "utf8")).toContain("Rule B.");
      expect(existsSync(join(b.view, "pulse.md"))).toBe(true);
    },
  );

  test("left over on a switched machine holds nothing of a folder outside the vault", () => {
    const b = bed(false, false);
    const before = b.humanRecords();
    editPage(b);
    holdMigrationGate(b.env.vault, RUN);
    forget();
    expect(b.pass().status).toBe("rendered");
    expect(b.humanRecords()).toBeGreaterThan(before);
    releaseMigrationGate(b.env.vault, RUN);
  });
});
