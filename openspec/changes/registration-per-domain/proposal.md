# Proposal

## Why

Unrelated features of Open Second Brain share a command manifest, tool registries, profile lists and test timing files. Moving one domain can conflict with moving another even when their behaviour is independent.

## What Changes

1. Split CLI and MCP registrations by planned module inside their existing entry units. Compose the same ordered surfaces through the existing exports.
2. Record Windows and Linux measurements separately per run. Supply the same replayed platform weights to test selection and execution.
3. Share one pull request with `affected-tests`. Merge that branch before implementation and adapt the timing inputs to its selector and shard jobs. `tasks.md` defines the boundaries.

## Capabilities

### New Capabilities

- `registration-per-domain` covers ownership of registrations, preservation of the composed surfaces and independent test timing contributions.

## Impact

No handler relocation, new module declaration, dependency, public interface change or change to the separate dream server. The source distribution gains registration files. CI gains deterministic timing preparation. Preserve the `affected-tests` policy for documentation, import graph selection, daily runs and pre-release runs.

No version bump, release heading or entry under `## [Unreleased]` in `CHANGELOG.md`. The change has no user-visible effect.
