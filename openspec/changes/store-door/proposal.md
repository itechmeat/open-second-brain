# Proposal

## Why

A caller can give Open Second Brain a store root and a device and still use another machine's state directories. A read can change the clock of a later write through a process-wide map. The same directory holds the append protocol and the interpretation of particular kinds of records. Publishing everything in that directory would make those interpretations part of the storage contract.

## What changes

Give the catalogue's planned store one declared door. Make the inputs to an open explicit, bind reads and writes to its lifetime and keep the existing store format. Put the protocol behind both the door and existing product calls. Record which files still belong to other subjects and what ends each exception.

Declare `core/store-engine` through in-place extraction after the composition, relocation and storage cuts. Provide device-free reads, reads by path for stores that cannot be opened, explicit shared state and tier 2 evidence. No whole-file moves or new shims. The change ships in two pull requests with their own acceptance: the model and the read side first, then the write side, conformance and the archive. Together they carry the contract page, tests, model and compatibility proof.

## Capabilities

### New capabilities

- `store-door` defines the portable boundary of the storage engine, its state, its compatibility obligations and the evidence required to declare it.

## Impact

The shared paths and reconciliation rules are in design Decision 8. Existing commands, tools, plugin registrations, stored bytes and upgrade behaviour remain compatible. No version bump, release heading or line under `## [Unreleased]` in `CHANGELOG.md` is due. There is no user-visible change.
