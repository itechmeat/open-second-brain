# Evidence

## Traced loads

Files each route resolves in a fresh process under the resolve tracer of `tests/helpers/route-load-trace.ts`, against the store of the captured outputs. "After the kernel cuts" is an intermediate tree with the policy handle members and the kernel cuts and no rule writer change, measured before the truth files were folded into one forwarding file, which removes further files only where claims loads; "Now" is the result, which the route tests pin. The main figures are the base figures the route tests keep as ceilings.

| Route | Head of the rule lifecycle door | After the kernel cuts | Now | Main before the rule lifecycle door |
| --- | --- | --- | --- | --- |
| `brain feedback` | 650 | 647 | 644 |  |
| `brain apply-evidence` | 624 | 621 | 556 |  |
| `brain retention` | 624 | 621 | 556 |  |
| `brain reject` | 641 | 638 | 635 |  |
| `brain merge` | 639 | 635 | 632 |  |
| `brain audit` | 624 | 621 | 556 |  |
| `brain lifecycle` | 647 | 644 | 641 |  |
| `brain expire` | 638 | 635 | 632 |  |
| `brain rules` | 624 | 621 | 556 |  |
| `brain standing-rules` | 650 | 647 | 583 |  |
| `brain extract-signals` | 640 | 637 | 634 |  |
| `brain signal` | 624 | 621 | 556 |  |
| `brain lessons` | 659 | 656 | 653 |  |
| `brain note` | 587 | 584 | 508 | 516 |
| `brain_feedback` | 1727 | 1724 | 1700 |  |
| `brain_apply_evidence` | 1727 | 1724 | 1700 |  |
| `brain_expire` | 1727 | 1724 | 1722 |  |
| `brain_retention` | 1727 | 1724 | 1700 |  |
| `brain_audit` | 1727 | 1724 | 1700 |  |
| `brain_extract_signals` | 1727 | 1724 | 1722 |  |
| `brain_lifecycle` | 1727 | 1724 | 1700 |  |
| `brain_rules` | 1727 | 1724 | 1700 |  |
| `brain_note` | 1699 | 1696 | 1672 | 1689 |

## Policy handle loaders

The five literal imports the policy handle adds print these `route` lines in `bun run boundaries:measure -- --compare` against the saved base, with the files each static closure holds: `src/core/brain/policy/blocks/health.ts` 73, `src/core/brain/policy/blocks/link-graph.ts` 73, `src/core/brain/policy/errors.ts` 70, `src/core/brain/policy/safety/context-guard.ts` 41, `src/core/brain/policy/vault-scope/defaults.ts` 163. The `route` line `src/core/claims/index.ts` 340 is the claims door that `openRulePolicy()` and the two memory hook entries load at their demand points, and `src/mcp/rule-claims-operations.ts` 1 is the tool side's composition of the claims members. The comparison prints `load points 307 added 6 removed 0 findings 0`.

## Rules door closure

The static value closure of `src/core/rules/index.ts` holds 485 files, 61 of them claims files, on the head of the rule lifecycle door, and 414 files, none of them claims files, on the result.

## Accepted loads

None of the 9325 claims entries of `openspec/changes/rule-lifecycle-door/accepted-loads.json` is loaded statically any more, at any point.

## Hook entries

| Hook entry | Static files on the head | Static files now | Claims files static, head to now | Claims door files the entry's dynamic import adds |
| --- | --- | --- | --- | --- |
| `hooks/active-inject.ts` | 1010 | 967 | 61 to 26 | 37 |
| `hooks/subagent-inject.ts` | 752 | 699 | 61 to 22 | 47 |

The claims files still static at the two entries are inner claims files that other modules the entry loads import directly; none of them is an entry of the rule lifecycle accept file. Importing the claims door after the hook library in a warm process takes about 4 ms (five runs, 3.8 to 4.1 ms).
