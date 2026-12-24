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
import { recordFreshInstallSwitch } from "../../../../src/core/store/fresh-switch.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import type { StoreRecord } from "../../../../src/core/store-engine/index.ts";
import { openStoreMigration } from "../../../../src/core/store-migration/index.ts";
import { MIGRATION_HOST } from "../../../helpers/store-migration-operations.ts";
import { markerOperation, migrationSite } from "../../../helpers/store-migration-site.ts";
import { AUTO_MIGRATION_OUTCOME, runAutoStoreMigration } from "./auto-worker.ts";
import { migrateStore, removeLegacy, rollback } from "./outcome.ts";
import { makeVaultFleet, type VaultMachine } from "./vault-fleet.ts";

const FAST = { settleMs: 0 } as const;

/** The first machine's migration, as its settings tell it: its end, the removal of its tree, its rollback. */
const HISTORIES = ["unfinished", "done", "tree removed", "rolled back"] as const;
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

export const STATES: ReadonlyArray<State> = HISTORIES.flatMap((history) =>
  IMPORTS.flatMap((imports) =>
    PLACES.flatMap((place) =>
      TREES.flatMap((tree) =>
        MACHINES.map((machine) => ({ history, imports, place, tree, machine })),
      ),
    ),
  ),
);

const { bootstrapBrain } = await openInstall().brain();
const { runAutoTransition } = await openStoreMigration().transition();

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
  return mark === undefined || r.body["event_type"] === "snapshot"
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

export interface OneImport {
  /** Make `state` on a second machine nothing has run on, and use that machine. */
  lay(state: State): VaultMachine;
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

/** The world of `count` calls of {@link OneImport.lay}. */
export async function makeOneImport(count: number): Promise<OneImport> {
  const names = Array.from({ length: count }, (_, i) => `dev-${i}`);
  const fleet = makeVaultFleet(["dev-a", ...names]);
  const a = fleet.machine("dev-a");
  const kept = (name: string): string => join(fleet.parent, "kept", name);
  a.use();
  const run = await runAutoStoreMigration(a.vault, { ...FAST, configPath: defaultConfigPath() });
  if (run.outcome !== AUTO_MIGRATION_OUTCOME.applied) throw new Error(`not migrated: ${run.error}`);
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
  let next = 0;
  return {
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
      if (state.tree === "no tree") return b;
      mkdirSync(join(b.vault, "Brain"), { recursive: true });
      if (state.tree === "empty tree") return b;
      cpSync(kept("tree"), join(b.vault, "Brain"), { recursive: true, preserveTimestamps: true });
      const marker = join(b.vault, "Brain", "vault-id.json");
      if (!existsSync(marker)) throw new Error("the kept tree has no marker");
      if (state.tree === "tree without marker") rmSync(marker);
      return b;
    },
    deliver: (state, b) =>
      copyStore(state, b, state.history === "unfinished" ? "done" : state.history, true),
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
