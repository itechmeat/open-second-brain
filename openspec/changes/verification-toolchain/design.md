# Design

## Context

Facts this change is written against. Versions, sizes and timings were measured on the day of writing with the commands given; one that has drifted is re-measured and recorded, never a reason to stop (see `tasks.md`).

1. Quint is the npm package `@informalsystems/quint`, version 0.35.0 today (`npm view @informalsystems/quint version`); its command is `node_modules/.bin/quint`. fast-check is the npm package `fast-check`, version 4.11.0 today. Installing both with Bun adds about 46 megabytes to `node_modules` and reports one blocked postinstall script, of `protobufjs`; every command below worked with it blocked.
2. Measured with Bun 1.4.5 as the runtime of the Quint command: `quint typecheck <file>`, `quint run` and `quint verify` all work, so the job needs no Node.
3. `quint verify <file> --main <module> --invariant <name> --max-steps <n> --apalache-version <v> --out-itf <path>` is bounded model checking of every run up to the step bound. It uses Apalache, which needs Java 17 or newer and is downloaded on first use, about 190 megabytes, into the directory named by the environment variable `QUINT_HOME` (by default `.quint` in the home directory). Without `--apalache-version` Quint 0.35.0 takes Apalache 0.62.4. A first run took about 15 seconds with the download, a later one about 3.
4. What `quint verify` prints and returns today:

   | Outcome | Exit code | Output holds | Counterexample file |
   | --- | --- | --- | --- |
   | no violation up to the bound | 0 | `[ok] No violation found` | not written |
   | a violation | 1 | `[violation] Found an issue`, then a line that ends with the name of the violated definition, then `error: found a counterexample` | written, JSON with a key `states` |
   | an unknown definition name | 1 | `error: [QNT404] Name '<name>' not found` | not written |

   So the exit code alone does not tell a counterexample from an error.
5. `quint run` is random simulation: it finds shallow faults and proves nothing by passing. By default it downloads a native evaluator into `QUINT_HOME`; `--backend typescript` needs no download. `quint run --mbt --n-traces <k> --out-itf 'trace-{seq}.itf.json'` writes traces in ITF JSON with the action taken (`mbt::actionTaken`) and the nondeterministic picks (`mbt::nondetPicks`) in every state. `quint verify` does not accept `--mbt`. `quint test` runs the `run` definitions of a model whose names end in `Test`.
6. `.github/workflows/ci.yml` runs its Linux jobs on `ubuntu-26.04` with Bun 1.4.4, pins every action by its full commit identifier with the version in a comment, and installs with `bun install --frozen-lockfile`. The required check of the repository is the job `validate`. The file `.github/dependabot.yml` proposes weekly updates of Bun dependencies.
7. `package.json` `files` lists what is published; a top-level folder that is not listed is not packed, and `bun run pack:check` compares the packed paths with `package-files.txt`. `bun run fmt:check` covers every `.json` and `.ts` file of the repository. `tsconfig.json` includes `scripts/**/*.ts` and `tests/**/*.ts` and nothing under `verification/`.
8. `fc.check(property, { seed, numRuns })` returns a result with `failed` and the shrunk `counterexample`; `fc.assert` throws on failure. Both run inside `bun:test` with no adapter (measured).

## Goals / Non-Goals

**Goals:** a place for models outside the package; tools pinned to exact versions; one command that runs every listed check and reports result words; a CI job that runs it and is proven able to fail; a property sample that runs on every platform; the rules as a tracked page.

**Non-Goals:**

1. A model of any protocol of the product, and any change under `src/`.
2. Trace export, a trace replayer, an adapter, committed traces, and a script that applies seeded faults to a copy of the repository. They arrive with the first protocol; the rules page states the rules they will obey.
3. Temporal properties: the runner checks invariants. A protocol that needs `--temporal` extends the runner in its own change.
4. Making the new job part of the required `validate` check.
5. Running the model check on Windows or macOS.

## Decisions

### Decision 1. Files

| Path | Holds |
| --- | --- |
| `verification/README.md` | what the folder is for, how to run the checks locally (Java 17 or newer, the download, `QUINT_HOME`), the layout of a protocol folder, a pointer to the rules page |
| `verification/sample/model.qnt`, `controls.qnt`, `checks.json` | the sample of Decision 2 |
| `scripts/verify-models.ts`, helpers under `scripts/verification/` | the runner of Decisions 3 to 5; it runs only under `if (import.meta.main)` |
| `tests/scripts/verify-models*.test.ts` | the cases of Decision 6 |
| `tests/verification/sample/claim.ts`, `claim-properties.test.ts` | the property sample of Decision 7 |
| `docs/verification.md` | the rules page of Decision 8 |

Internal decomposition is free; every file stays under 700 lines.

### Decision 2. The sample

A claim that at most one of two workers may hold. `model.qnt` (this text passed every check of the table below on the day of writing):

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

module model {
  import claim(guarded = true).*
}
```

`controls.qnt` reuses the model without copying it:

```quint
module unguardedClaim {
  import claim(guarded = false).* from "./model"
}
```

`checks.json` lists three checks, all with `maxSteps` 6:

| `id` | `kind` | `file` | `main` | `name` | `guards` | Expected word |
| --- | --- | --- | --- | --- | --- | --- |
| `one-holder` | `invariant` | `model.qnt` | `model` | `atMostOneHolder` | | `PASS` |
| `one-holder-control` | `control` | `controls.qnt` | `unguardedClaim` | `atMostOneHolder` | `one-holder` | `FAIL` |
| `one-holder-witness` | `witness` | `model.qnt` | `model` | `neverHeld` | `one-holder` | `FAIL` |

The witness shows that the history the invariant is about is reachable: a claim is actually taken. If the pinned version rejects the model text, the text is corrected with the smallest change and the difference recorded; the three checks and their expected words are fixed.

### Decision 3. The list of checks

Each protocol folder `verification/<protocol>/` holds one `checks.json`: an object with the single key `checks`, an array of objects with exactly the keys `id` (unique in the file), `kind` (`invariant`, `control` or `witness`), `file` (relative to the folder, forward slashes, no `..`), `main`, `name`, `maxSteps` (a positive integer) and, for a control or a witness and only for them, `guards` (the `id` of an invariant of the same file). The runner refuses a list, before it runs anything, when a key is unknown or missing, an `id` repeats, `guards` names no invariant, an invariant has no control or no witness that guards it, or a control or witness has another `maxSteps` than its invariant. A folder without `checks.json` is refused too: a model that is not listed would be a model that is never checked.

### Decision 4. The runner and the result words

`bun run verify:models [--root <dir>] [--only <protocol>] [--json] [--self-test]`, the package script for `bun run scripts/verify-models.ts`. `--root` names the directory whose `verification/` folder is read and defaults to the current directory; the checker is always the one installed beside the script, whatever the root.

1. It lists the protocol folders in code unit order and runs every check with the Quint of `node_modules`, started with the runtime that runs the script and without a shell: `quint verify <file> --main <main> --invariant <name> --max-steps <maxSteps> --apalache-version <pinned> --out-itf <temporary file>`. The Apalache version is one exported constant, 0.62.4 today. Each run has a timeout of 180 seconds.
2. Classification, from the three observations of Context item 4, with line ends of either kind:
   - `PASS`: exit code 0 and the no-violation line.
   - `FAIL`: a nonzero exit code, the violation line, a line that ends with exactly the `name` of the check, and a counterexample file that parses and has at least two states.
   - `INCONCLUSIVE`: everything else, a timeout and a checker that could not be started included.
3. Expected word: `PASS` for an invariant, `FAIL` for a control and for a witness. The runner exits with 0 only when every check has its expected word; with 1 when any differs, naming the check, the word and the expected word; with 2 for a refused list or wrong arguments. A check is never retried.
4. The report, as text or with `--json`, holds for every check its protocol, `id`, `kind`, `name`, `maxSteps`, the word, the expected word and the duration, and once the versions of Quint and Apalache. Temporary files are removed.

### Decision 5. The self-test: proof that the job can fail

`--self-test` copies `verification/sample/` into a temporary directory, rewrites the copy of `checks.json` so that its invariant check points at `controls.qnt` and `unguardedClaim` (a model known to be bad, declared as good), runs the checks of the copy, and exits with 0 only when the invariant check came out as `FAIL` and the run as a whole would have exited with 1. Any other outcome, `INCONCLUSIVE` included, exits with 1. No tracked file is edited.

### Decision 6. Tests of the runner

In the ordinary suite, on every platform, with a stand-in for the checker passed to the runner's exported function, so that no test needs Quint or Java or the network:

| Case | Asserts |
| --- | --- |
| each row of Context item 4, as recorded output | the word of Decision 4 item 2 |
| a violation line that names another definition; a violation without a counterexample file; a counterexample file that does not parse; exit code 0 without the no-violation line; a timeout; output with carriage returns | `INCONCLUSIVE` for the first five, the unchanged word for the last |
| a control that passes; a witness that passes; an invariant that fails; an invariant that is inconclusive | exit code 1 and the check named |
| every refusal of Decision 3, each as a list in a temporary directory | exit code 2, and the stand-in was never called |
| the self-test with a stand-in that reports the bad model as `FAIL`, as `PASS` and as `INCONCLUSIVE` | exit code 0, 1 and 1 |
| the real `verification/sample/checks.json` | it passes the validation of Decision 3 and holds the three checks of Decision 2 |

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

The page names nobody who performs the work. `docs/README.md` gains one line that links it, directly after the line for the module conventions.

### Decision 9. Shared files, CI, platforms, cost

1. `package.json`: `devDependencies` gains `"@informalsystems/quint": "0.35.0"` and `"fast-check": "4.11.0"`, exact versions without a range, and `scripts` gains `"verify:models": "bun run scripts/verify-models.ts"`. `bun.lock` is updated only by `bun install`. No entry in `trustedDependencies`. When the base branch changed either file meanwhile: rebase, keep the lines of the other change, add these three lines again, run `bun install` and commit the lock file it writes; the lock file is never merged by hand.
2. `.github/workflows/ci.yml`: one new job `verification`, appended after the last job, on `ubuntu-26.04` with a timeout of 10 minutes, on the same events as the other jobs and without a condition. Steps: check out, set up Bun as the other jobs do, set up Java 21 with an action pinned as Context item 6 describes, `bun install --frozen-lockfile`, restore and save a cache of the `QUINT_HOME` directory keyed by the runner's operating system and the Apalache version, `bun run verify:models --json` with its report uploaded as an artifact of the run, then `bun run verify:models --self-test`. No other job changes, and `validate` does not list it in `needs`. When the base branch changed the file meanwhile: rebase, keep the other change's text, append the job block again unchanged.
3. `CLAUDE.md`: one new section "Verification", after "Module conventions": where the rules are, the command, that a protocol adds its own folder with a `checks.json`, and that the job `verification` runs every list. Reconciled like item 2: the section is re-appended whole.
4. No entry in `docs/catalog/`: no command, tool, hook, skill or setting of the product is added.
5. Platforms: the model check runs on Linux only. The runner's tests and the property sample run in every shard; the runner builds paths with forward slashes, starts the checker with an argument list and reads its output with either line end.
6. Timing: the three new test files together run within 5 seconds on Linux; the figure is recorded. If the Windows shards report one of them above 5000 milliseconds, that run is folded into `.github/windows-test-timings.json` with `.github/scripts/windows-timings.sh <run-id>`, after a rebase when the base branch changed that file. The Linux timing file is not edited by hand.
7. No version bump, no release heading, and no line under `## [Unreleased]` of `CHANGELOG.md`.

## Risks / Trade-offs

1. The job depends on a download on a cache miss. A failed download is `INCONCLUSIVE` and fails the job; it is run again by hand, never retried by the workflow.
2. The classification reads text the checker prints. A new version that words it differently turns every check `INCONCLUSIVE`, which fails the job on the pull request that updates the version: the intended place to notice.
3. Quint is run under Bun, measured with 1.4.5 while CI pins 1.4.4. If it does not start there, that is a stop condition of `tasks.md`, not a reason to add another runtime silently.
4. The job is not required for merging. Until the first protocol makes it part of `validate`, a red `verification` job is visible and does not block.
5. A bound of six steps on a toy proves the toolchain, not a method. The rules page, not the sample, is what later models are held to.
