# test-selection Specification

## Purpose

Open Second Brain selects tests for each change, verifies execution on each platform and checks for missed regressions after a failed daily run.

## Requirements

### Requirement: One decision covers the entire change

CI SHALL use `none`, `affected` or `full`. It SHALL validate the checkout, range, paths and inventory before reducing work. A force condition, unsupported change or failure to establish coverage SHALL give `full` with a reason. An unverifiable complete run SHALL fail the checks.

#### Scenario: Invalid comparison

- **WHEN** the base is zero or missing, records are malformed or empty, the checkout differs from the head or discovery disagrees with the inventory
- **THEN** CI attempts complete discovery without trusting a partial list

#### Scenario: Unknown file

- **WHEN** a selectable edit accompanies an unclassified input
- **THEN** CI runs everything and identifies the input

### Requirement: Documents alone skip tests

An unforced valid nonempty diff of regular A, M or D documents alone SHALL give `none` before graph construction. Documents are Markdown at the root or under `.github/` or `openspec/` and md, txt, png, jpg, jpeg, gif, svg or webp files under `docs/`. CI SHALL run static checks on every head. Mixed changes SHALL retain the selection for other paths and add document consumers.

#### Scenario: A pure move and a correction

- **WHEN** only eligible documents move, change or disappear
- **THEN** no test, live assertion or smoke probe runs on any platform

#### Scenario: Mixed change

- **WHEN** eligible documents accompany selectable code
- **THEN** CI adds open loaders, repository readers for docs and any changed documentation roots, including OpenSpec, and repository Markdown readers to the code selection

#### Scenario: Unsafe type

- **WHEN** Markdown becomes a symlink or changes type
- **THEN** CI runs the complete suite

### Requirement: Select runtime consumers

CI SHALL admit added or modified tracked regular runtime TypeScript under `src/` and ordinary tests and imported helpers under `tests/`. It SHALL union changed tests, direct and transitive runtime importers, applicable broad consumers and required metadata and document readers. It SHALL run each file in a nonempty proper subset on both primary platforms in `affected` mode regardless of weight. An empty primary union for a non-document change or the whole inventory SHALL give `full`.

#### Scenario: A transitive consumer

- **WHEN** a test reaches changed source through helpers, another test, a cycle, re-export, side effect, mixed statement or literal dynamic import
- **THEN** the union includes that test and retains inline type specifiers in runtime statements while excluding wholly erased references

#### Scenario: Real checkout

- **WHEN** separate synthetic modifications target `tests/core/math.test.ts`, `src/openclaw/identity-reminder.ts` and `src/cli/store-shard.ts` on the actual tree
- **THEN** all three plans are affected, include the specified consumers and select respectively less than ten percent, less than sixty percent and less than the entire inventory

#### Scenario: Uneven costs

- **WHEN** a proper subset accounts for nearly all measured Windows time
- **THEN** both platforms keep the subset and use weights only for sharding

### Requirement: Bound uncertainty by consumer

CI SHALL inspect each explicit closure through tests, source, scripts, hooks and plugins. Include open loaders for both roots, process consumers for source, process consumers with test references or possible test launches for tests, and repository readers for applicable roots. Unknown targets cover all possible roots. Only checked exact resolution, unreachable execution or disjoint targets MAY discharge an indirect dependency.

#### Scenario: Independence

- **WHEN** CI checks whether a test is independent
- **THEN** it is independent exactly when it has no explicit, implicit or applicable broad dependency on any changed input

#### Scenario: Hidden second consumer

- **WHEN** one test imports a changed file and another can load, enumerate, read or launch it through a helper or product module
- **THEN** both run and a third independent test stays out

#### Scenario: Local uncertainty

- **WHEN** a computed load, unresolved alias or unsupported intermediary occurs in one explicit closure
- **THEN** its consumers run for either root without forcing unrelated tests

#### Scenario: Process scope

- **WHEN** a test only launches the product CLI with a proven target outside tests and has no other applicable dependency
- **THEN** the launch alone adds no consumer for an isolated test edit

### Requirement: Scope preloads to their runners

CI SHALL apply the common preload closure to all files and the shared MCP preload only to the shared row over `tests/mcp/`. A common closure change, unresolved common loader or invalid preload configuration SHALL give `full`. Audited cleanup and home protection in common setup SHALL add no explicit process or repository readers. A shared-only dependency change SHALL expand only shared execution beyond ordinary selection.

#### Scenario: Shared installation

- **WHEN** only the shared preload or a dependency exclusive to its implicit closure changes
- **THEN** all shared MCP tests run and primary jobs keep their own affected set

#### Scenario: Common isolation

- **WHEN** both MCP rows run
- **THEN** both retain isolation, attribution and teardown and only the shared row installs the shared server exactly once

### Requirement: Recognize boundary metadata

CI SHALL treat regular additions and modifications of `src/**/module.json`, `docs/module-catalogue.json` and exact boundary baseline data files as metadata. It SHALL include transitive boundary tooling consumers, metadata readers, open loaders and repository readers for source and docs. Static validation SHALL remain unconditional.

#### Scenario: Mechanical relocation

- **WHEN** 70 to 90 source files outside common setup move behind modified forwarding shims with declarations, catalogue, baseline and documentation updates
- **THEN** the representative real-tree relocation selects a proper affected subset including shim importers, broad consumers and metadata readers

#### Scenario: Cleanup

- **WHEN** a later step removes a shim
- **THEN** CI runs everything because the head graph lacks the removed path

### Requirement: Unsupported roles override extensions

CI SHALL run everything for non-document removals, type changes, unsupported modes, declarations, fixtures, snapshots, generated inputs or outputs, implicit infrastructure outside the scoped preload rule, child entry scripts, workflows, configuration, manifests outside the metadata rule, version carriers, locks, other data and changes outside admitted roles. Incomplete scans, parse failures and faults that cannot be confined to known consumers SHALL give `full`.

#### Scenario: Imported fixture

- **WHEN** a TypeScript fixture or the startup smoke child changes even with a visible importer
- **THEN** the entire suite runs

### Requirement: Verify one execution plan

CI SHALL require successful selection, validation, publication and verification of a single plan bound to the run, attempt, range and checkout before reducing work. Identical inputs SHALL yield byte-identical canonical plans on Linux and Windows. Invalid delivery SHALL trigger complete execution including automatic recovery for late faults. Unverified recovery SHALL fail both required checks.

#### Scenario: Failed planning

- **WHEN** selection fails, a skip is stale or a matrix is invalid
- **THEN** all complete jobs can run independently of the defective outputs

#### Scenario: Late transfer fault

- **WHEN** an affected shard loses the plan after dispatch
- **THEN** CI runs a separate complete pass without combining partial and recovery results

### Requirement: Deterministic bounded shards

An affected run SHALL use at most four Linux and ten Windows nonempty slices. Each primary file SHALL run once per platform. Batches SHALL respect encoded command limits and retain every result.

#### Scenario: Single file

- **WHEN** one file qualifies
- **THEN** only one shard runs on each platform

#### Scenario: Long slice

- **WHEN** several invocations are needed
- **THEN** they cover the assignment exactly once and any batch failure fails the shard

### Requirement: Auxiliary tests follow actual inputs

Shared MCP and macOS package tests SHALL run their affected sets and skip empty sets. Linux and Windows Python tests and live schema assertions SHALL skip for affected TypeScript-only test edits outside `tests/python/` and run for possible CLI or MCP server changes, Hermes plugin or Python test changes and every complete run. The forwarder SHALL build after planning in parallel with tests and skip its probe only on verified `none`.

#### Scenario: Isolated MCP test

- **WHEN** only one MCP test is selected by an ordinary test edit and shared setup is unchanged
- **THEN** only that file repeats in shared mode and macOS package and both Python test paths skip

#### Scenario: Server change

- **WHEN** a changed source file is reachable from the CLI or MCP server
- **THEN** both Python suites run and a skipped live assertion fails

### Requirement: Required checks always report

The named checks `validate` and `windows` SHALL always report. Planned empty work SHALL pass when all other obligations succeed. Each assigned shard SHALL prove exact observed coverage. Cancellation, unexpected skips, test failures and missing or inconsistent coverage SHALL fail the applicable checks.

#### Scenario: Nothing assigned

- **WHEN** verified none suppresses all test jobs and remaining obligations pass
- **THEN** both checks succeed without downloading shard results or checking coverage

#### Scenario: False success

- **WHEN** a runner exits zero with an empty assigned shard or missing, repeated or unexpected files or uploads
- **THEN** the platform check fails

### Requirement: Complete runs and independent pushes

CI SHALL run everything daily on `main`, on dispatch and on a pull request with the live `full-suite` label or unreadable labels. Each main push SHALL test its full range independently. Only superseded pull request runs SHALL share a cancelling group. Default timing refresh SHALL use the latest successful scheduled complete run.

#### Scenario: Rerun after labeling

- **WHEN** a document-only pull request gains the label before rerun
- **THEN** all platforms and auxiliary jobs run in full

#### Scenario: Three rapid pushes

- **WHEN** three pushes arrive while the first is running
- **THEN** none displaces another push, schedule or dispatch

### Requirement: Release requires trusted complete evidence

Only verified complete success across required, platform and auxiliary jobs SHALL earn `full-suite`. Before building or publishing, release verification SHALL require a successful completed run of the designated repository CI workflow on the exact release commit from a main push, main schedule or trusted dispatch on main with exactly one successful `full-suite` job in the latest attempt.

#### Scenario: Missing proof

- **WHEN** evidence is partial, ambiguous, untrusted, unreadable or for a different revision
- **THEN** verification fails before building and explains how to dispatch full CI and retry

### Requirement: The failed scheduled run is the only signal

A missing or unsuccessful complete result SHALL fail the scheduled workflow independently of the audit. Diagnostics SHALL remain inside that run with read-only permissions and no notification or external publication.

#### Scenario: A non-shard job fails

- **WHEN** the daily package job fails without any identified test file
- **THEN** the schedule fails and records the job even if attribution fails

### Requirement: Historical evidence distinguishes selection from execution

CI SHALL retain actual ranges, identities, selector versions, decisions, selected and executed files, failures and completeness per platform. The audit SHALL compare reproducible failures against actual historical push evidence on that platform without recomputing old decisions.

#### Scenario: Demonstrated omission

- **WHEN** a passing push base and matching failing head bound a regression and the verified affected run covered its selection but omitted the file
- **THEN** the result is `missed` for that push and platform

#### Scenario: Other evidence

- **WHEN** the same transition has a matching selected failure, proven nonexecution of a selected file or verified none
- **THEN** the respective result is `selected`, `execution-gap` or `document-exemption`

### Requirement: Replay is bounded

Only a failed daily run SHALL trigger audit. It SHALL reuse evidence and replay only failed files on their failing platforms within fixed time, history, file and disk limits. Unsupported or inconsistent evidence and exhausted budgets SHALL give `unattributed` with a reason. Replay SHALL clean up on completion or interruption.

#### Scenario: Insufficient evidence

- **WHEN** the baseline is missing or fails, history is incomplete or the daily failure cannot be reproduced within budget
- **THEN** no miss is claimed and the schedule stays red
