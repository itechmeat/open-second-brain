# Design

## Order and scope

This is PR 2. Start after `decouple-store-and-diagnostics` merges. The end state is the input to `decouple-storage-and-diagnostics`. Apart from the profile cut of Decision 5, Open Second Brain changes no logic here. R1 to R5 in `docs/module-conventions.md` apply.

**R3 Review rule exception.** Record this exception in PR 2. Only this mechanical pull request groups R3 steps 1 and 2. Run `move` and `rewrite` separately, verify each step and retain both diffs and results. Keep every R2 shim for a separate R3 step 3 removal pull request once no source file, test or open pull request imports its old path. The exception ends when PR 2 merges. Subsequent relocations use one pull request per R3 step as specified in `CLAUDE.md`.

**R1 Review rule exception.** Record this exception in PR 2 as well. The profile cut of Decision 5 is the only edit here that is not mechanical. It preserves behaviour, lands in its own commit before `move`, carries its own evidence, and the move and rewrite diffs are compared against the tree after it. The exception ends when PR 2 merges.

## Decision 1. One plan with closed dependencies

`moves.json` is the input to `bun scripts/relocate.ts`. Its sole top-level keys are `until` and `moves`. Each move has `from` and `to`. Use exact case and repository-relative paths.

| Source | Destination |
| --- | --- |
| `src/mcp/shared/lock.ts` | `src/core/serving/shared/lock.ts` |
| `src/mcp/shared/libc.ts` | `src/core/serving/shared/libc.ts` |
| `src/mcp/shared/control.ts` | `src/core/serving/shared/control.ts` |
| `src/mcp/shared/handed-over.ts` | `src/core/serving/shared/handed-over.ts` |
| `src/mcp/shared/watch-module.ts` | `src/core/serving/shared/watch-module.ts` |
| `src/mcp/shared/launch.ts` | `src/core/serving/shared/launch.ts` |
| `src/mcp/shared/server.ts` | `src/core/serving/shared/server.ts` |
| `src/mcp/shared/fd-channel.ts` | `src/core/serving/shared/fd-channel.ts` |
| `src/mcp/shared/protocol.ts` | `src/core/serving/shared/protocol.ts` |
| `src/mcp/token-source.ts` | `src/core/serving/token-source.ts` |
| `src/mcp/stdio.ts` | `src/core/serving/stdio.ts` |
| `src/mcp/http.ts` | `src/core/serving/http.ts` |
| `src/mcp/drain.ts` | `src/core/serving/drain.ts` |
| `src/core/brain/health/iso-time.ts` | `src/core/text/iso-time.ts` |
| `src/core/install/semver.ts` | `src/core/text/semver.ts` |
| `src/core/state/migrate.ts` | `src/core/store-migration/state-migrate.ts` |
| `src/core/brain/secrets/owner-acl.ts` | `src/core/runtime/owner-acl.ts` |
| `src/core/brain/health/edit-history.ts` | `src/core/brain/lifecycle/edit-history.ts` |

The ten serving targets identified by CLI imports require three additional files. The shared listener needs `fd-channel.ts` and shared protocol. HTTP and stdio need the drain implementation. These thirteen are the set `tests/core/architecture/serving-move-set.test.ts` holds, and they move together. `src/mcp/profiles.ts` is not in the plan: its windows are built from the MCP tool registrations, and Decision 5 cuts its CLI pair instead. The distinct MCP protocol file retains MCP errors and identity. PR 1 must have separated the wire facts and provided the server, request and response operations before any move. Recheck outgoing edges from the proposed set to the rest of MCP including types, dynamic imports and exports. The incoming CLI edges move at rewrite. Never introduce a core-to-entry edge for a single intermediate step.

The ISO parser removes the policy path into health checks. Edit history belongs with preference lifecycle under `core/rules`. Preserve its current lock behaviour for the later context cut. Version parsing and comparison move as one pure file to kernel `core/text`. Other mixed files including record interpretation, lock observations, check predicates and repair retain distinct responsibilities. Extract their operations in place outside this move. The six host checks stay physically under doctor.

## Decision 2. Storage retains automatic settlement

Keep `src/core/state/layout.ts`, `surfaces.ts`, `machine-state.ts` and `state-moves.ts` under `core/store`. PR 1 removes both migration imports from `machine-state.ts` by giving layout the four directory names. Hypothesis 3 keeps the lookup in storage. Moving it would reverse 15 imports across eight lower domain modules, including the freeze check in `core/brain/freeze-marker.ts`. Ordinary reads must still settle pending markers. The read-only inventory must never settle them.

Hypothesis 3 originally assigns both `migrate.ts` and `state-moves.ts` to migration. Reconcile that prediction in both catalogue forms. Only `migrate.ts` uses the search writer lock. Move it to `src/core/store-migration/state-migrate.ts`, leaving the existing `src/core/store-migration/migrate.ts` in place. The sole caller of `state-moves.ts` is `machine-state.ts`, which needs its adoption and seeding primitives on ordinary lookups. Moving those primitives would recreate the upward dependency.

The only project import of `state-moves.ts` is `restrictToOwner`. Its Windows implementation starts processes and carries C2 and C3 records under secrets. Relocate the whole ACL file to `src/core/runtime/owner-acl.ts` in host `core/machine`. Preserve every caller and argument. Trace the effective edge from `core/state/state-moves.ts` to `core/runtime/owner-acl.ts` through the shim and after rewrite. PR 3 checks this exact transfer until host ACL injection removes it before storage declaration.

| Call or state | Required observation before and after each step |
| --- | --- |
| Unswitched legacy vault | Keep the vault root and the original containment checks. |
| Bare vault | Use the same resolved-vault key and fresh directory. Adopt prior all-store state when a store appears, then seed the old vault state once without writing into the vault. |
| Switched or absent vault | Adopt earlier local state when eligible. For a vault, adopt the two fresh locations in order where applicable and seed only without a legacy tree. Restore missing backup-class files once with the existing marker and retry semantics. Preserve the no-vault sentinel. |
| Direct callers | Ordinary location, root, path and relocated queries still settle before returning. Include explicit configuration, identity and cache behaviour across independent stores. No entry bootstrap requirement. |
| Read-only callers | `peekMachineStateLocation`, state status, inventory and migration planning compute the same location with no adoption, seeding, restore, marker or directory creation. |
| Failure, conflict and protection | Preserve writer exclusion, atomic complete publication, equal and differing destinations, conflict folders, retention of incomplete sources and retry. Keep Windows `restrictToOwner` and its identity and ACL operations at the existing protected publication boundary with the same warning semantics. No ACL callback in portable paths. |

Compare the whole resolved pair set by original and final owner. Neither storage settlement nor read-only layout may import migration orchestration, including through a shim, door or forwarding helper. Report the migration command shim separately. Existing unrelated domain dependencies of storage remain measured for PR 3. If layout still calls settlement or a transport still imports assembly, the preparation is incomplete. Correct the preparation before the mechanical run. Never patch behaviour in a move.

## Decision 3. Mechanical evidence

1. R1 permits only path and reference edits, shims, declaration and baseline succession, path-derived catalogue and generated outputs. Compare the original and final bytes after accounting for the tool's exact relative specifier and R5 replacements. No changed exports, signatures, timestamps in data, process calls, registrations, lazy boundaries or declaration exceptions. Exclude entry files, declared doors, path-sensitive implementations, occupied destinations, tests and existing shims. A refusal stops the whole plan.
2. In `move`, adjust moved files to the same resolved resources, including new locations of peers. Every old path gets exactly the R2 marker `// relocation-shim: remove when no source file, test or open pull request imports the old path` followed by `export * from "<relative target>"` with the statement terminator. Only a default export requires the additional default forwarding line. No code, chain, self-target or second owner. Retarget any older shim directly. Outside import edges stay unchanged. R4 records only existing importers at creation.
3. Update non-import references in that first step under R5. Audit mocks including computed arguments, source and write censuses, exact path strings outside the reference scan, package files, build and entry paths, scripts, hooks, plugins, docs and `docs/catalog/`. In `native/forward/o2b-forward.c` point lines 19, 266 and 411 to `src/core/serving/shared-socket.ts` for the socket key, `configForKey` and `SHARED_GC_TIMER_ENV`. The move rewrites `scripts/_shared-forward.sh` line 19 to `src/core/serving/shared/protocol.ts`. Correct that timer reference to `src/core/serving/shared-socket.ts`. Point the session-only comments on native line 77 and shell line 25 to `src/core/runtime/session-only-env.ts`. Change reference text only. Preserve launch behaviour and recorded expectations.
4. In `rewrite`, update all ordinary source and auxiliary importers including tests, scripts, hooks, type queries, side effects, dynamic imports and re-exports. For declared modules use the door where required. Investigate every `inner edge kept` note. The serving unit is currently undeclared. The tool rewrites to actual moved files. PR 3 completes same-owner door access and local internal imports without loading heavy code eagerly. Never add a declaration or use door edits to disguise a move.
5. After rewrite, require no importer in either graph list targeting a plan shim. Keep valid, unreferenced shims for open branches. Retire their obsolete incoming R4 allowances. R3 removal later needs separate evidence that no source, test or open pull request imports the old paths. Reserve `bun scripts/relocate.ts remove --plan "$PLAN"` for that later cleanup using the archived plan. Do not run a mutating `remove` here or in PR 3. Dormant shims confer no import permission.

## Decision 4. Gate at both steps

Record each path and kind before, after the profile cut, after move and after rewrite. The cut removes the `mcp/profiles.ts` row (Decision 5). During move the original CLI paths still target shims. After rewrite the other thirteen nonconditional pairs below point into serving, and `directionFaults` in `bun run boundaries:report -- --json` holds only the three conditional rows: 17 at the base, 16 after the cut and after move, 3 after rewrite. Keep only existing Y2 records in use. Verify all previous absences. Re-key surviving records and cycle cuts one-to-one. Retire the old portable C2 and C3 records for owner protection once their breaches disappear. Check OpenClaw reach and its rebuilt bundle against PR 1 Decision 4, following the ACL shim and mapping only the ACL source to its new path. Accept no new breach, increased count, swapped allowance or forbidden cycle. Inspect the raw import graph and effective owner through shims separately.

| Importer under `src/` | Target under `src/` | Kinds | Disposition |
| --- | --- | --- | --- |
| `cli/brain/verbs/pulse-watch.ts` | `mcp/shared/libc.ts` | dynamic | PR 2 |
| `cli/dispatch.ts` | `mcp/dream-executor.ts` | dynamic | PR 3, conditional |
| `cli/dispatch.ts` | `mcp/http.ts` | type+dynamic | PR 2 |
| `cli/dispatch.ts` | `mcp/profiles.ts` | dynamic | PR 2, profile cut |
| `cli/dispatch.ts` | `mcp/server.ts` | dynamic | PR 3, conditional |
| `cli/dispatch.ts` | `mcp/shared/launch.ts` | type | PR 2 |
| `cli/dispatch.ts` | `mcp/stdio.ts` | dynamic | PR 2 |
| `cli/dispatch.ts` | `mcp/token-source.ts` | dynamic | PR 2 |
| `cli/dispatch.ts` | `mcp/tools.ts` | dynamic | PR 3, conditional |
| `cli/mcp-shared.ts` | `mcp/shared/control.ts` | value | PR 2 |
| `cli/mcp-shared.ts` | `mcp/shared/lock.ts` | dynamic | PR 2 |
| `cli/mcp-shared.ts` | `mcp/shared/server.ts` | dynamic | PR 2 |
| `cli/mcp-shared.ts` | `mcp/shared/watch-module.ts` | dynamic | PR 2 |
| `cli/shared-doctor.ts` | `mcp/shared/handed-over.ts` | value | PR 2 |
| `cli/shared-doctor.ts` | `mcp/shared/lock.ts` | dynamic | PR 2 |
| `cli/shared-update.ts` | `mcp/shared/handed-over.ts` | value | PR 2 |
| `cli/shared-update.ts` | `mcp/shared/lock.ts` | dynamic | PR 2 |

Here PR 3 means `decouple-storage-and-diagnostics`. Its remaining conditional imports retain the original supplier-based expiry. Recheck the seven incoming ISO time pairs, two incoming edit-history pairs and the status load path through embedding policy. Preserve all other owners when comparing catalogue forms.

### Shared-mode test environment

Run from the repository root with dependencies present. Start with a fresh temporary home and private XDG directories, `CI=true` and all Open Second Brain variables unset. The clean environment drops any inherited long `TMPDIR`. Use the shortest absolute directory `mktemp` returns inside that environment, `mktemp -d -t XXX`: the test preload and the shared tests each nest a folder below `TMPDIR`, and with the default template the socket a process that handed over moves to passes the limit, so the hand-over closes its listener and the handed-over cases fail. The forwarder ignores relative temporary paths. A nested root can push Unix socket paths past `SOCKET_PATH_MAX_BYTES` (103 bytes) and cause `connect EINVAL`.

```sh
env -i PATH="$PATH" CI=true sh -ec '
  short=$(mktemp -d -t XXX)
  export TMPDIR="$short"
  export HOME="$short/h" XDG_CONFIG_HOME="$short/c" XDG_DATA_HOME="$short/d"
  export XDG_STATE_HOME="$short/s" XDG_CACHE_HOME="$short/k" XDG_RUNTIME_DIR="$short/r"
  mkdir -m 700 "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_STATE_HOME" "$XDG_CACHE_HOME" "$XDG_RUNTIME_DIR"
  TMPDIR="$short" bun test tests/mcp/shared/forwarder.test.ts tests/cli/shared-doctor.test.ts tests/cli/shared-update.test.ts
  TMPDIR="$short" bun test tests/mcp/shared tests/cli/shared-doctor.test.ts tests/cli/shared-update.test.ts
'
```

Run other test commands in place of the two test lines in this block. For the full suite use `TMPDIR="$short" bun run test`. Discard the temporary directory after the run. Keep socket naming, the limit, assertions and skips unchanged. Investigate any failure that persists with the short path.

## Decision 5. The command line chooses the tool profile below the entries

`src/mcp/profiles.ts` builds the `recall` and `minimal` windows from `TOOL_OWNERS` in `src/mcp/registrations/owners.ts`, which loads every MCP tool module, so the file cannot sit below the entry units. `resolveMcpLaunch` in `src/cli/dispatch.ts` needs only the choice from it: whether the name is a profile, the known names for the refusal, the scope and the window it passes on. Every launch window reaches the tools only through `evaluateToolSurface` in `src/mcp/tools.ts`, which the probe and every server already call and which already loads the registrations.

The cut splits the pure resolver below the entry units and leaves the windows in `src/mcp/`.

| File | Edit |
| --- | --- |
| `src/core/serving/tool-profiles.ts` (new) | The five profiles in their present order with names, descriptions and scopes. `recall` and `minimal` name their registered window instead of listing tools. Own names only, an unknown name fails closed, the explicit scope and each explicit window field win. Imports only files of its own unit. |
| `src/core/serving/serving-types.ts` | `RuntimeCapabilityWindow` gains an optional name of a registered window, read only when `allowedTools` is absent. |
| `src/core/serving/index.ts` | Exports the resolver and its types by name. |
| `src/mcp/tools.ts` | `evaluateToolSurface` replaces that name with the writer set followed by the window's additions (`writerSet` and `windowTools` over the registrations) before `evaluateToolCapabilities`. |
| `src/mcp/profiles.ts` | Keeps `TOOL_SURFACE_PROFILES`, `resolveToolSurface` and `toolSurfaceProfileNames` with the same keys, order and frozen values, built on the core resolver and the same expansion. Its scripts and tests keep importing it. |
| `src/cli/dispatch.ts` | Resolves through the serving door at the same point. The dynamic import of `../mcp/profiles.ts` goes. |

Handing dispatch the resolved surface through the serving door is the larger cut. It needs an MCP supplier at selection, and the only one is `MCP_ASSEMBLY` from `src/mcp/server.ts`, loaded after transport selection. Supplying the surface there loads the server for the probe and for a refused profile, and adds an operation to the `cli/dispatch.ts` to `mcp/server.ts` pair whose removal condition PR 1 fixed. Routing it through `mcp/tools.ts` changes the condition of the `cli/dispatch.ts` to `mcp/tools.ts` pair the same way. Any other supplier is a new import or an in-process registration, which PR 1 forbids. The chosen cut adds no pair and leaves the three conditional rows as they are. The profile choice and its refusal stay at selection, which now loads no MCP file. The probe and every server load the registrations at their existing points.

The cut is this change's R1 exception. Acceptance:

1. After the cut, `bun run boundaries:report -- --json` gives `directionFaults` 16, all `cli->mcp`.
2. This program prints nothing and exits 0:

        bun -e '
        import {buildGraph} from "./scripts/boundaries/graph.ts";
        const g=buildGraph(".");
        const hit=g.edges.filter(e=>e.from==="src/cli/dispatch.ts" && e.to==="src/mcp/profiles.ts");
        if(hit.length) throw Error(JSON.stringify(hit));'

3. `bun run boundaries:update -- --base origin/main` removes exactly the record `{"rule":"Y2","file":"src/cli/dispatch.ts","target":"src/mcp/profiles.ts"}` from `boundaries/baseline/cli.jsonl` and adds none, and `bun run boundaries:check -- --base origin/main` passes.
4. In the isolated environment, `o2b mcp --probe --json` gives the same bytes and exit code before and after the cut for each profile, an unknown name, `constructor`, and `--scope`, `--allow-tool`, `--disable-tool` and `--max-tools` beside a profile. The refusal text is unchanged for stdio, HTTP and a shared connection. One new test holds that `evaluateToolSurface` over the window `resolveMcpLaunch` returns equals `evaluateToolCapabilities` over the window `resolveToolSurface` returns for the same arguments. `tests/mcp/profiles.test.ts`, `tests/contract/mcp-surface.test.ts`, `tests/mcp/dream-executor-profile.test.ts`, `tests/core/install/tool-ceiling.test.ts`, `tests/cli/serving-load-trace.test.ts`, `tests/cli/entry-lazy.test.ts` and `tests/core/architecture/serving-move-set.test.ts` pass unchanged.
