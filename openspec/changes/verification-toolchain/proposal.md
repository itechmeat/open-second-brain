# Proposal

## Why

The module conventions of Open Second Brain give the few modules that hold a stateful, concurrent or irreversible protocol a third tier of verification (rule T3 of `docs/module-conventions.md`): a design model checked over every order of events inside a stated bound, and checks that tie the model to the code. Example tests cover the sequences somebody thought of; a model checker covers every sequence inside its bound. Nothing for this exists in the repository today: no folder, no pinned tool, no CI job, and no written rule for what makes such a check worth trusting. Without the rules a green result means little, because a model can be made to pass by assuming its conclusion or by narrowing what it explores.

## What Changes

1. A top-level folder `verification/`, outside the published package, with a `README.md` and one sample protocol, `verification/sample/`: a small Quint model of a claim that at most one worker may hold, a control module that reuses the model with its guard removed, and a list of the checks to run.
2. Two pinned development dependencies: the Quint model checker and the fast-check property library.
3. A runner, `scripts/verify-models.ts`, started with `bun run verify:models`, that runs every listed check with the pinned checker and gives each exactly one result word: `PASS`, `FAIL` or `INCONCLUSIVE`. It succeeds only when every invariant passes, every negative control and every witness fails with a counterexample for the named definition, and nothing is inconclusive. It rejects empty selections and requires both a control and a witness at the same bound for each invariant.
4. A CI job, `verification`, on Linux, that runs the runner on the sample and then proves that the job can fail: the same control, declared as if it were an invariant, must fail the ordinary run while the control and witness both produce their expected counterexamples.
5. A sample property test with fast-check in the ordinary suite, with a seeded fault that the property must catch and a counter that proves the generator reaches the situation that matters.
6. A rules page, `docs/verification.md`: what a model must cover, when a property is acceptable, how a trace is replayed, the result words, and what counts as weakening a check.

No file under `src/` changes and no behaviour of the product changes. No protocol of the product is modelled by this change. No version bump and no `CHANGELOG.md` entry: nothing a user can observe changes.

## Capabilities

### New Capabilities

- `verification-toolchain`: the folder, the pinned tools, the runner, the CI job and the rules for protocol verification, proven on one sample model with a negative control.

## Impact

1. New: `verification/README.md`, `verification/sample/` (three files), `scripts/verify-models.ts` with helpers under `scripts/verification/`, `tests/scripts/verify-models*.test.ts`, `tests/verification/sample/` (two files), `docs/verification.md`.
2. Shared files, each with its reconciliation rule in design Decision 9: `package.json` (two development dependencies and one script), `bun.lock`, `.github/workflows/ci.yml` (one new job), `CLAUDE.md` (one new section), `docs/README.md` (one line). The timing files change only under the rule of design Decision 9.
3. Package: `verification/` is not listed in `package.json` `files`; `bun run pack:check` passes with `package-files.txt` unchanged.
4. CI: one more Linux job of about a minute that needs Java and downloads the bounded checker on a cache miss.
5. The pull request carries `relocation-tool`, `verification-toolchain` and `store-compat-baseline`, each with its archive and spec, including `openspec/specs/verification-toolchain/spec.md`. Their `CLAUDE.md` edits belong to “Module conventions”, “Verification” and “Stored data baseline” respectively. The optional Windows timing update shares `.github/windows-test-timings.json`.
