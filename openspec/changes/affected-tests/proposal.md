# Proposal

## Why

Open Second Brain runs four Linux test shards even for a spelling correction. Ordinary changes should pay for the tests of the areas they touch. Runtime imports identify many consumers, while process launches, loaders and filesystem discovery require additional coverage.

## What Changes

- Use one verified decision per pull request and main push. Run no tests for eligible document-only changes. Select runtime consumers for source, test and mixed changes. Include boundary metadata readers for modularity relocations.
- Bound indirect dependencies per test. Run the complete suite when safe selection cannot be established.
- Keep static checks on every head. Separate common and shared MCP setup. Skip Python test work for isolated TypeScript test changes.
- Verify exact execution on both platforms. Keep `validate` and `windows` reporting even when nothing is assigned. Recover from selection and delivery faults with a complete run.
- Run everything daily on `main`, on dispatch and for the live `full-suite` label. Require trusted complete success on the release commit before building.
- Compare reproducible daily failures with recorded execution. A failed scheduled workflow is the only signal.
- Require real-tree acceptance that rejects a selector returning `full` for ordinary changes.

## Capabilities

### New Capabilities

- `test-selection` defines selection, execution evidence, required checks, complete runs, release eligibility and bounded regression audit.

## Impact

The change affects CI and release verification, selection and timing scripts, test setup, workflow tests and repository guidance. It uses the existing extractor and adds no dependencies or required check names. Repository and workflow access stays read-only. This tooling change has no product source, packaging, version, changelog or release deliverable.
