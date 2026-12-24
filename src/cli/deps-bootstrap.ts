/**
 * The CLI entry a self-spawn uses when this checkout's dependency tree is
 * missing (`o2b-command.ts`): it installs the tree as the launcher's
 * precheck would (`dependency-tree.ts`), with the runtime that runs it,
 * then runs the CLI with the same arguments. Imports nothing that needs the
 * tree before the install.
 *
 * The hook launchers (`scripts/o2b-hook`, `scripts/o2b-hook.cmd`) run it
 * with `--wait-for-hook <name>` before a hook when the tree is missing: it
 * waits for the tree no longer than the hook can spare, exits 0 when it is
 * there and 1 when not, and runs no command.
 */
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ensureDependencyTree,
  INSTALL_ONLY,
  installDependencyTree,
  WAIT_FOR_HOOK,
  waitForDependencyTree,
} from "../core/maintenance/dependency-tree.ts";

const SELF = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(SELF), "..", "..");

if (process.argv[2] === WAIT_FOR_HOOK) {
  const there = await waitForDependencyTree(ROOT, SELF, process.argv[3] ?? "", process.env);
  process.exit(there ? 0 : 1);
}
if (process.argv[2] === INSTALL_ONLY) {
  const code = installDependencyTree(ROOT);
  // Another process installs: no failure, the hook waits for that one.
  process.exit(code === "held" ? 0 : code);
}

try {
  ensureDependencyTree(ROOT, process.env);
} catch (e) {
  process.stderr.write(`error: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
}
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
