## Purpose

Open Second Brain selects tests for each change, verifies what ran on each platform and checks for missed regressions against the daily complete suite.

## ADDED Requirements

### Requirement: A complete run is the default

CI SHALL use one of `none`, `affected` and `full`. Forced runs and invalid inputs SHALL take precedence. Except for a verified document-only change, inability to prove coverage of any changed path by the import graph SHALL require `full` with a reason. An unsafe or impossible complete execution SHALL fail the checks.

#### Scenario: A path has no classification

- **WHEN** a change includes an unknown path alongside a selectable test
- **THEN** the entire run is full and identifies the path

#### Scenario: Invalid range or inventory

- **WHEN** the base is missing or zero, the range is empty or malformed, the checkout differs from the head, or discovery disagrees with tracked tests
- **THEN** no partial plan is accepted and CI attempts the complete suite

### Requirement: Only a verified document-only change can skip every test

An unforced nonempty valid change consisting solely of added, modified or deleted regular documents SHALL give `none`. Eligible documents are Markdown at the root or under `.github/` and md, txt, png, jpg, jpeg, gif, svg or webp files under `docs/`. CI SHALL run static checks on every head. Mixed changes, type changes and other documentation locations SHALL give `full`.

#### Scenario: A corrected sentence and a deleted diagram

- **WHEN** only `README.md` and a deleted `docs/diagram.svg` change
- **THEN** formatting, type checking, catalogue and link checks run and no test or auxiliary test command runs on any platform

#### Scenario: The exemption cannot be applied

- **WHEN** a document accompanies a test change, Markdown becomes a symlink, or a file under `openspec/` changes
- **THEN** the complete suite runs

### Requirement: Only proven test dependencies permit a subset

Only added or modified ordinary tracked TypeScript tests and imported helpers under `tests/` with proven coverage SHALL qualify. The selection SHALL include changed tests and all tests reaching a changed file through runtime imports, including through other tests, helpers and source. It SHALL omit only proven independent tests. An empty result, every file selected or at least 80 percent of either platform's total weight SHALL give `full`.

#### Scenario: A closed graph

- **WHEN** a changed helper has direct and transitive consumers through a cycle, re-export, side effect or literal dynamic import, and the union is below both limits
- **THEN** the result is `affected` with exactly those consumers and any changed tests

#### Scenario: Erased types

- **WHEN** an independent test has only an erased type reference to that helper
- **THEN** the reference adds no runtime consumer, while mixed imports, inline type specifiers in runtime statements and runtime re-exports preserve reach

#### Scenario: The cutoff

- **WHEN** a proper subset weighs 80 percent on Windows and less on Linux
- **THEN** both platforms run the complete suite

### Requirement: Roles outside the graph override file extensions

Changes to non-document paths outside `tests/`, deleted or retyped files, fixtures, snapshots, implicit infrastructure, preloads and their dependencies, configuration, generated inputs or outputs, declarations, data, manifests, lockfiles, workflows, Python files and unreached helpers SHALL give `full`. No qualifying extension SHALL override these roles.

#### Scenario: TypeScript inputs

- **WHEN** a TypeScript fixture, snapshot, generated file, runner configuration, implicit setup or transitive preload dependency changes
- **THEN** the complete suite runs even if tests also import that path

#### Scenario: Removal

- **WHEN** a test is removed or renamed outside the document exemption
- **THEN** its missing former edges cannot justify a subset and CI runs everything

### Requirement: Unknown reach is unsafe throughout the dependency closure

CI SHALL require `full` for incomplete enumeration, parsing or local resolution, invalid preloads, and any potential dependency on a changed path through non-import loading, process execution, filesystem access, generated content, discovery, environment or shared state. This applies inside tests and across source boundaries. An unbounded operation SHALL be assumed to reach every applicable path.

#### Scenario: Hidden second consumer

- **WHEN** a helper imported by one test can also be read, enumerated or launched by another through production code
- **THEN** the answer is full even if the second consumer uses a computed path or an alias

#### Scenario: Unknown loader

- **WHEN** a test or preload can load the changed test through an unresolved alias, local package, unsupported intermediary or computed import
- **THEN** the answer is full

### Requirement: One verified execution plan

CI SHALL permit a reduction only after successful selection, validation, publication and verification of one plan bound to this run, range and checkout. The same inputs SHALL yield byte-identical canonical plans on Linux and Windows. A missing, stale, malformed or inconsistent plan or transfer SHALL trigger complete execution on all platforms, including automatic recovery from late faults. Unverified recovery SHALL fail both required checks.

#### Scenario: Failed selection

- **WHEN** selection fails, publishes stale skip outputs or supplies an invalid matrix
- **THEN** all full jobs run without depending on the defective outputs

#### Scenario: A shard loses its plan

- **WHEN** an affected shard cannot verify the downloaded plan after other shards started
- **THEN** CI starts a separate complete run of all test jobs in the workflow and cannot credit the partial evidence as complete

### Requirement: Deterministic bounded shards

An affected run SHALL use only nonempty slices, at most four on Linux and ten on Windows, balanced deterministically by each platform's weights. Each selected file SHALL run once per platform. Each invocation SHALL fit the platform's encoded command limit and retain its result in the combined evidence.

#### Scenario: One selected file

- **WHEN** one file qualifies below the cutoff
- **THEN** a single shard runs on each platform

#### Scenario: A long slice

- **WHEN** one slice requires several invocations
- **THEN** they cover the slice exactly once and a failure in any invocation fails the shard

### Requirement: Auxiliary tests follow the same decision

CI SHALL run all Python plugin tests and enforce the live schema assertion on both platforms for every nonempty run. Shared MCP and macOS package tests SHALL run their selected intersection in affected mode and their entire area in full mode. Empty intersections SHALL skip only those jobs. A light follow-up classification SHALL have no effect.

#### Scenario: One MCP file

- **WHEN** the only selected file is one of several MCP tests
- **THEN** only that file repeats in shared mode, macOS package tests skip and both Python suites run

### Requirement: Required checks always report

The named checks `validate` and `windows` SHALL always run and return success for intentionally skipped matrices on verified `none` with their other obligations met. Otherwise they SHALL require successful jobs and exact observed coverage for their platform, including expected nonempty shard identities. Cancellation, unexpected skips, test failures and unverified coverage SHALL fail the applicable checks.

#### Scenario: Nothing assigned

- **WHEN** a valid document-only plan skips both matrices, Linux Python and the auxiliary tests, and static checks pass
- **THEN** both checks report success without downloading shard results or running coverage

#### Scenario: False success

- **WHEN** a runner returns zero with an empty assigned shard or a missing, repeated or unexpected file or upload
- **THEN** the platform check fails without accepting a successful matrix result as proof

### Requirement: Complete runs and independent pushes

CI SHALL run everything daily on `main`, on manual dispatch, and on a pull request with the live `full-suite` label or unreadable labels. Each push to `main` SHALL test its own range. Only superseded pull request runs SHALL share a cancelling group. Timing refresh by default SHALL use the latest successful scheduled complete run.

#### Scenario: Rerun with a label

- **WHEN** the label is added to a document-only pull request and CI is rerun
- **THEN** all platforms and auxiliary jobs run in full

#### Scenario: Three rapid pushes

- **WHEN** three pushes arrive while the first is running
- **THEN** each has an independent run and none displaces the scheduled or manual run

### Requirement: Release requires trusted complete evidence

Only a verified full execution with all required, platform and auxiliary jobs successful SHALL earn `full-suite`. Release verification SHALL fail before any build or publication without an unambiguous completed successful run of this repository's designated CI workflow on the exact release commit from a main push, main schedule or trusted manual run on main with exactly one successful `full-suite` job.

#### Scenario: An unrelated green check

- **WHEN** the matching name comes only from a fork, pull request, different workflow, different revision or untrusted manual ref
- **THEN** verification fails

#### Scenario: Inconclusive evidence

- **WHEN** evidence is missing, unreadable, ambiguous, skipped, cancelled or unsuccessful
- **THEN** verification fails and provides the manual full-run remedy

### Requirement: The failed scheduled run is the only signal

A failed or missing complete result SHALL fail the scheduled workflow independently of the audit. Diagnostics SHALL remain inside that run. CI SHALL have read-only repository permissions and SHALL publish no issue, comment or other notification.

#### Scenario: A non-shard job fails

- **WHEN** the daily package job fails without any failed test file
- **THEN** the scheduled run fails and identifies the failed job even if the audit cannot finish

### Requirement: Historical evidence distinguishes selection from execution

Every run SHALL retain the actual range, event, revision, selector version, decision, selected files, executed files, failures and completeness per platform. A daily failure SHALL be compared with actual historical push decisions on the same platform. CI SHALL distinguish omission, selected failure, failure to execute, a document exemption and insufficient evidence without recomputing past decisions.

#### Scenario: A demonstrated omission

- **WHEN** a file passes at a recorded push base and reproducibly fails at its head and the historical affected selection omitted it
- **THEN** the audit reports `missed` for that push and platform

#### Scenario: A selected file

- **WHEN** the same transition has a recorded selection including the file
- **THEN** a recorded failure gives `selected` and proven nonexecution gives `execution-gap`

#### Scenario: Intentional exemption

- **WHEN** the transition belongs to a verified document-only push
- **THEN** the audit reports `document-exemption`

### Requirement: Replay is bounded and conservative

The audit SHALL run only for failed daily runs, replay only failed files on their failing platforms, check a passing baseline and reproduce the failure within fixed time, history, file and disk limits. Unsupported, missing or inconsistent evidence and exhausted budgets SHALL give `unattributed` with a reason. Replay SHALL clean up on completion or interruption.

#### Scenario: Uncertain history

- **WHEN** the baseline is absent, equals the head, lacks the test or already fails, or a push record is missing
- **THEN** the audit makes no claim of a selection miss

#### Scenario: Intermittent failure

- **WHEN** the daily failure passes on replay or cannot be reproduced within budget
- **THEN** the audit records the reason without changing the failed workflow result
