# Proposal

## Why

Unrelated features of Open Second Brain share a command manifest, tool registries, profile lists and test timing files. Moving one domain can conflict with moving another even when their behaviour is independent.

## What Changes

1. Split CLI and MCP registrations by planned module inside their existing entry units. Compose the same ordered surfaces through the existing exports.
2. Make Windows and Linux timing folds independent by recording each run separately and composing the timing input before sharding.
3. Deliver both changes and their compatibility evidence in one pull request. `tasks.md` defines the file and phase boundaries.

## Capabilities

### New Capabilities

- `registration-per-domain` covers ownership of registrations, preservation of the composed surfaces and independent test timing contributions.

## Impact

No handler relocation, new module declaration, dependency, public interface change or change to the separate dream server. The source distribution gains registration files. CI gains a deterministic timing preparation step.

No version bump, release heading or entry under `## [Unreleased]` in `CHANGELOG.md`. The change has no user-visible effect.
