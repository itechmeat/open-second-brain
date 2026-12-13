# Review

## Findings

| Finding | Disposition | Changed artifacts |
| --- | --- | --- |
| 1. Blocker | Applied. Complete the error and result exports, share constructor identity and keep safe filesystem primitives inside the engine. | `design.md` Decisions 2, 4 and 5, `specs/store-door/spec.md`, `tasks.md` |
| 2. Blocker | Applied. Reject the R1 exception and the four moves, keep named clock and torn-line adapters and remove shim bookkeeping. | `proposal.md`, `design.md` Decisions 1, 2, 5 and 8, `specs/store-door/spec.md`, `tasks.md` |
| 3. Blocker | Applied. Add device-free read-only handles, explicit seen recording, shard enumeration and refusal on every unheld read. | `design.md` Decisions 2, 3, 6 and 7, `specs/store-door/spec.md`, `tasks.md` |
| 4. Blocker | Applied. Fix the kernel scope, typed service inputs, shared resources, external binding and error-local partial results after close. | `design.md` Decisions 1 to 3 and 5, `specs/store-door/spec.md`, `tasks.md` |
| 5. Major | Applied with the settlement correction in Decision 4. Only the state command moved. Keep both view-writer inputs, retirement and collection support, and all six fault tests through public seams. | `design.md` Context and Decisions 4 and 8, `specs/store-door/spec.md`, `tasks.md` |
| 6. Major | Applied. Bound clock exclusion separately from shard takeover, test competing writers and reproduce each trace from its manifest. | `design.md` Decision 6, `specs/store-door/spec.md`, `tasks.md` |
| 7. Major | Applied. Cover plugin hosts, shared MCP, verification time, Windows path refusal and portable fault injection. | `design.md` Decisions 3, 6 and 7, `specs/store-door/spec.md`, `tasks.md` |
| 8. Major | Applied. Check the inventory against exports and expiry predicates, compile negative fixtures and cover all four refusal groups. | `design.md` Decisions 4, 6 and 7, `specs/store-door/spec.md`, `tasks.md` |
| 9. Minor | Applied. Confirm `core/store-engine`, reject the R1 exception and limit implementation to the revised Decision 8 allowlist including `tests/mcp/lane-private-partition-reach-census.tsv`. | `design.md`, `specs/store-door/spec.md`, `tasks.md`, `review.md` |

## Verdict

Changes incorporated. Confirmation pending.
