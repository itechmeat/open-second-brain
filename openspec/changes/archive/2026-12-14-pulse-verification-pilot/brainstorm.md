# Brainstorm

## Problem

A test that compares two boards could pass if both discarded the same late record. A model could also pass by never admitting that record. How can the pilot show which result was due and that the check would notice its loss?

## Related work

- `tests/core/pulse/convergence.test.ts` exchanges shards between stores. It covers the surrounding machinery that a pure fold leaves out.
- `tests/contract/` protects stored bytes and released data. The in-process helpers under `tests/helpers/` isolate command and server calls. Neither supplies expected merge results.
- `verification/sample/` and `tests/verification/sample/` demonstrate bounded checks and a counted generator. The sample can switch off its own guard. The product has no such switch.

## Doubts

1. The older number scheme in `openspec/specs/pulse-board/spec.md` describes a device suffix. Which promise applies to current raises? The later record kinds and project token requirements distinguish a claim from the right to use it.
2. Does a successful fold at the end establish conformance? An invalid rejection can disappear on the very next delivery. The intermediate board matters.
3. Can a solver counterexample serve as a permanent example? A witness may have several solutions. A different valid solution must not force an edit to a kept trace.

## Approaches considered

1. Drive writes through the command line. This exercises validation, but local writes hide races that arise only after sync.
2. Implement a reference reducer in TypeScript. This introduces another authority for the expected state whose agreement with Quint remains to be established.
3. Bound the inputs separately for each promise, explore every delivery within that bound, and replay selected choices from the same model. This gives a precise limit on what the check establishes.

## Decision

Use the third approach. Keep an independent, hand-worked pair beside each promise so a shared mistake in a model and its translation has a concrete test.

## Rejected

- Sorting the input in a test would conceal a fold that trusts delivery order.
- Treating a crash of a patched copy as a detected defect would reward a broken patch.
- Replacing the existing store examples would lose coverage outside the model.
