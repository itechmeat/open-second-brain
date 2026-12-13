# Brainstorm

## Problem

Give protocol verification a place, pinned tools, a command and a CI job before the first protocol is modelled, and write down the rules that keep a green result meaningful. The proof that the toolchain works is one small sample model, and the proof that the job can fail is a negative control: a fault put in on purpose that the checker must find.

## Related work

1. `docs/module-conventions.md` rule T3 names the third tier and leaves its definition to the time the first tier 2 module is declared. This change supplies the tools and the rules that definition will refer to; it does not declare a module.
2. `scripts/link-ratchet.ts` and `scripts/module-boundaries.ts` are the precedents for a development script with a package script and tests under `tests/scripts/`.
3. The suite has no property-based test and no dependency for one. `package.json` pins its formatter and linter to exact versions.
4. No change in flight under `openspec/changes/` adds a model, a property library or a CI job for either.

## Doubts

1. Which checker result counts. Random simulation finds shallow faults and proves nothing by passing; the bounded checker covers every run up to its step bound, and needs Java and a download of about 190 megabytes on first use.
2. The checker exits with the same code for a counterexample and for an error (an unknown name, a missing Java). A job that reads only the exit code would take an error in a negative control for the expected failure.
3. Whether the pinned checker runs under Bun or needs Node in CI.
4. How to prove that the job can fail without committing a broken model as if it were right.
5. Where the rules live: beside the models, or among the documents.
6. Whether trace export and replay belong here. Replay needs an adapter to real code, and there is no protocol yet.
7. Windows: the model check needs Java and a download; the property library must run in every shard.
8. A new top-level folder must not enter the published package.

## Approaches considered

1. **Tools only, no sample.** Nothing would prove that the pinned versions run in CI, and the first protocol would debug the toolchain. Rejected.
2. **Random simulation as the gate.** Fast and needs no Java, but a pass is not evidence. Rejected as the gate; allowed for local exploration.
3. **Bounded model checking through a runner that classifies the output into three result words and reads a list of checks per protocol.** Chosen. The runner, not the workflow file, holds the rules, so they are tested in the ordinary suite with a stand-in for the checker, on every platform.
4. **A shell step per check in the workflow.** No tests, and the exit-code problem of Doubt 2. Rejected.
5. **One list of checks for the whole repository.** Every protocol would edit the same file. Rejected for one list per protocol folder.
6. **Trace replay now, on a toy.** A replayer with no real adapter proves little and fixes an interface before its first user. Deferred to the first protocol; the facts measured about trace export are recorded in the design.

## Decision

A folder `verification/` with one sample protocol; Quint and fast-check pinned to exact versions; a runner that discovers `verification/<protocol>/checks.json`, runs each check with the bounded checker at its stated bound and classifies the result from the output and the counterexample file; a Linux CI job that runs it and then runs its self-test, in which a known-bad model declared as good must be reported as a failure; a property sample in the ordinary suite; a rules page under `docs/`.

## Rejected

1. A mutation testing framework: none has a first-class runner for `bun:test`, and a full run per mutant does not scale here. Seeded faults are written by hand.
2. A second modelling language: one language per protocol; the pinned one is readable without knowing a programming language.
3. Adding the job to the needs of the `validate` check in this change: the sample guards nothing of the product yet.
4. A `CHANGELOG.md` entry: nothing a user can observe changes.
5. Modelling a protocol of the product: each protocol is a change of its own.
