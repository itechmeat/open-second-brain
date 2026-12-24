/**
 * The CLI entry a self-spawn uses when this checkout's dependency tree is
 * missing (`o2b-command.ts`): it installs the tree (`dependency-tree.ts`)
 * with the runtime that runs it, then runs the CLI with the same
 * arguments. Loads nothing that needs the tree before the install.
 *
 * The launchers (`scripts/_bun-precheck.sh` and the `.cmd` files) run it
 * with `--ensure-tree` when the tree is missing: it installs the tree, or
 * waits for the process that does, and runs no command.
 *
 * The hook launchers (`scripts/o2b-hook`, `scripts/o2b-hook.cmd`) run it
 * with `--wait-for-hook <name>` before a hook when the tree is missing: it
 * waits for the tree no longer than the hook can spare, exits 0 when it is
 * there and 1 when not, and runs no command.
 *
 * A host that starts a hook without our launcher has Bun load this file
 * first (`--preload` in the commands `core/install/grok-asset.ts` writes).
 * It then costs one file stat when the tree is there; when it is not, it
 * waits as above, and a hook that waited in vain ends with a line on
 * stderr instead of failing to load.
 */
import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(SELF), "..", "..");

/** The file the launchers stat too (`scripts/_bun-precheck.sh`). */
const PROBE = join(ROOT, "node_modules/proper-lockfile/package.json");

if (import.meta.main) await run();
// A package manager's own install, inside a `node_modules` folder, has its packages beside it.
else if (!existsSync(PROBE) && !/[\\/]node_modules[\\/]/.test(ROOT)) await waitBeforeHook();

async function waitBeforeHook(): Promise<void> {
  const { waitForDependencyTree } = await import("../core/maintenance/dependency-tree.ts");
  const hook = basename(Bun.main, ".ts");
  if (await waitForDependencyTree(ROOT, SELF, hook, process.env)) return;
  process.stderr.write(
    `o2b-hook: the packages of this checkout are not installed yet; skipping ${hook}\n`,
  );
  process.exit(0);
}

async function run(): Promise<void> {
  const {
    DEPENDENCY_INSTALL_ARGS,
    ENSURE_TREE,
    ensureDependencyTree,
    INSTALL_ONLY,
    installDependencyTree,
    installIn,
    PRODUCT_INSTALL_ARGS,
    WAIT_FOR_HOOK,
    WITH_DEVELOPMENT,
    waitForDependencyTree,
  } = await import("../core/maintenance/dependency-tree.ts");
  if (process.argv[2] === WAIT_FOR_HOOK) {
    const there = await waitForDependencyTree(ROOT, SELF, process.argv[3] ?? "", process.env);
    process.exit(there ? 0 : 1);
  }
  if (process.argv[2] === INSTALL_ONLY) {
    const code = installDependencyTree(ROOT, installIn(process.env));
    // Another process installs: no failure, the hook waits for that one.
    process.exit(code === "held" ? 0 : code);
  }

  const ensureOnly = process.argv[2] === ENSURE_TREE;
  try {
    const all = ensureOnly && process.argv[3] === WITH_DEVELOPMENT;
    const args = all ? DEPENDENCY_INSTALL_ARGS : PRODUCT_INSTALL_ARGS;
    ensureDependencyTree(ROOT, process.env, undefined, args);
  } catch (e) {
    process.stderr.write(`error: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  }
  if (ensureOnly) process.exit(0);
  const { main } = (await import(join(ROOT, "src", "cli", "main.ts"))) as {
    main: (argv: ReadonlyArray<string>) => Promise<number>;
  };
  const guard = (await import(join(ROOT, "src", "cli", "stdout-guard.ts"))) as {
    installStdoutEpipeGuard: () => void;
    isEpipeError: (err: unknown) => boolean;
    exitWhenFlushed: (code: number) => void;
  };
  // The same guard and exit as the main entry (`main.ts`), which installs
  // them only when it is the entry itself.
  guard.installStdoutEpipeGuard();
  try {
    guard.exitWhenFlushed(await main(process.argv.slice(2)));
  } catch (err) {
    if (guard.isEpipeError(err)) process.exit(0);
    throw err;
  }
}
