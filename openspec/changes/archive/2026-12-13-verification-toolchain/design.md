# Design

## Context

1. The pinned versions are Quint 0.35.0, fast-check 4.11.0 and Apalache 0.62.4. The commands worked with the `protobufjs` postinstall blocked. No trusted dependency is needed.
2. Quint ran under Bun 1.4.5 locally. CI uses Bun 1.4.4. Keep one runtime and verify startup with the CI pin.
3. `quint verify` checks all runs up to a step bound with Apalache. Java 17 or newer is required. The first use downloads about 190 MB into `QUINT_HOME` (default `~/.quint`). The sample took about 15 seconds cold and 3 warm.
4. Recorded results show why exit status alone cannot establish a violation.

   | Outcome | Exit | Diagnostic | ITF |
   | --- | --- | --- | --- |
   | No violation | 0 | `[ok] No violation found` | absent |
   | Violation | 1 | `[violation] Found an issue`, violated definition on a later line, `error: found a counterexample` | JSON trace |
   | Unknown definition | 1 | `error: [QNT404] Name '<name>' not found` | absent |

5. `quint run` is random simulation. Its `--mbt` traces include action and choice data unavailable from `verify`. Replay, adapters, committed traces and a seeded-fault script await a real protocol under T3.
6. This change adds no product model, source change, temporal check or required merge check. The sample exercises invariants only. The package allowlist excludes `verification/`.

## Decisions

### Decision 1. Files

`verification/README.md` explains protocol layout, local commands, Java, the download and `QUINT_HOME`, and links the rules. The sample lives in `verification/sample/` with `model.qnt`, `controls.qnt` and `checks.json`. The import-safe entry `scripts/verify-models.ts` and helpers under `scripts/verification/` expose the runner for tests. Decisions 6 to 9 list tests, documentation and shared files. Keep every new TypeScript file below 700 lines.

### Decision 2. The sample

In `model.qnt` at most one of two workers may hold the claim.

```quint
module claim {
  const guarded: bool
  val WORKERS = Set("a", "b")
  var holders: Set[str]
  action init = holders' = Set()
  action acquire = {
    nondet w = WORKERS.oneOf()
    all {
      not(holders.contains(w)),
      guarded implies holders.size() == 0,
      holders' = holders.union(Set(w)),
    }
  }
  action release = {
    nondet w = WORKERS.oneOf()
    all { holders.contains(w), holders' = holders.exclude(Set(w)) }
  }
  action step = any { acquire, release }
  val atMostOneHolder = holders.size() <= 1
  val neverHeld = holders.size() == 0
}

module model { import claim(guarded = true).* }
```

`controls.qnt` reuses the model without copying it:

```quint
module unguardedClaim { import claim(guarded = false).* from "./model" }
```

`checks.json` lists three checks, all with `maxSteps` 6:

| `id` | `kind` | `file` | `main` | `name` | `guards` | Expected word |
| --- | --- | --- | --- | --- | --- | --- |
| `one-holder` | `invariant` | `model.qnt` | `model` | `atMostOneHolder` | | `PASS` |
| `one-holder-control` | `control` | `controls.qnt` | `unguardedClaim` | `atMostOneHolder` | `one-holder` | `FAIL` |
| `one-holder-witness` | `witness` | `model.qnt` | `model` | `neverHeld` | `one-holder` | `FAIL` |

The witness demonstrates that a worker can take a claim. Preserve the three checks and expected words if the pinned tools require a syntax correction.

### Decision 3. The list of checks

Validate the entire selection before starting Quint. Read immediate protocol directories of `<root>/verification/` in code unit order. A missing directory or zero protocols is an input error. `--only` selects one existing directory by exact name, a single nonempty component without separators or a drive prefix. Reject `.`, `..` and links escaping `verification/`. It cannot accompany `--self-test`.

Each selected folder needs a readable `checks.json` object containing only a nonempty `checks` array. Each entry has exactly these fields:

- `id`, `file`, `main` and `name` are nonempty strings. IDs are unique within the list. The `kind` is `invariant`, `control` or `witness`. The model must be an existing regular file inside the protocol directory, with a relative forward-slash path without backslashes, drive prefixes, empty components, `.` or `..`.
- `maxSteps` is a positive integer. Controls and witnesses require `guards` naming an invariant ID in this list. Invariants omit it. Each invariant needs at least one of each and all must share its bound.

Invalid arguments, missing files, parse errors and every violation above exit 2 with a diagnostic and zero checker calls.

### Decision 4. Runner and result words

`bun run verify:models [--root <dir>] [--only <protocol>] [--json] [--self-test]` defaults to the current directory. Use the Quint installation beside the script regardless of root. Run each check once in list order with Bun, without a shell, with a 180-second timeout and exported `APALACHE_VERSION` set to `0.62.4`.

`quint verify <file> --main <main> --invariant <name> --max-steps <maxSteps> --apalache-version <APALACHE_VERSION> --out-itf <path>`

Each check gets a distinct, initially absent temporary ITF path. Clean up all temporary files and the self-test directory in `finally`, including on errors and timeouts. Clear `FORCE_COLOR` and set `NO_COLOR=1` in the child. Combine stdout and stderr as lines, strip ANSI CSI escapes and accept LF and CRLF.

| Word | Required evidence |
| --- | --- |
| `PASS` | Normal exit 0 and the recorded `[ok] No violation found` marker |
| `FAIL` | Normal nonzero exit, `[violation] Found an issue`, a violated-definition line ending in the literal checked name and this check's ITF JSON object with a `states` array of length at least one |
| `INCONCLUSIVE` | All other outcomes, including conflicting markers, startup errors, timeouts, missing or malformed evidence |

Match the escaped name at line end, preceded by start of line or a character outside `[A-Za-z0-9_]`. Thus `other_atMostOneHolder` cannot establish `atMostOneHolder`. One state suffices for a violation in `init`.

Expect `PASS` for invariants and `FAIL` for controls and witnesses. After validation an ordinary run exits 0 for all expected words, otherwise 1 naming every mismatch. Report as text or one JSON object on stdout with Quint and Apalache versions and, per check, protocol, `id`, `kind`, `name`, `maxSteps`, actual and expected words and duration in milliseconds.

### Decision 5. Self-test

`--self-test` selects the sample, validates it and works only on a temporary copy. Redirect only `one-holder` in the copied list to `controls.qnt`, main `unguardedClaim`. Exit 0 only if the ordinary verdict would be exit 1 and all three named checks return `FAIL`. A passing or inconclusive control or witness invalidates the demonstration even if the invariant fails. Any other completed result exits 1. Decision 3 input errors still exit 2.

### Decision 6. Acceptance of the runner

Run `bun test tests/scripts/verify-models*.test.ts` on every platform with recorded diagnostics and a stand-in checker. The suite must pass and detect each violation below without Quint, Java or network access.

| Case | Expected outcome |
| --- | --- |
| Context item 4 in order, plain or ANSI-coloured, split across streams, LF or CRLF | `PASS`, `FAIL`, `INCONCLUSIVE` with both colour environment settings asserted |
| Violation with one state, then `{"states":[]}`, missing array, non-array, broken JSON or absent file | Only the first is `FAIL`, all others `INCONCLUSIVE` |
| Different name including suffix collision, exit 0 without success marker, timeout or startup error | `INCONCLUSIVE` |
| A trace followed by a violation without a trace | Distinct paths, second inconclusive, no leftover files after success, error or timeout |
| Passing control or witness, failing invariant, any inconclusive check | Exit 1 naming each mismatch, no retry |
| Every Decision 3 refusal, including empty discovery, empty checks, missing model, invalid later list, unsafe or unknown selection and combined flags | Exit 2, zero checker calls |
| Real sample and valid `--only sample` | Exactly Decision 2's entries and expected words, exit 0 with matching results |
| Self-test with three failures, then each check separately changed to `PASS` or `INCONCLUSIVE` | Only three failures yield exit 0, other runs exit 1, copy removed and original unchanged |
| Actual dev pins and verification job cache key | Both pins match `/^\d+\.\d+\.\d+$/` and Decision 9, key matches exported `APALACHE_VERSION`. A range or stale cache version fails |

### Decision 7. The property sample

`tests/verification/sample/claim.ts` is a small implementation of the claim with the same guard as a parameter; it lies under `tests/` because it is not part of the product. `claim-properties.test.ts`, with a fixed seed and a fixed number of runs:

1. the property "after every command at most one worker holds the claim" holds for the guarded implementation over generated command sequences;
2. the seeded fault: the same property over the unguarded implementation is reported as failed by `fc.check`, with a shrunk counterexample of exactly two commands, two acquisitions by different workers;
3. the generator reaches the situation: the number of generated sequences in which a worker tries to acquire while another holds is asserted to be at least a stated threshold, and the same counting function, given a generator that never produces a second worker, is asserted to fall below it.

### Decision 8. The rules page

`docs/verification.md`, at most 120 lines, written as rules of the repository in neutral language. It states, each as a short numbered rule:

1. **Scope and vocabulary**: which modules owe this (tier 2), and the terms state, action, invariant, bound, assumption, counterexample, negative control, witness, seeded fault, conformance.
2. **Sources**: an invariant is one sentence that can be read aloud, written from the specification and the public type declarations of the protocol, collected in the protocol's `source-packet.md`, never from the implementation or its tests; a sentence without a source is an open question, not an invariant.
3. **What a model must cover**: the boundary in one paragraph; the environment as it is (late, duplicate and out-of-order delivery, a crash between any two writes that are not atomic by design, a holder wrongly judged dead), never an assumption that already forbids the bad step; the durable facts a reader or a recovery consults as state; distinct occurrences kept distinct; `step` as one top-level choice of named actions; whatever replay compares kept as a state variable; the bound stated exactly as actors, data and steps.
4. **When a property is acceptable**: it has a source, a paired example (two inputs that differ in one fact, with both expected results written by hand), a negative control in a separate module that reuses the model and fails on that invariant, and a witness, both at the invariant's own bound; a property tied to code also has a seeded fault, kept as a patch and applied only to an isolated copy, that makes the property's own check report the named wrong result, and asserted counters for the situations its generator must reach; a temporal property is reported as "no violation up to the bound under the stated fairness assumptions".
5. **How a trace is replayed**: a trace comes from the model's own `init` and `step` and records the action and the choices of every step; an adapter maps each action to calls of the real code and compares the observation after every step; the adapter only projects and translates, and never supplies a default, reorders, normalises, repairs or leaves out a mapped field; a committed trace is re-derived from the current model in CI; compared values are deterministic state, never generated text.
6. **Result words**: exactly `PASS`, `FAIL`, `INCONCLUSIVE`, always with the bound, the assumptions and the tool versions; a timeout, an error or a skipped step is `INCONCLUSIVE` and fails the gate; no retry until green.
7. **Weakening is a contract change**: deleting or rewording an accepted invariant, narrowing a generator, adding a precondition that discards a counterexample, lowering a bound, raising a timeout, skipping a check, editing a kept trace, removing a mapped field, restricting an environment action, lowering a counter threshold or narrowing the paths that trigger the job is stated as such in the pull request, with what prompted it.
8. **A counterexample is read before it is fixed**: it is a defect of the product, a wrong invariant or a wrong model, and the pull request says which.
9. **A change of a modelled protocol starts in the model.**
10. **Data and tests**: synthetic records only; an example test is deleted only when a gated property implies each of its assertions, a counter shows the generator reaches its situation, and a seeded fault in the branch it guards is caught.
11. **Statuses** of an invariant: candidate, accepted, modelled, conformant, gated; and rejected, modelled-only, deferred, each with its reason.
12. **Layout** of `verification/<protocol>/` (`source-packet.md`, `invariants.md`, `decisions.md`, `model.qnt`, `controls.qnt`, `checks.json`, `mapping.md`, `faults/`, `traces/`) and of `tests/verification/<protocol>/`, and the command `bun run verify:models`.

Link the page in `docs/README.md` immediately after the module conventions.

### Decision 9. Shared files, CI, platforms and cost

1. Add exact `devDependencies` entries `@informalsystems/quint` 0.35.0 and `fast-check` 4.11.0 plus `"verify:models": "bun run scripts/verify-models.ts"` to `package.json`. Regenerate `bun.lock` only through `bun install`. Preserve concurrent changes to shared files.
2. Append one unconditional `verification` job in `.github/workflows/ci.yml` on the existing events, `ubuntu-26.04`, timeout 10 minutes. Leave `validate` and its needs unchanged. Pin every action, including checkout, Bun setup, `actions/setup-java`, `actions/cache` and `actions/upload-artifact`, to a full 40-character SHA with a version comment.
   - Check out, set up Bun as in the other jobs and Java 21, and run `bun install --frozen-lockfile`.
   - Set job-wide `QUINT_HOME` before caching and checking with `echo "QUINT_HOME=$RUNNER_TEMP/quint" >> "$GITHUB_ENV"`. Cache `${{ runner.temp }}/quint` under `${{ runner.os }}-apalache-0.62.4`. Local `actionlint` rejects the `runner` context in job-level `env`. The existing CI workflow uses it in step inputs where it is valid.
   - Run `set -o pipefail; bun run verify:models --json | tee "$RUNNER_TEMP/verification-report.json"` in Bash. Upload `${{ runner.temp }}/verification-report.json` with `if: always()` so a failed check leaves both logs and an artifact. Then run `bun run verify:models --self-test` on success.
3. Add “Verification” after “Module conventions” in `CLAUDE.md`, covering the rules, command, protocol folder with `checks.json` and the job running every list. Preserve the relocation paragraph and “Stored data baseline”.
4. Keep the product catalogue, version, changelog, package allowlist and `package-files.txt` unchanged.
5. Real checks run on Linux. Runner tests and the property sample run across platforms with forward-slash paths, argument lists and either line ending.
6. Together the new tests run within 5 seconds on Linux. If a Windows file exceeds 5000 ms, refresh `.github/windows-test-timings.json` via `.github/scripts/windows-timings.sh <run-id>`, preserving other changes. No manual Linux timing edits.

## Risks

A cold cache requires a download. Download failures and unrecognised output are inconclusive and fail the job without retry. A checker that cannot start under the pinned Bun blocks adoption. Until a real protocol requires this job, a failed sample remains visible outside the required gate.
