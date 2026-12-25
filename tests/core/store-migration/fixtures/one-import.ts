/**
 * Every state a second machine can meet a migrated vault in, generated from
 * what each of its parts can be: how far the first machine's migration went,
 * whether the records it imported are here, where the store lies, what is
 * left of the legacy tree and of its identity marker, and whether the second
 * machine works in the store already.
 *
 * {@link OneImport.lay} makes one state on a machine of its own (a process
 * remembers which store it switched to), {@link ROUTES} are the ways a
 * machine imports, and {@link itemsTwice} names the legacy items that are in
 * the store under more than one record.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { defaultConfigPath } from "../../../../src/core/config.ts";
import { openInstall } from "../../../../src/core/install/index.ts";
import { STORE_ROOT_ENV } from "../../../../src/core/store/constants.ts";
import { appendRecord } from "../../../../src/core/store/appender.ts";
import {
  MIGRATION_COHORT_KIND,
  MIGRATION_STREAM,
} from "../../../../src/core/store/switch-facts.ts";
import { recordFreshInstallSwitch } from "../../../../src/core/store/fresh-switch.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import type { StoreRecord } from "../../../../src/core/store-engine/index.ts";
import { openStoreMigration } from "../../../../src/core/store-migration/index.ts";
import { MIGRATION_HOST } from "../../../helpers/store-migration-operations.ts";
import { markerOperation, migrationSite } from "../../../helpers/store-migration-site.ts";
import { AUTO_MIGRATION_OUTCOME, runAutoStoreMigration } from "./auto-worker.ts";
import { migrateStore, removeLegacy, rollback } from "./outcome.ts";
import { isOwnLine } from "./own-lines.ts";
import { makeVaultFleet, type VaultMachine } from "./vault-fleet.ts";

const FAST = { settleMs: 0 } as const;

/**
 * The first machine's migration, as its settings tell it: its end, the
 * removal of its tree, its rollback, nothing yet, or a second vault that
 * another device migrated into the same store.
 */
const HISTORIES = [
  "unfinished",
  "settings missing",
  "done",
  "two vaults",
  "tree removed",
  "rolled back",
] as const;
const IMPORTS = ["imports here", "imports missing"] as const;
const PLACES = ["store inside", "store outside"] as const;
const TREES = ["no tree", "empty tree", "tree with marker", "tree without marker"] as const;
const MACHINES = ["file machine", "store machine"] as const;

export interface State {
  readonly history: (typeof HISTORIES)[number];
  readonly imports: (typeof IMPORTS)[number];
  readonly place: (typeof PLACES)[number];
  readonly tree: (typeof TREES)[number];
  readonly machine: (typeof MACHINES)[number];
}

export const STATES: ReadonlyArray<State> = HISTORIES.flatMap(
  (history) =>
    IMPORTS.flatMap((imports) =>
      PLACES.flatMap((place) =>
        TREES.flatMap((tree) =>
          MACHINES.map((machine) => ({ history, imports, place, tree, machine })),
        ),
      ),
    ),
  // With neither its settings nor its imports nothing here tells of the first machine.
).filter((s) => s.history !== "settings missing" || s.imports === "imports here");

const { bootstrapBrain } = await openInstall().brain();
const { runAutoTransition } = await openStoreMigration().transition();

/** This machine migrated the vault, moved its tree out, and has the vault at a new path now. */
export interface MovedState {
  readonly oldPath: "old path here" | "old path gone";
  readonly tree: State["tree"];
}

export const MOVED_STATES: ReadonlyArray<MovedState> = (
  ["old path here", "old path gone"] as const
).flatMap((oldPath) => TREES.map((tree) => ({ oldPath, tree })));

export const nameOf = (s: State): string =>
  [s.history, s.imports, s.place, s.tree, s.machine].join(", ");

/**
 * What a route came to: `imports` is that it went on, whatever there was to
 * import; `nothing` that the automatic migration has nothing to do.
 */
export type Answer = "imports" | "waits" | "refuses" | "nothing";

const command = ({ vault }: VaultMachine): Answer => {
  const outcome = migrateStore(vault, FAST);
  if (outcome.mode === "waiting") return "waits";
  if (!outcome.ok) throw new Error(`the command failed: ${JSON.stringify(outcome)}`);
  return "imports";
};

export const ROUTES: Readonly<
  Record<
    State["machine"],
    Readonly<Record<string, (machine: VaultMachine) => Answer | Promise<Answer>>>
  >
> = {
  "file machine": {
    command,
    automatic: async ({ vault }) => {
      const run = await runAutoStoreMigration(vault, { ...FAST, configPath: defaultConfigPath() });
      if (run.outcome === AUTO_MIGRATION_OUTCOME.waiting) return "waits";
      if (run.outcome === AUTO_MIGRATION_OUTCOME.applied) return "imports";
      if (run.outcome === AUTO_MIGRATION_OUTCOME.notNeeded) return "nothing";
      throw new Error(`the automatic migration came to ${run.outcome}: ${run.error}`);
    },
    "brain init, then command": (machine) => {
      try {
        bootstrapBrain(machine.vault, {
          configPath: defaultConfigPath(),
          ...markerOperation(),
        });
      } catch {
        return "refuses";
      }
      return command(machine);
    },
  },
  "store machine": {
    command,
    "late import": ({ vault, name, root }) => {
      const store = openStore({ root: root(), device: name });
      const run = runAutoTransition({
        store,
        vault,
        agent: "t",
        at: migrationSite(),
        vaultId: null,
        trigger: "worker",
        preferenceText: MIGRATION_HOST.preferenceText,
      });
      if (run.status === "waiting") return "waits";
      // Idle: nothing in the tree has changed since the last import.
      if (["imported", "idle", "no-legacy-devices"].includes(run.status)) return "imports";
      throw new Error(`the late import came to ${JSON.stringify(run)}`);
    },
  },
};

/** The legacy item a record was imported from, without the vault its key names. */
const itemOf = (r: StoreRecord): string | null => {
  const mark = r.body["migrated"] as Record<"key" | "sum" | "part", unknown> | undefined;
  return mark === undefined || isOwnLine(r)
    ? null
    : JSON.stringify([mark.key, mark.sum, mark.part]);
};

export function itemsTwice(machine: VaultMachine): string[] {
  const seen = new Map<string, number>();
  for (const r of machine.records()) {
    const item = itemOf(r);
    if (item !== null) seen.set(item, (seen.get(item) ?? 0) + 1);
  }
  return [...seen].filter(([, n]) => n > 1).map(([item]) => item);
}

/** `history` once everything the first machine wrote is here. */
export const completed = (history: State["history"]): State["history"] =>
  history === "unfinished" || history === "settings missing" ? "done" : history;

export interface OneImport {
  /** Make `state` on a second machine nothing has run on, and use that machine. */
  lay(state: State): VaultMachine;
  /** Make `state` on a machine of its own, which migrates its vault first, and use that machine. */
  layMoved(state: MovedState): Promise<VaultMachine>;
  /** Deliver what of the first machine's store had not come to `machine` yet. */
  deliver(state: State, machine: VaultMachine): void;
  /** Bring the old tree back to `machine`, without its marker: a copy tool overwrites no file. */
  bringTreeBack(machine: VaultMachine): void;
  /** Leave the process as it was between two tests. */
  rest(): void;
  cleanup(): void;
}

function filesBelow(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? filesBelow(join(dir, e.name)) : [join(dir, e.name)],
  );
}

/** Migrate the vault of `machine`, which makes its store in it. */
async function migrateFirst({ vault }: VaultMachine): Promise<void> {
  const run = await runAutoStoreMigration(vault, { ...FAST, configPath: defaultConfigPath() });
  if (run.outcome !== AUTO_MIGRATION_OUTCOME.applied) throw new Error(`not migrated: ${run.error}`);
}

/** The world of `count` calls of {@link OneImport.lay}. */
export async function makeOneImport(count: number): Promise<OneImport> {
  const names = Array.from({ length: count }, (_, i) => `dev-${i}`);
  const fleet = makeVaultFleet(["dev-a", ...names]);
  const a = fleet.machine("dev-a");
  const kept = (name: string): string => join(fleet.parent, "kept", name);
  a.use();
  await migrateFirst(a);
  const keep = (history: State["history"]): void =>
    cpSync(a.vaultStore, kept(history), { recursive: true, preserveTimestamps: true });
  keep("done");
  keep("unfinished");
  // The settings came as far as the record before the completion.
  for (const file of filesBelow(join(kept("unfinished"), "shared", "settings"))) {
    const lines = readFileSync(file, "utf8").split("\n");
    const end = lines.findIndex((line) => line.includes('"kind":"migration-done"'));
    if (end !== -1)
      writeFileSync(
        file,
        lines
          .slice(0, end)
          .map((line) => `${line}\n`)
          .join(""),
      );
  }
  cpSync(kept("done"), kept("settings missing"), { recursive: true, preserveTimestamps: true });
  rmSync(join(kept("settings missing"), "shared", "settings"), { recursive: true });
  cpSync(kept("done"), kept("two vaults"), { recursive: true, preserveTimestamps: true });
  appendRecord(openStore({ root: kept("two vaults"), device: "dev-other" }), {
    partition: "shared",
    stream: MIGRATION_STREAM,
    kind: MIGRATION_COHORT_KIND,
    agent: "t",
    body: { authority: "human", vault_id: "other-vault", devices: ["dev-other"] },
  });
  cpSync(join(a.vault, "Brain"), kept("tree"), { recursive: true, preserveTimestamps: true });
  cpSync(a.home, kept("first"), { recursive: true, preserveTimestamps: true });
  const removed = removeLegacy(a.vault, { force: true });
  if (!removed.removed) throw new Error(`not removed: ${removed.reason}`);
  keep("tree removed");
  rmSync(a.home, { recursive: true, force: true });
  cpSync(kept("first"), a.home, { recursive: true, preserveTimestamps: true });
  a.use();
  rollback(a.vault);
  keep("rolled back");

  const rootOf = (state: State, b: VaultMachine): string =>
    state.place === "store inside" ? b.vaultStore : join(b.home, "outside-store");
  const copyStore = (
    state: State,
    b: VaultMachine,
    from: State["history"],
    every: boolean,
  ): void => {
    for (const file of filesBelow(kept(from))) {
      const rel = file.slice(kept(from).length + 1);
      if (!every && !/[\\/]settings[\\/]/u.test(rel) && rel.endsWith(".jsonl")) continue;
      const to = join(rootOf(state, b), rel);
      mkdirSync(dirname(to), { recursive: true });
      cpSync(file, to, { preserveTimestamps: true });
    }
  };
  /** Put `tree` into the vault, as far as `state` has it. */
  const layTree = (vault: string, tree: State["tree"]): void => {
    if (tree === "no tree") return;
    mkdirSync(join(vault, "Brain"), { recursive: true });
    if (tree === "empty tree") return;
    cpSync(kept("tree"), join(vault, "Brain"), { recursive: true, preserveTimestamps: true });
    const marker = join(vault, "Brain", "vault-id.json");
    if (!existsSync(marker)) throw new Error("the kept tree has no marker");
    if (tree === "tree without marker") rmSync(marker);
  };
  let next = 0;
  return {
    async layMoved(state) {
      const b = fleet.machine(names[next++]!);
      b.use();
      await migrateFirst(b);
      const gone = removeLegacy(b.vault, { force: true });
      if (!gone.removed) throw new Error(`not removed: ${gone.reason}`);
      const vault = join(b.home, "moved", "vault");
      cpSync(b.vault, vault, { recursive: true, preserveTimestamps: true });
      rmSync(b.vault, { recursive: true });
      if (state.oldPath === "old path here") mkdirSync(b.vault);
      writeFileSync(defaultConfigPath(), `vault: ${vault}\ndevice_id: ${b.name}\n`);
      b.use();
      layTree(vault, state.tree);
      return { ...b, vault };
    },
    lay(state) {
      const b = fleet.machine(names[next++]!);
      // The device-local folder never travels, and this machine ran no old release.
      for (const name of ["Brain", ".open-second-brain"]) {
        rmSync(join(b.vault, name), { recursive: true, force: true });
      }
      copyStore(state, b, state.history, state.imports === "imports here");
      b.use();
      if (state.place === "store outside") process.env[STORE_ROOT_ENV] = rootOf(state, b);
      // Connected while the vault had no tree, as `o2b init --vault` does.
      if (state.machine === "store machine") {
        const recorded = recordFreshInstallSwitch({
          vault: b.vault,
          configPath: defaultConfigPath(),
        });
        if (recorded !== "recorded") throw new Error(`not connected: ${recorded}`);
      }
      layTree(b.vault, state.tree);
      return b;
    },
    deliver: (state, b) => copyStore(state, b, completed(state.history), true),
    bringTreeBack(b) {
      const marker = join("Brain", "vault-id.json");
      const had = existsSync(join(b.vault, marker));
      cpSync(kept("tree"), join(b.vault, "Brain"), {
        recursive: true,
        preserveTimestamps: true,
        force: false,
      });
      if (!had) rmSync(join(b.vault, marker));
    },
    rest: () => a.use(),
    cleanup: () => fleet.cleanup(),
  };
}
