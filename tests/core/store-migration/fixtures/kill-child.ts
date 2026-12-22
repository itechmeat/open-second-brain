import { defaultConfigPath } from "../../../../src/core/config.ts";
/**
 * Child process for the crash tests: runs the migration or the rollback of
 * `vault` and kills ITSELF with SIGKILL at a fixed point, the way a power
 * loss or a closed terminal ends a run: no `finally`, no gate release, no
 * state save. The parent then inspects what a real kill leaves behind.
 *
 * The kill point comes through the fault-injection hooks: a kill sent from
 * the parent cannot land on a chosen item, because the fixture migrates in
 * milliseconds.
 *
 * argv: <migrate|migrate-spilled|migrate-shard|migrate-step|rollback|rollback-late> <vault> <killAt>
 * (`migrate-shard` kills after the killAt-th shard of an import batch is
 * written, so the batch's other shards and its journal rows are not;
 * `migrate-step` kills at the step killAt names.)
 * The environment (store root, state, device id, config) is the parent's.
 */
import { runMigration } from "./migrate.ts";
import { rollback } from "./outcome.ts";

const [mode, vault, killAtText] = process.argv.slice(2) as [string, string, string];
const killAt = Number(killAtText);
const kill = (n: number): void => {
  if (n === killAt) process.kill(process.pid, "SIGKILL");
};

if (mode === "migrate") {
  // A batch of four, so the kill lands with part of the small vault imported,
  // in the window a real batch has: its records written, its journal rows not.
  runMigration(vault, {
    settleMs: 0,
    importBatchItems: 4,
    hooks: { afterItemAppended: kill },
    configPath: defaultConfigPath(),
  });
} else if (mode === "migrate-spilled") {
  // As `migrate`, with every per-item map of the run on disk.
  runMigration(vault, {
    settleMs: 0,
    importBatchItems: 4,
    spillAt: 2,
    hooks: { afterItemAppended: kill },
    configPath: defaultConfigPath(),
  });
} else if (mode === "migrate-shard") {
  let shards = 0;
  const atShard = (): void => kill(++shards);
  runMigration(vault, {
    settleMs: 0,
    hooks: { afterShardAppended: atShard },
    configPath: defaultConfigPath(),
  });
} else if (mode === "migrate-step") {
  runMigration(vault, {
    settleMs: 0,
    hooks: {
      atStep: (step) => {
        if (step === killAtText) process.kill(process.pid, "SIGKILL");
      },
    },
    configPath: defaultConfigPath(),
  });
} else if (mode === "rollback") {
  rollback(vault, { hooks: { afterReplayed: kill } });
} else if (mode === "rollback-late") {
  // Another process writes two notes once the first record is written back,
  // so they are met by the second read of the store; argv[5] is the CLI.
  const note = (text: string): void => {
    const args = [process.argv[5]!, "brain", "note", text, "--agent", "other", "--vault", vault];
    if (!Bun.spawnSync([process.execPath, ...args], { env: { ...process.env } }).success) {
      process.exit(4);
    }
  };
  const afterReplayed = (n: number): void => {
    if (n === 1) {
      note("late note one");
      note("late note two");
    }
    kill(n);
  };
  rollback(vault, { hooks: { afterReplayed } });
} else {
  throw new Error(`unknown mode ${mode}`);
}
// Reaching this line means the kill point was never met.
process.exit(3);
