# Proposal

## Why

Open Second Brain keeps credentials in an encrypted store, decides who may use one, runs a command with one injected value and scrubs what comes back. That custody is a stateful protocol over key material, so the catalogue gives it tier 2. Today callers reach its files one by one, an invocation starts a child from portable code, and nothing proves the protocol under faults. The files already lie at their final paths; what remains is the door, the explicit authority, the declaration and the proof.

## What Changes

- Declare `core/brain/secrets` as a portable domain module of tier 2, with one named door, exact dependencies and an exception for each temporary file import in the forms of rule M1. No file moves and no shim is created.
- Give the owned operations an explicit context and bind the secret invocation to one host implementation that runs exactly the matched argument vector. Keep the process-wide held keys and token indexes under exceptions to S1 and S2 recorded on the contract page, each ending when a named handle holds the value. Carry the recorded offer read into the declaration and clear every other process use: the adoption staging name takes a random suffix and the warnings leave through the required owner-protection input.
- Route the existing `brain secret`, vault-backed `secrets list` and `secrets status` handlers and the `brain_secrets` tool through the door at demand. Preserve the registration tables, the environment-only path and lazy resolution. No existing load point gains a file, so the accept file is empty.
- Where `combined-relocation` admitted the two reference files of the row into the root, give them their place in the module without widening the door beyond the names that importers able to move take.
- Write the contract page, test its six promises through the door and verify the custody protocol under bounded faults within the time budget of the verification job: three invariants, each with a control, a witness, replay through the door, exercised counters and an isolated seeded fault.
- Secret detection and redaction stay exactly as strong across reference resolution, execution, audit, export and MCP responses, and seeded faults prove that the suites reach the production redaction path.

## Capabilities

### New Capabilities

- `secret-custody-module` defines the module boundary, access decisions, protected state, redacted outputs and verification obligations.

## Impact

The change reaches the level declared. The measured `unmet` lines are stated in the pull request: the exceptions for files of owners not declared yet, the carried offer read with the recorded edges of shipped importers, and the four lines under `## Exceptions` on the contract page. Later changes meet them.

Preconditions, as merged changes: `relocation-rules`, `decouple-storage-and-diagnostics`, `store-door`, `cut-remaining-cycles` (with its custody cuts and the removal of the owner-protection forwarding file under the unit), `kernel-door-sweep`, `preparatory-cuts` and `combined-relocation`. It depends on no other substantive pull request of the phase; it is merged after `policy-door` only because both regenerate the same records.

This module stays in a pull request of its own: it holds key material and a formal model, and its proof must be judged without any other module's changes. No relocation, no change of stored format, public surface, dependencies or release files.
