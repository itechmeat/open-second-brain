# Proposal

## Why

Open Second Brain needs stable kernel imports before storage and other modules can declare their dependencies. Today even a caller that already knows the vault and observation time can accidentally use a relative root or a default clock.

## What Changes

- Establish a first set of declared kernel modules with named exports and explicit inputs. The spec delta defines the public surface.
- Move a small, closed set of files with forwarding shims. Preserve the current callers and prove the new contracts through the doors.
- Record the existing imports once, align the catalogue with the declarations and keep the published source tree complete.

## Capabilities

### New Capabilities

- `kernel-doors` covers the supported kernel imports, their context and their compatibility with existing code.

## Impact

One additive change. Existing command, MCP, plugin and storage behaviour stays fixed. No version bump, release heading or line under `## [Unreleased]` in `CHANGELOG.md` is due because there is no observable product change.

Design decisions 1 and 2 delimit the work. The tasks table separates deliverables, archive bookkeeping and conditional timing updates. Migrating callers and retiring shims remain separate changes.
