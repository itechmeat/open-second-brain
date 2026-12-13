# Proposal

## Why

A change to one feature of Open Second Brain can touch the same command manifest, tool registry, profile lists and test timing files as an unrelated change. Most of the resulting conflicts concern ordering or measurements, even when neither feature depends on the other.

## What Changes

1. Split command and tool registrations by planned module inside the CLI and MCP entry units. Compose them through the existing exports. Keep handlers, dispatch, tool definitions and public behaviour intact.
2. Make Windows and Linux timing folds additive. Each run contributes measurements under its own path. Each shard builds its timing input from committed data.
3. Deliver the split, its compatibility proof and the timing procedure in one pull request. The file lists and phase boundaries are in `tasks.md`.

## Capabilities

### New Capabilities

- `registration-per-domain` covers independent registration, preservation of the composed surfaces and merging the timing contributions of independent changes.

## Impact

The package still ships the entry units as source. No new dependency, module declaration, handler relocation, change to the separate dream server, feature catalog edit or snapshot update. The shared CI and guidance edits are described in design Decisions 4 and 5.

No version bump, release heading or line under `## [Unreleased]` in `CHANGELOG.md`. The change has no user-visible effect.
