# Brainstorm

## Problem

Prove on every pull request that no command module and no MCP tool module fails while it is being loaded, without running the commands. The proof must enumerate the modules by itself, so that a new or relocated file is covered without anyone listing it, and it must be cheap enough for the Linux shards and the Windows shards.

## Related work

1. `tests/core/architecture/import-cycles.test.ts` asserts that static import statements under `src/` form no cycle. It reads text; it loads nothing.
2. `tests/cli/manifest-completeness.test.ts` and `tests/cli/manifest-runnable.test.ts` run some commands in child processes, one process per command, for a different question. They do not reach every lazily imported module.
3. `bunx tsc --noEmit -p .` proves that every specifier resolves and every imported name exists. It does not run module code, so it cannot see a top-level statement that throws or an initialisation order that leaves a value undefined.
4. `tests/helpers/fresh-process.ts` is the precedent for asking a question in a fresh `bun` process with the environment of the test process.
5. No change in flight under `openspec/changes/` loads modules by enumeration.

## Doubts

1. Which modules are "command modules" and "tool modules". No naming rule separates them from helpers. Loading every source file under `src/` covers them without a definition, and a measurement shows it costs about a third of a second.
2. Whether loading in the test process is enough. The test process has the preload and whatever earlier files loaded; a fresh process answers for a start with nothing loaded.
3. In which order to load. A cycle can initialise correctly from one entry and fail from another. A process per module would test every entry, at the price of about two thousand process starts. One process that loads the real entry module first and then every file in sorted order models what the product does: the entry graph is loaded, then lazy imports arrive.
4. Files that run a program when loaded. `src/cli/deps-bootstrap.ts` installs dependencies and runs the command line with no `import.meta.main` guard; loading it would run the product inside the smoke. `src/cli/main.ts` has the guard and is safe.
5. Files that need a package the repository does not install. `src/openclaw/index.ts` imports the plugin SDK of its host.
6. A module that calls `process.exit` while loading would end the child with code 0 and look like success, unless the child reports only at its end and the test requires the report. A child that is killed or runs into its timeout can name no module; the test then reports the timeout or the signal.
7. A module that prints to standard output while loading corrupts the stdio transport of the MCP server. The child's standard output can be held to exactly one complete line, with every other byte, an empty line included, a failure.
8. Windows: a dynamic import of an absolute path needs a file URL; a process start costs more there.
9. Whether the registries count as initialisation. The tool table is built by a function call when a server starts, and the planned split of the registry moves failures there. Building it for every scope in the same child costs milliseconds.

## Approaches considered

1. **One process per module.** Tests every module as the first one loaded. About two thousand starts; minutes on Windows. Rejected.
2. **Loading inside the test process.** No process start, but the result depends on what the test process loaded before, and a module that ends the process ends the test run.
3. **One fresh process, entry first, then every source file in sorted order, then the registries**, reporting one line at its end. One process start for the whole proof. Chosen.
4. **A hand-kept list of command and tool modules.** It goes stale with the first relocation. Rejected in favour of enumeration with a short exclusion list.
5. **An exclusion list without rules.** It would become the place where failures are hidden. Each exclusion carries a kind and a reason; an entry file must be on a list of approved paths and show evidence that it runs a program; and the whole list is checked by a pure function before the child is started on the real tree, because the list is also what keeps the bootstrap entry file from being loaded.
6. **Running every command with `--help`.** Reaches the modules through the dispatcher, but costs one process per command and depends on each command's own help handling.

## Decision

One test file that starts a child program four times: once on the repository (entry module, every source file, registries), after the exclusion list was proven valid, and three times on small trees written to a temporary directory, to prove that modules that throw, a module that prints, a module that ends the process and each way a registry can fail are detected, that the entry is loaded first and that loading goes on after a failure. The child reports the number and a digest of the modules it attempted, which the test compares with its own inventory. The exclusion check and the output parser are pure functions, exercised with synthetic inputs. The child lists the modules itself, loads them by file URL, and prints exactly one report line. Two files are excluded by name with a verified reason.

## Rejected

1. A process per module: too slow for every pull request.
2. Loading in the test process: not a fresh start, and one bad module can end the run.
3. A hand-kept module list: stale after the first relocation.
4. Covering the hook scripts under `hooks/` and the plugin entry under `plugins/`: they are programs that run when loaded and read standard input; they need a harness of their own.
5. A separate CI job or a package script: the test runs with the suite.
6. A `CHANGELOG.md` entry: nothing a user can observe changes.
