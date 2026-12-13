# Proposal

## Why

Open Second Brain runs four Linux test shards even for a spelling correction. Import-based selection can reduce test work, but tests also start processes, discover files and read them as data. A missing import edge cannot justify skipping a test.

## What Changes

- Use one verified decision for each pull request and main push. Skip tests for pure document changes, run a subset only for proven test dependencies, and run everything on uncertainty.
- Keep static checks on every head. Separate Python tests from static work and shared MCP setup from the common preload.
- Verify exact execution on both platforms. Keep `validate` and `windows` reporting even with no shards. Recover from selection and delivery faults with a complete run.
- Run everything daily on main, on dispatch and for the live `full-suite` label. Require a trusted green `full-suite` job on the release commit before building.
- Compare reproducible daily failures with recorded execution. A failed scheduled workflow is the only signal.

## Capabilities

### New Capabilities

- `test-selection` defines the decision, execution evidence, required checks, complete runs, release eligibility and bounded regression audit.

## Impact

The change affects CI and release verification, selection and timing scripts, test setup, workflow tests and repository guidance. It uses the existing extractor and adds no dependencies or required check names. CI reads pull requests and workflow evidence with read-only permissions. This tooling change has no product source, packaging, version, changelog or release deliverable.
