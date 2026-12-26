# Verification

## Status and reach

This page holds the rules of protocol verification in the repository of Open Second Brain, the protocol and fault verification that rule T3 of the [module conventions](module-conventions.md) asks of every module of tier 2. Such a module holds a stateful, concurrent or irreversible protocol, and its protocol is checked against a design model over every order of events inside a stated bound, with checks that tie the model to the code. Example tests cover the sequences somebody thought of; a model checker covers every sequence inside its bound. Without these rules a green result means little, because a model can be made to pass by assuming its conclusion or by narrowing what it explores.

The tools are pinned development dependencies: the Quint model checker, which runs Apalache for bounded checks, and the fast-check property library. Nothing under `verification/` is part of the published package.

## Rules

1. **Scope and vocabulary.** Every module of tier 2 owes a model; no other module does. A *state* is the value of every variable of the model; an *action* is one named step that changes it; an *invariant* is a statement that holds in every reachable state; the *bound* is the number of actors, the data and the number of steps the checker explores; an *assumption* is a restriction of the environment the model states; a *counterexample* is a trace that breaks a property; a *negative control* is a module that reuses the model with one rule weakened and must break the invariant; a *witness* is a property that is false exactly when the situation the invariant restricts is reached; a *seeded fault* is a deliberate defect that a check must catch; *conformance* is the agreement of the code with the model, step by step.

2. **Sources.** An invariant is one sentence that can be read aloud. It is written from the specification and the public type declarations of the protocol, collected in the protocol's `source-packet.md`, never from the implementation or its tests. A sentence without a source is an open question, not an invariant.

3. **What a model must cover.**
   1. The boundary of the protocol, in one paragraph: what is inside the model and what is environment.
   2. The environment as it is: late, duplicate and out-of-order delivery, a crash between any two writes that are not atomic by design, a holder wrongly judged dead. Never an assumption that already forbids the bad step.
   3. The durable facts a reader or a recovery consults, kept as state.
   4. Distinct occurrences kept distinct: two requests with equal content are two requests.
   5. `step` as one top-level choice of named actions.
   6. Whatever a replay compares, kept as a state variable.
   7. The bound, stated exactly as actors, data and steps.

4. **When a property is acceptable.** A property is accepted only with all of these:
   1. a source (rule 2);
   2. a paired example: two inputs that differ in one fact, with both expected results written by hand;
   3. a negative control in a separate module that reuses the model and fails on that invariant, at the invariant's own bound;
   4. a witness at the same bound, which shows that the restricted situation is reached.

   A property tied to code also has a seeded fault, kept as a patch, that makes the property's own check report the named wrong result, and asserted counters for the situations its generator must reach: each counter reaches at least ten histories per situation with a fixed seed. A fault runs in a disposable copy of the tracked tree, or, for code no declaration holds, in the patched file staged alone, with each relative import rewritten to the exact checkout file it resolves to, a door included when the import names one, and never re-routed. Once the module that holds the code is declared, its faults run in a disposable copy, because the adapter reaches the patched file only through the door. The unpatched staged copy agrees with the checkout on every property and trace, and a missing patch is refused. A temporal property is reported as "no violation up to the bound under the stated fairness assumptions". A model whose transition rule already excludes the step its invariant forbids cannot give a failing control or a reachable witness, so its invariant is not accepted.

5. **How a trace is replayed.** A trace comes from the model's own `init` and `step` and records the action and the choices of every step. An adapter maps each action to calls of the real code and compares the observation after every step. The adapter only projects and translates: it never supplies a default, reorders, normalises, repairs or leaves out a mapped field. A committed trace is re-derived from the current model in CI, on a backend that downloads nothing. A guided run that exports a trace narrows only the selection of choices and the indexing of the schedule, in forms the protocol's `decisions.md` records, and the exporter fails a run that is shorter than its schedule, since the checker may end a guided run early and still exit 0. Compared values are deterministic state, never generated text. Once the module that holds the protocol is declared, the adapter reaches the code only through its door, and the names the adapter, its fault loader and its property tests need are names of the door (step 8 of the [graduation template](module-graduation.md)).

6. **Result words.** Every check ends in exactly one word, always reported with the bound, the assumptions and the tool versions:
   1. `PASS`: the checker exited normally with code 0 and printed its success marker;
   2. `FAIL`: the checker exited normally with another code, printed its violation marker and the violated definition by its exact name, and wrote a trace with at least one state;
   3. `INCONCLUSIVE`: anything else, a timeout, an error, a failed start, conflicting markers or a skipped step included.

   An invariant is expected to `PASS`, its control and its witness to `FAIL`. Any other word, `INCONCLUSIVE` included, fails the gate. A check that reaches its time limit is stopped with every process it started, the checker's server included, is named as stopped at that limit, and leaves the later checks to run. A check is never run again to obtain a better word.

7. **Weakening is a contract change.** Each of these is stated as such in the pull request, with what prompted it: deleting or rewording an accepted invariant, narrowing a generator, adding a precondition that discards a counterexample, lowering a bound, raising a timeout, skipping a check, editing a kept trace, removing a mapped field, restricting an environment action, lowering a counter threshold, or narrowing the paths that trigger the job.

8. **A counterexample is read before it is fixed.** It shows a defect of the product, a wrong invariant or a wrong model, and the pull request says which.

9. **A change of a modelled protocol starts in the model.** The model and its checks change first, in the same pull request as the code.

10. **Data and tests.** Models and tests use synthetic records only. An example test is deleted only when a gated property implies each of its assertions, a counter shows the generator reaches its situation, and a seeded fault in the branch it guards is caught.

11. **Statuses.** An invariant is a *candidate*, then *accepted*, *modelled*, *conformant* and *gated*; or it is *rejected*, *modelled-only* or *deferred*, each with its reason.

12. **Layout.** Each protocol has a folder `verification/<protocol>/` with:
    1. `source-packet.md`: the sources of rule 2;
    2. `invariants.md`: each invariant, its source and its status;
    3. `decisions.md`: the choices of the model and why;
    4. `model.qnt` and `controls.qnt`: the model and its negative controls; or, when one model file cannot be checked within the budget of rule 13, one file per invariant under `rows/`, each holding the invariant's model, control and witness, with the shared definitions in files beside them;
    5. `checks.json`: the checks the runner runs;
    6. `mapping.md`: how each action maps to calls of the code;
    7. `faults/`: the seeded faults, as patches;
    8. `traces/`: the committed traces.

    Its property and conformance tests live in `tests/verification/<protocol>/`. In the layout of one file per invariant, `checks.json` names the file of every check, and a test holds the row files identical apart from the names and the rule the control weakens; `verification/pulse/` is the example, with `tests/verification/pulse/machines.test.ts`. The command `bun run verify:models` runs every listed check; `verification/README.md` describes `checks.json` and the local setup.

13. **Budget.** The warm time of the model checks one leg runs, those of a protocol or of one part of a divided list, and of its trace rederivation, and the warm time of the self-test, each stay within half of the timeout in force of the leg that runs them. The legs are listed at run time from the folders under `verification/`, each of which must hold a `checks.json` or the listing fails, each protocol is checked in a leg of its own beside the self-test leg, or, when its checks name a `part`, each part in a leg of its own, and the time of the verification is the time of its slowest leg. The change that adds or alters checks records the sum of its protocol, and of each part, on the developer machine and on the run of its pull request, and an overrun fails its acceptance. The escalations are the three of the change `pulse-verification-pilot`, each a contract change under rule 7: a job timeout of at least twice the measured time, bounded concurrency of the runner, and reuse of the checker server. A bound is never lowered to fit the time. A check that takes too long for the limit of one check is divided by its initial states: each part keeps the bound and has a control and a witness of its own, and a test holds that every initial state is in exactly one part.

14. **Landing.** The evidence of a tier 2 module, its model, checks and replay, is complete no later than the pull request that declares the module. It may land earlier against the code where it lies, and the declaring pull request moves the adapter to the door.

## The sample

`verification/sample/` is the proof of the toolchain, not a protocol of the product: a claim that at most one of two workers may hold, its control without the guard, and a witness that a worker can take the claim. `tests/verification/sample/` holds the matching property test, with its seeded fault and its counter.
