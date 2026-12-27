# Proposal

## Why

Open Second Brain asks a decision model for bounded verdicts, and it keeps claims, entities and their vocabulary. The two rows depend on each other in one direction only: claims consumes the decision model, and the decision model's use reports read claims through operations their command supplies. Declaring them in one pull request settles that direction once, without an intermediate state in which either side reaches the other's files. Both rows already lie at their final paths.

## What Changes

- Decision model: make the host inputs explicit. The environment, the thresholds path and the tuning-mark source become required inputs with no default anywhere, computed only by composition, and a missing input throws at the entry point before any request or write.
- Decision model: take no file of the secrets module at run time. The reference grammar comes from its kernel owner, and the named resolve arrives as a required operation beside the environment, so no load point gains a custody file.
- Decision model: add the asker factory `openDecisionAsker(context)`, the handle the dream module adopts as its model seam in its own change. Pin the wire with goldens captured on the unchanged base, so every request and answer stays byte-identical.
- Declare `core/decision-model` first, as a domain module of tier 1 with one door, then `core/claims`, as a domain module of tier 1 whose files reach the decision model only through that door. Each declaration has an exact `allow` and one exception per other imported file in the form of rule M1. No file moves and no shim is created.
- Claims: take every host value and every instant from the caller, with absolute vault roots, and record the per-vault memos and the map keyed by entity objects as exceptions to rule S1 on the contract page.
- Route the `decision-model` command group, the ten claims commands and the eight tool files that own claims routes through the doors at the point of use, keeping registration order, schemas, visibility and lazy loading. Move the declared modules whose exceptions name files of either row to the doors.
- Add both contract pages, six promises each, with door, promise, two-vault, load and route tests, the census population checks, and a recorded disabled-behaviour run for every guard and promise.

## Capabilities

### New Capabilities

- `decision-model-module` covers the boundary, host inputs, asker, entry points, wire stability and promises of the decision model module.
- `claims-module` covers the file set, door, declared dependencies, consumers and promises of the module that owns claims, entities and their vocabulary.

### Modified Capabilities

- `secret-custody-module`: the door of the secrets module, declared by `secret-custody-door`, also exports `resolveNamedSecret` for the handler of the `decision-model` command group. The delta applies once that change is archived.

## Impact

Both modules reach the level declared. The measured `unmet` lines are stated in the pull request: exceptions for files of undeclared owners, recorded entries of shipped importers, and the S1 lines of each contract page.

Preconditions, as merged changes: `relocation-rules`, `decouple-storage-and-diagnostics`, `store-door`, `cut-remaining-cycles`, `kernel-door-sweep`, `preparatory-cuts`, `combined-relocation`, then `policy-door` and `secret-custody-door`.

The two use reports of labels and pair verdicts and the recall-inject report stay in `core/decision-model`, and the correction files of truth claims stay with `core/rules`. Requests to model services, their answers, accounting records, commands, outputs, tools, stored bytes and supported upgrades do not change. Two known defects found while stating the claims promises, the dependence of the truth state on input order for events that tie on the order key and a normalisation that is not idempotent for some combining sequences, are pinned by tests and listed on the contract page; repairing them is a product change outside this one.
