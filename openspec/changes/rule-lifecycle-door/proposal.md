# Proposal

## Why

Open Second Brain turns signals into rules and keeps their evidence through retirement, merge, supersession and expiry across devices. That lifecycle is a stateful protocol over user data that must never lose a rule's words or override the owner's decision, so the catalogue gives it tier 2. The files already lie under one root. What is missing is the door, explicit host inputs, a declaration, and a model that checks the protocol with its documented limits.

## What Changes

- Declare `core/rules` at `src/core/rules/` as a domain module of tier 2 with one door that exports by name what eligible importers and the replay take from it, an `allow` of the declared modules it imports and one exception per other imported file in the form of rule M1. No file moves and no shim is created.
- Take the module's own imports to sibling paths and to the doors of the kernel, policy, claims and decision model modules, with explicit instants, deciding the owner of the window rule and the chain walk per binding. Take the environment overrides, the decision provider and the policy operations from the caller, keeping the fallback when no provider exists.
- Capture the rules page, About me and every route's output on the merged base before any seam changes, and compare them on the result.
- Add the model of the lifecycle under `verification/rule-lifecycle/` with seven invariants, one row file each, their controls, witnesses, seeded faults, replayed traces through the door, a fault gate and a conformance test; four accepted limits of the present behaviour with their witnesses; and a witness of the create that starts a new life over a rule the pass retired.
- Route the command and tool handler files of the module through the door at the point of use, each route's load stated and pinned. Resolve every exception of a declared module that names a file of the rule lifecycle.
- Keep the preference and signal folds in storage and correct their rows in the store remainder inventory.
- Add the contract page with seven promises and the known limits, and door, promise, route and two-vault tests, each with a recorded disabled-behaviour run.

## Capabilities

### New Capabilities

- `rule-lifecycle-module` covers the file set, door, declared dependencies, host inputs, entry points, promises and protocol verification of the module that owns signals, rules, their evidence, retirement, merge, supersession, expiry, subjects and strikes.

### Modified Capabilities

- `policy-module`: the policy door, declared by `policy-door`, also exports the lessons defaults and the lessons promotion scopes key from a leaf with no imports. The delta applies once that change is archived.

## Impact

The module reaches the level declared. The measured `unmet` lines are stated in the pull request: the exceptions for files of undeclared owners and the carried lazy load of the preference file in the baseline.

Preconditions, as merged changes: `relocation-rules`, `decouple-storage-and-diagnostics`, `store-door`, `cut-remaining-cycles`, `kernel-door-sweep`, `preparatory-cuts`, `combined-relocation`, then `policy-door` and `decision-model-and-claims-doors`.

This module stays in a pull request of its own: it carries user data and a formal model with documented limits, and the model, its traces and its fault patches must be judged without another module's changes. The warm time of the protocol's checks and trace rederivation stays within half of the timeout of the leg that runs it; an overrun fails acceptance, and no bound is lowered to fit. The registration of `brain history` is not moved here: `upkeep-and-diagnostics-doors` alone moves it.

Commands, tools, the rules page, About me, the strike gate, stored bytes and supported upgrades do not change; each owned route may load more files within its pinned ceiling.
