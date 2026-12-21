# Evidence

## Traced loads

Files each route resolves in a fresh process under the resolve tracer of `tests/helpers/route-load-trace.ts`, against the store of the captured outputs. "After the kernel cuts" is an intermediate tree with the policy handle members and the kernel cuts and no rule writer change, measured while the claims door still forwarded the lowered names through the truth files. "With the forwarding file" is the tree whose claims door forwarded the lifecycle state, the serve-with-correction verdict, the trust ordering and the owner check through `owner-scoped-facts.ts`. "Now" is the result with that file deleted, which the route tests pin: the deletion removes exactly that one file from each closure that held it and adds none. "Base" is the figure each route traced on the main branch before the rule lifecycle door, the `BASE_PINS` and `BRAIN_NOTE_BASE` of `tests/cli/rules-door.test.ts` and `tests/mcp/rules-door.test.ts`: the route tests hold every route within its base figure plus 600 as a coarse ceiling, and the pin is the binding guard. The owned routes grow against their base because each loads, at its demand point, the rules operations it performs; the two `brain note` routes, which the rules module does not own, are below their base.

| Route | Head of the rule lifecycle door | After the kernel cuts | With the forwarding file | Now | Base |
| --- | --- | --- | --- | --- | --- |
| `brain feedback` | 650 | 647 | 644 | 643 | 435 |
| `brain apply-evidence` | 624 | 621 | 556 | 556 | 406 |
| `brain retention` | 624 | 621 | 556 | 556 | 417 |
| `brain reject` | 641 | 638 | 635 | 634 | 453 |
| `brain merge` | 639 | 635 | 632 | 631 | 438 |
| `brain audit` | 624 | 621 | 556 | 556 | 362 |
| `brain lifecycle` | 647 | 644 | 641 | 640 | 458 |
| `brain expire` | 638 | 635 | 632 | 631 | 436 |
| `brain rules` | 624 | 621 | 556 | 556 | 369 |
| `brain standing-rules` | 650 | 647 | 583 | 583 | 409 |
| `brain extract-signals` | 640 | 637 | 634 | 633 | 444 |
| `brain signal` | 624 | 621 | 556 | 556 | 417 |
| `brain lessons` | 659 | 656 | 653 | 652 | 473 |
| `brain note` | 587 | 584 | 508 | 507 | 516 |
| `brain_feedback` | 1727 | 1724 | 1700 | 1699 | 1689 |
| `brain_apply_evidence` | 1727 | 1724 | 1700 | 1699 | 1689 |
| `brain_expire` | 1727 | 1724 | 1722 | 1721 | 1689 |
| `brain_retention` | 1727 | 1724 | 1700 | 1699 | 1689 |
| `brain_audit` | 1727 | 1724 | 1700 | 1699 | 1689 |
| `brain_extract_signals` | 1727 | 1724 | 1722 | 1721 | 1689 |
| `brain_lifecycle` | 1727 | 1724 | 1700 | 1699 | 1689 |
| `brain_rules` | 1727 | 1724 | 1700 | 1699 | 1689 |
| `brain_note` | 1699 | 1696 | 1672 | 1671 | 1689 |

## Policy handle loaders

The five literal imports the policy handle adds print these `route` lines in `bun run boundaries:measure -- --compare` against the saved base, with the files each static closure holds: `src/core/brain/policy/blocks/health.ts` 73, `src/core/brain/policy/blocks/link-graph.ts` 73, `src/core/brain/policy/errors.ts` 70, `src/core/brain/policy/safety/context-guard.ts` 41, `src/core/brain/policy/vault-scope/defaults.ts` 163. The `route` line `src/core/claims/index.ts` 339 is the claims door that `openRulePolicy()` and the two memory hook entries load at their demand points (340 while it held the forwarding file), and `src/mcp/rule-claims-operations.ts` 1 is the tool side's composition of the claims members. The comparison prints `load points 307 added 6 removed 0 findings 0`.

## Rules door closure

The static value closure of `src/core/rules/index.ts` holds 485 files, 61 of them claims files, on the head of the rule lifecycle door, and 414 files, none of them claims files, on the result.

## Accepted loads

None of the 9325 claims entries of `openspec/changes/rule-lifecycle-door/accepted-loads.json` is loaded statically any more, at any point.

## Hook entries

Static figures from the load listing of `bun run boundaries:measure -- --save`; the last column counts the files of the claims door closure that the entry's static closure does not hold.

| Hook entry | Static files on the head | Static files now | Claims files static, head to now | Claims door files the entry's dynamic import adds |
| --- | --- | --- | --- | --- |
| `hooks/active-inject.ts` | 1010 | 966 | 61 to 25 | 37 |
| `hooks/subagent-inject.ts` | 752 | 699 | 61 to 22 | 46 |

The claims files still static at the two entries are inner claims files that other modules the entry loads import directly; none of them is an entry of the rule lifecycle accept file. With the forwarding file `hooks/active-inject.ts` held 967 static files, 26 of them claims files, because `core/delivery` imported the owner check from it, and the dynamic import of `hooks/subagent-inject.ts` added 47. Importing the claims door after the hook library in a warm process takes about 4 ms (five runs, 3.8 to 4.1 ms).

## Hook load pins

`tests/hooks/hook-load-pins.test.ts` runs each hook entry in a fresh process under the resolve tracer against a copy of the rules output fixture, with the minimal payload of its event: the session id and the working directory, the prompt for `UserPromptSubmit`, and the tool name `Write` with a target note for `PreToolUse` and `PostToolUse`. The payload figure is the number of resolved source files with that payload on this tree; the pin is the figure the test holds. `active-inject` resolved 1016 files while the claims door held the forwarding file. The `PostToolUse` row of `subagent-inject` stops at its sub-agent gate; the sub-agent delivery row adds `agent_id` to a `SubagentStart` payload and, like `active-inject`, resolves the claims door.

| Hook entry | Event | Payload figure | Pin |
| --- | --- | --- | --- |
| `session-capture` | `UserPromptSubmit` | 670 | 670 |
| `recall-inject` | `UserPromptSubmit` | 563 | 563 |
| `nav-inject` | `UserPromptSubmit` | 543 | 543 |
| `neighbour-updates` | `UserPromptSubmit` | 575 | 575 |
| `counterparty-brief` | `UserPromptSubmit` | 257 | 257 |
| `pulse-reply` | `UserPromptSubmit` | 551 | 551 |
| `reground-deliver` | `UserPromptSubmit` | 165 | 165 |
| `post-write-reminder` | `PostToolUse` | 84 | 84 |
| `subagent-inject` | `PostToolUse` | 688 | 688 |
| `subagent-inject` (sub-agent delivery) | `SubagentStart` | 734 | 734 |
| `pretool-orient` | `PreToolUse` | 219 | 219 |
| `pretool-host-backup` | `PreToolUse` | 74 | 74 |
| `pulse-gate` | `PreToolUse` | 76 | 76 |
| `active-inject` | `SessionStart` | 1015 | 1015 |
| `gap-agenda` | `SessionStart` | 243 | 243 |
| `backlog-nudge` | `SessionStart` | 176 | 176 |
| `log-catchup` | `SessionStart` | 230 | 230 |
| `view-render` | `SessionStart` | 504 | 504 |
| `stop-log-guardrail` | `Stop` | 527 | 527 |
| `answer-quote-check` | `Stop` | 272 | 272 |
| `hygiene-digest` | `Stop` | 165 | 165 |
| `stop-advisory-deliver` | `Stop` | 97 | 97 |
| `pulse-session-end` | `SessionEnd` | 542 | 542 |
| `gap-promote` | `SessionEnd` | 558 | 558 |
