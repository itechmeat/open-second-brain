# Design

## Context and scope

Open Second Brain needs three outcomes for normal pull requests. Eligible documents alone run no tests. Selectable changes run their affected tests. Changes whose coverage cannot be established run the complete suite.

The boundary extractor is available in `scripts/boundaries/`. Its filtered graph drops edges between importers outside `src/`. The module catalogue describes intended modules and cannot establish runtime dependencies. The startup smoke test imports its child and also starts it by path. That child discovers source modules at runtime.

The implementation covers `scripts/test-selection.ts`, supporting code under `scripts/test-selection/`, `scripts/test-mcp-modes.ts`, common and shared test setup, CI and release verification, their coverage, timing and read-only API scripts, and associated tests. Preserve the boundary extractor, catalogue, startup checks, dependencies, package contents, version and changelog. No release is part of this change.

## 1. Inputs and precedence

1. Use the actual checkout under test. A pull request compares the merge commit's first parent with that merge commit. A push compares `github.event.before` with the pushed head, including every commit in that push. Obtain missing history or run full. A schedule on `main` or manual dispatch forces full without requiring a diff.
2. On every pull request attempt, including reruns, `changes` has `contents: read`, `actions: read` and `pull-requests: read`. Read `GET /repos/{owner}/{repo}/pulls/{number}` with the job token. Accept only a matching response with a complete labels array of named objects. Exact `full-suite` forces `full` for reason `label`. An absent label in a valid response permits selection. Any other outcome, including denied access, a missing response or invalid JSON, forces `full` for `label-unreadable`. Test with a substitute GET transport taking the same path and returning status and body. No label mutation or label event trigger.
3. `bun scripts/test-selection.ts select --base <base> --head <head>` emits a canonical plan for a clean checkout of that head. Check revision, tracked contents and index. Read `git -c core.quotePath=false diff --no-renames --name-status -z <base> <head>` as NUL-delimited status and path pairs. Validate complete records, tree entries on the applicable sides, unique repository-relative paths and statuses A, M, D or T. Reject missing or zero bases, history too shallow for the comparison, failed reads, empty ranges, trailing fragments and inconsistent records. Renames arrive as D and A. A failure to produce a safe plan is a full decision in CI even if the command itself fails.
4. Use one authoritative inventory of tracked regular runner files at head, checked against independent discovery matching the pinned Bun runner on the checkout. Inventory checks never execute tests or preloads. The supported subset is `tests/**/*.test.ts`, including direct children. Detect other runner names including `.spec`, `_spec` and `_test` forms and other runnable extensions anywhere. Check tracked versus scanned graph inputs too. Never silently drop extra, generated or untracked runner files, omitted paths, duplicates, symlinks in the inputs or case collisions. Use exact case, forward slashes and code-unit order. Preserve spaces and round-trippable Unicode. Reject invalid encoding, control characters including tabs and newlines, ambiguous separators, traversal, absolute paths and names that cannot round-trip on both platforms. Failure forces full discovery. If complete coverage cannot be verified, fail the checks.
5. Classify each regular A, M or D path matching the following case-sensitive expression as an eligible document.

   `^(docs/.*\.(md|txt|png|jpe?g|gif|svg|webp)|[^/]+\.md|\.github/.*\.md|openspec/.*\.md)$`

   This includes pure document moves and deletions. It excludes symlinks, T, other nested Markdown and `docs/module-catalogue.json`.
6. After force and input checks, return `none` before graph construction when the entire nonempty diff consists of eligible documents. Runtime readers of those documents can fail unnoticed until a complete run. This is the sole intentional coverage exception.
7. For every other diff, retain the eligible documents as a separate set and classify the remaining paths under section 2. A full reason takes precedence over the union. Identify the class and offending path or failed input in the plan or, if unavailable, the run log.

## 2. Selection

### 2.1 Participants and runtime graph

Admit regular tracked A or M runtime `.ts` files under `src/`, ordinary `.test.ts` files under `tests/` and runtime helpers under `tests/`. Establish their roles before considering their extensions. Apply the exclusions in section 2.7 first, including `.d.ts`, fixtures, snapshots, common setup and child entry scripts.

A test reaches itself. Compute the union of all tests with an explicit runtime path to each changed participant and all applicable indirect consumers. Include new files at their actual head paths. Track each changed path's contribution separately.

Use raw runtime edges from `collectImports` and exact resolution from `resolveSpecifier`. Retain test-to-test, test-to-helper, helper-to-helper and cross-directory edges through `src/`, `scripts/`, `hooks/`, `plugins/` and `tests/`. Follow cycles to closure, side effects, value and mixed imports, inline type specifiers in runtime statements, re-exports including stars and literal dynamic imports. Omit only genuinely erased type references, including whole type-only imports and exports. Type checking stays unconditional.

Supply the complete local participant set to resolution. Resolve local aliases, package self-references and workspace packages against their actual configuration before treating an edge as external. Only proven runtime builtins and external packages terminate local resolution. An exact read of a tracked declarative data file is a terminal dependency on that file. Never discard a local edge solely because the boundary resolver sets its external flag.

An unresolved local edge in an explicit test closure makes its consumers loader-open. A failure to enumerate or parse the graph as a whole forces full.

The graph uses both runner platforms. Where resolution differs, union the possible consumers. An inability to establish the universe of possible consumers forces full.

### 2.2 Observable indirect dependencies

Build one explicit runtime closure per test, including its own module. Exclude implicit preloads from these closures. An explicit import of a preload helper still counts as an explicit dependency.

Inspect the complete closure for candidate loading, process and repository filesystem operations. Attach every operation to the tests that can reach it. Retain the reason and origin module for each broad classification.

The following sets apply after the checked narrowing in section 2.3.

| Set | Classification | Included for |
| --- | --- | --- |
| `loader-open` | `unresolvedDynamic > 0`, a nonzero `loadingForms` count, an unresolved local edge, an unsupported local intermediary or an indirect loader with an unknown target | Any changed source or test participant, mixed documents and boundary metadata |
| `process-broad` | C3 process use or a process-capable alias whose possible launch cannot be bounded away from the changed inputs | Any changed source participant |
| `process-broad-tests` | A process-broad closure referencing the `tests` segment outside import specifiers or capable of launching a command that can execute or inspect tests | Any changed test participant |
| `repo-fs-broad(root)` | Filesystem reads, enumeration or globs with repository anchoring or a whole-segment reference to the applicable root | Changes in that root |
| `doc-broad` | Open loaders, repository readers for docs and the changed documentation roots, plus all repository-anchored Markdown readers | Mixed document changes |

Loading forms include `require`, `module.require`, `createRequire`, `import.meta.require`, import-equals, aliases and indirect loading. Follow any exactly resolved runtime target. Keep open loading at every site whose target or binding remains uncertain.

Use `collectProcessUses` for C3 forms, including `node:child_process`, `child_process`, `Bun.spawn`, `Bun.spawnSync` and `Bun.$`. Inspect aliased `Bun` and `process` uses too. C2 state access alone does not establish a launch. An alias that might launch a child remains a process candidate.

For test changes, a proven invocation of the product CLI without a test target does not by itself add a consumer. An unbounded `bun` command, `process.execPath` invocation, shell command or other launch without a proven non-test target does. A whole-segment `tests` reference in a process-broad closure retains the consumer.

Filesystem operations include `node:fs`, `node:fs/promises`, their builtin equivalents, `Bun.file`, `Bun.Glob`, directory traversal and equivalent reads through wrappers. Repository anchors include `import.meta.dir`, `import.meta.url`, `import.meta.filename`, `__dirname`, `__filename` and `process.cwd()`.

Check whole directory components in literal and template segments, including standalone `src`, `tests`, `docs` and `openspec`, with either separator. Exclude static import, re-export and dynamic import specifiers handled as loads. Track paths through helpers and aliases. A read with an unknown repository root belongs to every possible root. Temporary state, real-home protection and external data accesses need a checked non-repository target to exclude them.

Include computed discovery, environment-driven paths, test registration, generated content and shared state under the applicable loading, process or filesystem classification. A possible observation confined to known tests adds those tests. An observation whose potential consumers cannot be bounded by the inventory forces full.

### 2.3 Checked narrowing and independence

A syntactic occurrence is a candidate. Its entire importing population remains covered until a checked proof establishes a narrower dependency.

A read-only census of this tree found 2,923 test files. Explicit import closures of 2,392 files contain a loader signal and closures of 2,555 contain a C3 signal. For example, `src/core/store/seen-shards.ts` loads a fixed sibling through `require`. `src/core/reliability/command-bridge.ts` imports a process primitive used by an exported function. Propagating every occurrence as an arbitrary load or launch to every importing test would violate both real-tree selection bounds.

Use these finite proofs in order.

1. Resolve an unshadowed literal loader with a verified binding and a single exact target as a runtime edge. Preserve the target's own dependencies. A proven builtin or external package may terminate the edge. Treat a missing target, computed argument, escaping loader, unresolved binding or unsupported form as open.
2. Account for module initialization and side effects unconditionally. For a function-scoped operation, use resolved bindings and call reach from the test and all initialization paths. A site can be excluded only if no reachable call, callback, registration, export escape or dynamic dispatch can execute it. Unknown calls or escaping bindings retain the possible operation.
3. For a reachable operation, narrow only to an established target or finite target set. Follow repository reads, invoked programs, wrappers and their downstream dependencies. A known command name alone cannot establish independence. Unknown arguments, environment overrides, directory roots or executable resolution retain every applicable target.
4. Use the same rules across transitive helpers and source. Conservatively propagate unresolved operations to all tests reaching their enclosing module when finer attribution fails. Never depend on a hand-maintained list of broad test names, an assumed directory convention, timings or a desired selection size.

A failed local proof expands that operation's consumer set. A failure to establish the applicable population at all forces full. The acceptance bounds never authorize dropping a consumer.

For a changed runtime participant set `C`, a test `T` is independent exactly when all of the following hold.

- Its explicit runtime closure, including itself, is disjoint from `C`.
- No applicable implicit preload closure intersects `C`.
- It is outside `loader-open`.
- It is outside every applicable process and repository filesystem set for `C`.

For mixed documents and metadata, also require exclusion from their consumer sets. Evaluate each runner population separately.

### 2.4 Preloads

Read all effective preloads, including multiple entries and transitive runtime dependencies. Absent `bunfig.toml` means no entries from that file. Missing, invalid, unresolved or unsupported configured targets force full.

The common preload from `bunfig.toml` applies to all tests. Any change inside its runtime closure forces full. An unresolved load in that closure also forces full. Resolve exact literal runtime edges under section 2.3, including the fixed local lock load in `src/core/store/seen-shards.ts`.

Keep audited process cleanup, temporary directory handling and real-home protection in common setup outside the explicit classification. Verify that these operations neither read nor launch repository code. Any new common operation that could observe repository inputs without a bounded dependency requires full until it is accounted for.

In `tests/setup.ts`, replace the heavyweight imports for the following values with local constants following the existing preload pattern.

| Constant | Value |
| --- | --- |
| `MARKDOWN_NEUTRALIZE_MODE_ENV` | `OPEN_SECOND_BRAIN_MARKDOWN_NEUTRALIZE_MODE` |
| `DEFAULT_STORE_ROOT_ENV` | `O2B_TEST_DEFAULT_STORE_ROOT` |
| `TEST_DEVICE_ID` | `test-device` |

Pin their agreement with the defining modules in tests outside common setup. Remove eager shared installation and its import from common setup.

Only the shared row of `scripts/test-mcp-modes.ts` supplies `--preload ./tests/helpers/shared-mode-preload.ts`. Retain common isolation, real-home attribution and teardown in both modes. Install shared mode exactly once in the shared row. Verify actual preload order and behavior with pinned Bun.

The shared preload applies exclusively to `mcp-shared-mode` over `tests/mcp/**/*.test.ts`. Its implicit dependency on `tests/helpers/shared-mode.ts` and `src/mcp/server.ts` does not extend to the primary Linux or Windows populations.

A change in its closure outside common setup selects every shared MCP test. For ordinary changes the shared set starts with the primary selection intersected with `tests/mcp/`. Add any further shared-only indirect consumers. An unresolved operation confined to shared setup expands the shared set to all MCP files. A broken configured preload target still invalidates the plan.

The primary jobs retain their explicit and applicable broad consumers. A changed shared preload is an admitted test infrastructure exception with its own runner population.

### 2.5 Documents and boundary metadata

For a mixed diff, compute the selection for its non-document paths and add `doc-broad`. Include `repo-fs-broad("docs")`, anchored Markdown readers and readers of every changed documentation root, including `openspec/` and `.github/`. Include open loaders. An eligible document deletion accompanying source edits uses the same rule.

Treat these regular A or M paths as boundary metadata.

- `src/**/module.json`
- `docs/module-catalogue.json`
- The exact tracked baseline data paths designated by the boundary gate under rule B1 of `docs/module-conventions.md`.

The current tree has no baseline data file. The boundary report design leaves its names and format to the ratchet gate. Take the exact path set from that gate when present. Support its declared per-unit data files if it partitions the baseline. Until then the production baseline path set is empty. Use a declared baseline path in the synthetic relocation fixture. Never match arbitrary filenames containing `baseline`, the gate implementation, policy code or a general JSON pattern.

For each metadata change add the union of the following consumers.

- Tests transitively importing `scripts/boundaries/` or the boundary entry.
- Tests whose explicit closure references `module.json`, `module-catalogue.json` or a designated baseline path.
- `repo-fs-broad("src")`, `repo-fs-broad("docs")` and repository readers of the baseline location.
- `loader-open` and any exactly resolved runtime consumers of these files.

Keep catalogue and boundary static validation unconditional. If metadata becomes a runtime input with consumers outside the established set, include those consumers or force full when their population cannot be established.

A relocation with added implementations, modified forwarding shims, module declarations, catalogue, baseline and eligible documentation uses the union above. Follow shim re-exports. The number of changed files does not change the decision. Importer rewrites remain selectable. A later shim deletion requires full.

### 2.6 Final union and auxiliary populations

Form the primary set from changed tests, explicit consumers, applicable broad consumers, document consumers and metadata consumers. Deduplicate by exact path.

Return `affected` for a nonempty proper subset. Return `full` when the primary selection equals the inventory or no primary consumer can be established for a non-document change. An empty result cannot establish useful coverage of such a change.

An isolated test edit includes that test and any other applicable consumers. A source edit includes its runtime importers and applicable broad consumers. A mixed diff retains both contributions.

Compute the shared MCP set under section 2.4. The macOS package test runs for membership of `tests/scripts/registry-install.test.ts`.

Compute one Python decision for Linux and Windows. A verified affected change consisting only of TypeScript files under `tests/` outside `tests/python/` skips Python discovery and live schema checks. Eligible documents accompanying those edits do not affect the server.

For source changes include the runtime closures of `src/cli/main.ts` and `src/mcp/server.ts`, with the same open dependency treatment as other consumers. Run Python when any changed participant can affect either entry, when a server dependency cannot be excluded, or when an input to the plugin or Python suite changes. Metadata alone with no server or plugin reach can skip Python. Changes under `plugins/hermes/` or `tests/python/` already require full. All full decisions run both Python suites and live assertions.

### 2.7 Complete-suite conditions

| Condition | Why the graph cannot authorize a smaller run |
| --- | --- |
| Scheduled, dispatched or explicitly forced execution | A complete result is required independently of the diff |
| Unreadable live labels | Absence of an explicit full request cannot be established |
| Invalid comparison, checkout, inventory, discovery or paths | The changed inputs or runner population are incomplete or ambiguous |
| Non-document deletion, including a rename removal | The head graph no longer contains the former dependency and its consumers |
| Type change, symlink or unsupported file mode | Path identity and runtime resolution can change outside the file graph |
| Common preload closure change | Every test implicitly imports the changed input |
| Invalid preload or unresolved common load | All applicable test startup dependencies cannot be established |
| Fixtures, snapshots, goldens, ordinary data and generated inputs or outputs outside the metadata rule | Convention-based reads, generated content and comparison inputs need coverage beyond runtime imports |
| Implicit setup, teardown, test infrastructure and child entry scripts outside the scoped preload exception | Execution depends on runner conventions or path invocation. This includes `tests/contract/startup-smoke-child.ts` and `tests/core/maintenance/fixtures/ensure-start-child.ts` |
| Declarations, compiler configuration and build inputs | Erased references and generated runtime behavior are absent from the runtime graph |
| Manifests outside the metadata rule, lockfiles, version carriers including `src/core/version.ts`, environment files and workflows | Dependency resolution, execution environments or distributed release identity can change globally |
| Changed scripts, launchers and entry scripts outside `src/`, hooks, plugins, native code, skills and Python | Their execution populations include external entry points and non-TypeScript runners |
| Unknown path or ambiguous role, including an unclassified helper | The selector cannot establish how the changed input is used |
| Incomplete graph enumeration, parse failure or an unbounded observation with no identifiable consumer population | The selector cannot establish which tests must be included |
| Empty non-document primary selection or the entire inventory selected | The former lacks demonstrated primary coverage and the latter already requires every test |
| Invalid plan, unavailable transfer or unsafe execution | The intended subset cannot be delivered and verified exactly |

A local unresolved edge, a broad consumer, a mixed document change, a shared-only dependency, boundary metadata, the number of changed files and platform timing weight are never sufficient on their own to force full.

## 3. Plan and execution contract

The canonical plan contains schema and selector versions, base and head, mode, reasons, inventory identity, primary selected paths, numbered slices per platform, the shared MCP set, macOS membership and the Python decision. Record the reasons for auxiliary expansion and intentional skips.

Selected paths are empty for `none`, the entire inventory for `full` and the exact nonempty proper subset for `affected`. Only affected plans carry explicit slice membership. Full matrices use native sharding.

Increment the selector version on a rule change. Include the actual range when available, otherwise record why it is unavailable. Bind the published bytes by digest to repository, event, run ID, attempt and checkout in a separate envelope so identical inputs produce identical plan bytes on Linux and Windows. Record forced and fallback reasons separately from the original selection.

- For each platform use its committed timing file. Normalize separators and use positive finite milliseconds rounded up. Missing or invalid entries use the median of valid inventory weights, rounding the average of the middle pair up. With absent, malformed or empty timing data use 1 ms per file. Weights affect balance only.
- For a subset with weight S, inventory weight W and platform maximum M of four Linux or ten Windows shards, use `min(file count, M, max(1, ceil(S * M / W)))` slices. Assign heaviest first, equal weights by ascending exact path, to the least loaded slice, ties by lowest one-based number. Sort each result by path. Each platform covers the same set exactly once with no empty slice.
- Run exact paths as separate arguments with no shell interpretation or substring expansion. Bound every invocation including executable, quotes, flags, separators and terminator by the platform's encoded limit. Windows permits 32767 UTF-16 units. Respect POSIX argument, environment and individual argument limits. Split long slices into as many invocations as needed. Preserve the first failure, run remaining batches and merge observed records without hiding duplicates.
- Preserve Linux parallel isolation and watchdog, Windows timeout and telemetry. Use fresh per-batch results, including `--shard=1/1` with explicit lists for Bun timing updates. Never count a staged timing input as execution.
- Full execution uses the existing `--shard=k/4 --parallel` and `--shard=k/10 --timeout 30000` suites independently of the selection artifact. Missing timing inputs must not prevent full discovery. The complete runner inventory is the coverage target. A successful empty assigned shard is an error.

## 4. Workflow and recovery

Keep `pull_request` and pushes to `main` in `.github/workflows/ci.yml`. Add `schedule` at `17 3 * * *` UTC and `workflow_dispatch`. Key pull request concurrency by pull request ref with cancellation. Key every other group by event and `github.run_id` with cancellation disabled. Even a pending middle push keeps its own run. Remove all test decisions based on `code` or `delta`, retiring the obsolete scope script and replacing its workflow tests.

### One plan and a complete fallback

- `changes` selects once, validates schema, range, mode against event and diff, inventory, canonical paths, exact partitions, auxiliary membership and bindings, then uploads `test-selection`. Expose outputs only after successful publication.
- A downstream `plan` job with `needs: changes` under `always() && cancelled() == false` verifies the actual download and output agreement before any reduction. Its default is full. A failed dependency, empty or unknown mode, stale none, wrong head, missing key, broken JSON, truncated list, duplicate, failed upload or disagreement invalidates the entire decision.
- `validate-tests`, `windows-tests`, `validate-python`, `mcp-shared-mode` and `package-macos` directly need `[changes, plan]`. Start each job condition with `cancelled() == false` to override implicit success gating. Permit a skip only when both planning jobs succeeded, the verified binding matches this attempt and the plan specifies `none` or an empty affected auxiliary assignment. Apply the verified Python decision to both platforms. Every remaining noncancelled case uses the full commands. Exclude verified skips before matrix expansion. Set `fail-fast: false`.
- For affected execution use verified one-based contiguous slice IDs. For all other modes, including none and fallback, `linux_slices` and `windows_slices` default to `[1,2,3,4]` and `[1,2,3,4,5,6,7,8,9,10]`, never `[]`. Expand only validated counts through a finite mapping to literal arrays with the full array as default. Never pass unchecked output to `fromJSON`. Verify the plan binding and assignment at consumption.
- `execution` under `always()` directly needs both planning jobs and all five primary test jobs. Verify the plan against actual dispatch and artifact receipts, including intentional skips. Use the independent full target when early fallback has already run. Complete plan transfers here or earlier, including obtaining the coverage target.
- A late plan, routing or transfer fault or an unavailable execution decision automatically starts `recover-linux`, `recover-windows`, `recover-python`, `recover-mcp` and `recover-macos` together in this workflow. Each needs `execution`, uses the noncancelled status guard and runs its full job independently of the lost plan. Skip recovery only on a successful `execution` with an explicit verified no-recovery decision, or on cancellation. Use separate attempt and recovery artifact identities.
- Recovery is bounded to one full pass. Never splice partial and recovery results together. Missing execution evidence triggers recovery and remains a coverage fault. Never erase a real failure, unexpected skip, cancellation or coverage fault with a retry. A recoverable transfer fault before execution may pass only with verified complete replacement results. Distinguish an unstarted assignment from a test failure. If recovery cannot run or prove completeness, both required checks fail. No recovery for verified none or for a test assertion alone.

### Static and auxiliary work

`validate-static` stays independent on every head. Keep formatting, lint, types, manifests, mirrors, bundle, paths, catalogue, links and Python compilation. Move Python discovery, its background wait and the live anti-drift assertion with their environment and checkout scripts on PATH into `validate-python`. No Python tests remain in static work.

Run `validate-python` only when required by section 2.6 or by full execution. Gate Windows shard one Python discovery and live anti-drift steps on exactly the same decision. Preserve Windows typecheck and launcher obligations. A skipped required live assertion fails.

For affected runs, `mcp-shared-mode` passes exactly its verified shared set to the shared row of `scripts/test-mcp-modes.ts`. Avoid adding the entire MCP directory to explicit file arguments. `package-macos` runs its package checks and `tests/scripts/registry-install.test.ts` only for membership. Skip each empty assignment. Full runs both whole jobs. None skips all five test jobs including every embedded test step.

Keep the Hermes scanner and forwarder reproducibility build on every head. Separate the forwarder's `--print-socket` smoke invocation from its build step. Set `forwarder.needs` to `[changes, plan]` with the noncancelled guard. Start all four native builds alongside test execution. Skip the probe only for verified none. An unavailable or invalid plan runs the probe on every forwarder platform. No dependency on `execution` or recovery is needed because verified none never triggers recovery.

### Exact required checks

Keep the nonmatrix job IDs and check names `validate` and `windows`. Both jobs and their verdict steps use `if: ${{ always() }}` and keep the explicit `cancelled()` failure step. Neither check itself skips.

- Both directly need `changes`, `plan`, `execution`, `forwarder`, `mcp-shared-mode`, `package-macos` and all five recovery jobs. Add `validate-static`, `validate-python` and `validate-tests` to `validate.needs` and `windows-tests` to `windows.needs`. Both require forwarder success. The Linux check also requires static success.
- Run normal shard checkout, download and coverage steps only for active primary execution with `needs.validate-tests.result == 'success'` or respectively `needs.windows-tests.result == 'success'`. Use equivalent success guards for recovery downloads. None needs no shard download. Evidence collection on failure is separate.

| Verified decision | Passing test results |
| --- | --- |
| None | Both planning jobs and execution succeeded, both matrices, Python and both side jobs intentionally skipped, recovery skipped |
| Affected | Assigned primary jobs succeeded with exact subset coverage, all required auxiliary jobs and steps passed, precisely the empty or disabled assignments skipped, recovery skipped |
| Full including early fallback | All primary test jobs succeeded with exact complete coverage, recovery skipped |
| Late recovery | All five recovery jobs succeeded and both complete coverages verified, with no prior test, cancellation, unexpected skip or coverage failure |

All other cases fail. `execution` supplies cross-platform job results for this table. Both aggregates verify both platform covers in recovery.

For each platform extend `.github/scripts/shard-coverage.sh` to check expected shard IDs and count, nonempty fresh uploads and actual file multiplicity against the exact assignment and union. Check missing (`comm -23`), unexpected (`comm -13`) and duplicate files, including within merged batches. Require Windows uploads just as on Linux. Inspect `linux-timings-*` and `windows-timings-*` against runner evidence. Do not accept a missing artifact, a prior attempt or a zero exit alone.

## 5. Complete gate and release

`full-suite` is the job ID and single-token check name. Directly need `changes`, `plan`, `execution`, `validate-static`, `validate-python`, `validate-tests`, `windows-tests`, `validate`, `windows`, `mcp-shared-mode`, `package-macos`, `forwarder`, `hermes-plugin-scan` and all recovery jobs.

Evaluate under `always()` for forced, full, fallback and uncertain runs. Skip only on verified clean none or affected runs. Require an uncancelled effective full pass with both aggregates green and every active matrix, Python, scan and auxiliary job successful. Check actual shard results directly. A skipped active job fails.

On schedule a final `always()` verdict depending on `full-suite` fails the workflow for every result except success, including a missing or skipped job. The audit cannot change this verdict.

In `.github/workflows/release.yml`, `verify` replaces the name-only check loop and Linux rerun with a read-only eligibility gate before any build. Preserve downstream dependencies on `verify` and unrelated packaging checks.

With `actions: read` and `contents: read`, inspect all pages of workflow runs and jobs for the exact checked-out release commit. Require the canonical repository and head repository, workflow ID and path `.github/workflows/ci.yml`, and push, schedule or trusted manual dispatch on protected `main`. Exclude forks and pull requests. Use the latest attempt of each eligible run.

A qualifying proof is a completed successful run with exactly one completed successful `full-suite` job in that attempt. Multiple independent valid proofs suffice. Missing proof, conflicting identities, duplicate job names within a candidate, inaccessible or incomplete pages and API errors fail closed. Treat an incomplete or unsuccessful attempt as no proof, even if it contains a green job. Give the remedy of dispatching CI on `main` at that commit and retrying verification. No release is published by acceptance.

`.github/scripts/test-timings.sh` without a run ID reads the latest successful scheduled CI run on `main` with a green complete gate. Preserve explicit run selection and merging of measured keys only. Never fold a partial attempt into complete recovery timings.

## 6. Evidence and daily audit

The failed scheduled workflow is the only signal. No publishing command, issue, comment, external message or write permission. Retain diagnostics only in that run's summary, logs and workflow artifacts. There is no guarantee of individual notification.

### Record actual execution

Retain the plan when available and per-platform evidence for 14 days, including none, failures, fallback and recovery. Bind records to repository, workflow, event, run and attempt, base and head revisions, selector version, original and effective modes and reasons, selected files, shard identities, observed files and outcomes, auxiliary results and evidence completeness.

Record an explicit empty execution for verified none. If recording fails, mark the evidence unavailable. Never infer execution from selection or a verdict from missing evidence.

Capture per-invocation JUnit XML with `--reporter=junit --reporter-outfile=<path>` and preserve failed file identities under parallel execution. Upload `linux-failed-<shard>` and `windows-failed-<shard>` under `always()` even on failure, separate from successful timing samples. On watchdog exit 124 or a missing report include in-flight records as suspects only. A crash, ambiguous path or partial report cannot prove a failure or omission.

### Trigger and inputs

On schedule only, `daily-audit` runs under `always()` when the complete result is missing or unsuccessful, independently of the scheduled verdict. Use read-only contents, actions and checks access. Include every failed job name even for a static, Python, shared MCP or macOS failure without a file.

Replay only identified failed suite files on Linux or Windows on the same platform. Other contexts get `unattributed` with a reason. Keep verdicts, platform, file and push range in the job summary and `selection-audit` artifact. An audit error cannot turn the workflow green.

### Attribution at push boundaries

Use complete history with `fetch-depth: 0` and the actual final attempt of each main push. The optional good baseline is the most recent earlier trusted green complete main run on the head's ancestry. Require a continuous, unambiguous chain of at most 30 actual push ranges from good to the daily head. Verify identities and ancestry. A multi-commit push is one interval.

The audit accepts an optional `--good <revision>` identifying the baseline. An absent baseline is a valid input. Pull request merge records cannot replace main push records. Never rerun today's selector to guess an old decision.

1. Require the file at good and execute it there first. Require a pass. Reproduce the same failing test and failure on the daily head in isolation. Missing good, good equal to head, a missing or newly introduced file without a passing baseline, a baseline failure, a broken chain or a nonrepeatable result gives `unattributed`.
2. Maintain a passing and a failing endpoint. Match failures by file, test identity and failure kind. A runner or setup error cannot substitute for a test failure. Reuse conclusive same-platform file results at intermediate push heads. Bisect the remaining push boundaries until a passing base and failing head of one push are adjacent. Run a file at a midpoint only when historical evidence proves omission or nonexecution. Confirm the transition with actual file outcomes on both sides. Do not bisect inside a push. Reject conflicting results, different failures, unsupported environments or missing historical plans. No replay of unrelated files, graph reconstruction or second complete run.
3. For that push's actual evidence, an affected selection omitting the file with complete coverage of its selected set gives `missed`. Verified none gives `document-exemption`. A selected file with the matching recorded failure gives `selected`. A selected file proven absent from execution by a complete runner record gives `execution-gap`. A full plan alone proves nothing. Missing, incomplete or contradictory evidence, including a historical pass contradicted by replay, gives `unattributed` with the reason.

### Cost

Process at most ten distinct failed platform and path pairs in stable order. Report any excess as unattributed. Share work at each revision where isolation permits. Materialize and install each required revision at most once per platform in temporary storage, grouping probes by bisection depth.

Use that revision's frozen dependencies, prepend its `scripts` to PATH, set `O2B_REQUIRE_REGISTRY_INSTALL=1` and match CI's Bun 1.4.4, npm 11.14.1 and Python 3.11.

Bound each file and other command to 120 seconds, the entire audit to 20 minutes elapsed and 5 GiB of temporary data per platform, with a 25-minute job backstop. Stop before exceeding a limit, terminate children and clean temporary trees on exit or interruption. Installation, materialization, timeout and disk faults leave unresolved files unattributed with the reason.

### Limits

This detects surviving reproducible regressions. It cannot certify soundness, find failures repaired before the daily run, guarantee detection of intermittent, order-dependent or environment-specific failures, detect harmless omissions, assign a commit inside a push or identify every transition across repeated breaks and fixes.

Expired evidence, missing baselines, unsupported contexts and budget exhaustion limit attribution. Before enabling selection, compare actual selected and complete executions at the same synthetic revision on both platforms and prove that an independently injected omission is detected.

## 7. Acceptance

The executable acceptance matrix is in `tasks.md`. Negative controls demonstrate each specified failure independently. The workflow change itself selects full. It must exercise both complete matrices and all auxiliary jobs.

Task 1.6 is a separate mandatory real-tree gate. It prints the decision and measured file counts for isolated test, source, CLI and relocation inputs. A full answer for any of those inputs fails acceptance even if every required file is present.
