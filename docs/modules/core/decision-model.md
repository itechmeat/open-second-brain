# Module `core/decision-model`

The domain module of Open Second Brain that asks a decision model for bounded verdicts: it resolves the operator configuration, keeps the request and reply wire, validates answers, gates egress, enforces the daily cost gate and renders the decision reports. It is used through its door, `src/core/decision-model/index.ts`; the promises below are tested through that door in `tests/contract/decision-model-promises.test.ts`, with further cases in `tests/contract/decision-model-two-vaults.test.ts`, `tests/contract/decision-model-wire.test.ts` and `tests/core/decision-model/asker.test.ts`.

## State

The module owns, per vault, the `decision_model_call`, `decision_model_eval_grade` and `decision_model_extract_commit` records in the vault continuity log, written through the audit owner. It owns the local thresholds store beside the machine configuration and the tuning marks under the machine state directory. Four process memos are keyed by vault or by path: the spend cache, the in-flight cost, the thresholds store cache and the tuning-mark cache. The module reads no environment for itself; the caller supplies the environment, the thresholds path, the tuning-mark source and the named-secret resolve.

## Promises

1. Off sends nothing: without an active configuration or with a use off, no state is built, no request leaves and nothing is recorded. Without an active configuration or a use off, a caller keeps its deterministic result.
2. Only what the guard allows leaves the machine: a private record goes only to a use and chain that permit it, the state is redacted and fenced before it is sent, and the key comes from the caller environment and appears in no configuration object, record or output.
3. One record per request with identifiers and numbers only, and a daily cost gate: the spend recorded in the vault plus the estimate in flight in this process stops sending at the gate, and while a file of the ledger cannot be read or is gone the spend counts as over it; across processes the gate is soft, another process's requests in flight are not counted and the recorded spend may lag by up to 60 seconds.
4. The chain asks its entries in order within one budget, fails over only on network errors and timeouts, validates every reply against its adapter, degrades with the reason when a reply is invalid, and the asker reports the outcome the chain reached.
5. A use runs at enforce only for an answering model tuned by the source table, the local thresholds store or a valid tuning mark, otherwise as shadow.
6. Vaults do not affect each other: records, the cost gate, the cost in flight, the vault opt-out, the thresholds store, the tuning marks and the custody of a secret reference apply per vault or per path.

## Exceptions

- S1 the spend cache (`SPEND_CACHE` in `record.ts`, keyed by vault): until composition opens one decision model handle per process and the memo becomes that handle's state
- S1 the in-flight cost (`IN_FLIGHT_USD` in `run.ts`, keyed by vault): until composition opens one decision model handle per process and the memo becomes that handle's state
- S1 the thresholds store cache (`STORE_CACHE` in `thresholds.ts`, keyed by path): until composition opens one decision model handle per process and the memo becomes that handle's state
- S1 the tuning mark cache (`MARK_CACHE` in `eval/mark.ts`, keyed by path): until composition opens one decision model handle per process and the memo becomes that handle's state
