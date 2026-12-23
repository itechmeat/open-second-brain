# Design

All figures were measured by carrying out the move on a scratch copy of the tree of `store-engine-release` with the owners of `forwarder-removal`.

## Decision 1. Which files move

A file moves only if its place is final. That holds when its row is declared neither on the base nor by an open change and its place lies under the root of that row, or when it serves one entry unit alone.

For the other 89 it does not hold. 86 belong to a row whose module is declared or keeps a door they cannot enter without a load point gaining a file. A place beside the module would be a second home for the time being, and rule R3 lets a file move once. The remaining three wait for the door of their own row. They are described in `feeder-file-move`, which is not started.

**What is not a reason.** Rule L4 already refuses a new file in a flat root, and none was added since the rule exists. So the files that stay do not attract others, and nothing is lost by leaving them.

## Decision 2. The proof

| Check | Result on the scratch copy |
| --- | --- |
| `direct` | No refusal, with six files listed under `manual` |
| Type check | Clean |
| `boundaries:measure --compare --exact` | 637 points, nothing added, nothing removed, exit 0 |
| `verify` | Nine findings, all of them stale paths in five of the six `manual` files, which were not edited on the copy |

After the hand edits `verify` must have no finding. That state was not seen on the scratch copy.

## Decision 3. The edits by hand

| File | Edit |
| --- | --- |
| `explorer.ts`, moved | The lookup of its page template by its own place |
| `src/core/search/visibility-surface-registry.ts` | A path that the tool does not rewrite |
| `tests/core/architecture/log-reader-census.test.ts`, `tests/core/architecture/source-archive-stamp-census.test.ts` | Paths in lists |
| `tests/core/brain/continuity-generation-report.test.ts`, `tests/core/brain/session-identity-check.test.ts` | Paths built from parts |

`identity-reminder.ts` finds a template by its own place as well. Its new place has the same depth, so it is listed as `located` and needs no edit. In a census the population is the mapped one, and no expected number changes.

## Risks

- **Open branches.** 380 files are edited. The plan is derived on the day of the merge, and an open branch runs the same plan on itself.
- **A changed base.** The derivation stops at a flat-root file without a rule. Then the file gets an owner first.
