# Evidence for secret-custody-door

All commands ran in this worktree or in a disposable copy under a temporary directory, which was removed at the end. Temporary paths below are written `$T`.

## Base, preconditions and derived lists

- Preconditions were checked by name under `openspec/changes/` and `openspec/changes/archive/`. Present in the archive of the base this branch stands on: `2026-12-17-cut-remaining-cycles`, `2026-12-18-decouple-storage-and-diagnostics`, `2026-12-18-kernel-door-sweep`, `2026-12-18-store-door`, `2026-12-19-preparatory-cuts`, `2026-12-20-combined-relocation`. Present as an active change, not archived: `relocation-rules`, with its task 5.5 (a measurement of the head shape) still open; its archive is the open item of task 6.7.
- Base measurement: `bun run boundaries:measure -- --save "$T/base" --base origin/main` exited 0.
- Base module listing: `bun run boundaries:measure -- --module core/brain/secrets` printed 14 `file` lines (including `secret-ref.ts`, `secret-resolver.ts` and `owner-copy.ts`), no `planned` line, `allow core/fs`, `allow core/integrity`, 15 `exception` lines including `core/brain/time.ts`, `shim src/core/brain/time.ts`, carried C2 for `envelope.ts` (2), `secret-ref.ts` (3), `secret-resolver.ts` (4), carried C3 and C2 for `exec.ts` (1, 1), carried L1 for `secret-resolver.ts` (1), three carried R4 entries to `src/core/brain/time.ts`, and `level undeclared`.
- Result listing: `bun run boundaries:measure -- --module core/brain/secrets` prints 16 `file` lines, no `planned`, `shim`, `host` or `later` line, `allow` exactly `core/fs`, `core/integrity`, `core/paths`, 14 `exception` lines matching `module.json`, carried C2 for `envelope.ts` (2), `secret-ref.ts` (3) and `secret-resolver.ts` (4), carried L1 for `secret-resolver.ts` (1), and `level declared`, `unmet 2 14`, `unmet 3 108`, `unmet 5 4`.
- Base D1 pairs into the undeclared unit: none. After declaration, the baseline records the existing importers: source pairs from the importers that keep their recorded edge by the design section Importers, and test pairs from existing test importers only. No pair from a new test file is present (`grep -rn secret-custody boundaries/baseline` prints nothing). The 192 recorded source and test pairs into the unit are exactly the `incoming` pairs of the base listing minus the seven pairs of the two handler files whose every pair moved to the door (the verb and the administration tool file; the dispatch file keeps its recorded edges into the two reference files and takes only the store read through the door); the host invocation takes its type from the door, so it records no pair.
- Accepted load file: `openspec/changes/secret-custody-door/accepted-loads.json` holds `{}`.
- `bun run boundaries:measure -- --compare "$T/base" --module core/brain/secrets --declared 1 --accept openspec/changes/secret-custody-door/accepted-loads.json` exits 0 with `findings 0`, `load points 282 added 2 removed 0`, route `src/core/brain/secrets/index.ts` with 207 files, and no `added` line for a file at an existing load point. The same comparison without `--module` also prints route `src/core/runtime/secret-invocation.ts` with 2 files (`src/core/runtime/connection-context.ts`, `src/core/runtime/secret-invocation.ts`); under `--module` only the routes of the module's files are printed.
- Base known failures (`bun test tests/core/architecture tests/contract tests/core/brain/vault-guard-census.test.ts`): 1996 pass, 1 skip, 30 fail across 100 files: 24 in `tests/core/architecture/dependency-direction.test.ts`, 3 in `tests/core/architecture/destructive-site-census.test.ts`, 3 in `tests/core/brain/vault-guard-census.test.ts`.

## Characterization and behaviour proof

Section 1 ran on the untouched HEAD copy and on the result; the assertions and totals are identical:

| Section | Base | Result |
| --- | --- | --- |
| 1.1 reference and config resolution | 56 pass | 56 pass |
| 1.2 redactor corpus and frozen differential | 493 pass | 493 pass |
| 1.3 custody, signing, doctor, device config | 148 pass, 6 skip | 148 pass, 6 skip |
| 1.4 CLI custody, unlock nudge, exports | 92 pass | 92 pass |
| 1.5 MCP governance, auth, no-vault, e2e | 55 pass | 55 pass |

- CLI route suite on the untouched HEAD copy: 10 pass. The two MCP child-process rows that import the door path do not run on the base because the door file does not exist before this change; the other MCP route rows pass on both trees.
- Surface checks on the result: `bun scripts/cli-surface.ts --check`, `bun scripts/mcp-surface.ts --check`, `bun scripts/plugin-surface.ts --check`, `bun scripts/store-golden.ts --check` all exit 0.
- OpenClaw bundle: `bunx bun@1.4.4 run build:openclaw` twice produced identical bytes; the tracked bundle is the pinned build (the earlier uncommitted bundle differed by 22 bytes from the pinned build and was replaced).

## Seeded faults and control (section 4.1)

Each fault was applied alone in a disposable copy of the working tree, then the file was restored and the suite rerun green.

| Fault | Mutation | Command and failing assertion |
| --- | --- | --- |
| 1 | `exec.ts` stream redaction drops `literals` | promise, CLI and MCP door suites exit 1; promise 3 and promise 6 assert `safe ***REDACTED***` / `***REDACTED***` against output containing `CustodyCanary7042`; CLI assertion `toContain("safe ***REDACTED***")` receives `safe CustodyCanary7042`; MCP `toContain("***REDACTED***")` and `not.toContain("CustodyCanary7042")` fail with `CustodyCanary7042` in both streams and the serialized response |
| 2 | `exec.ts` stream redaction replaces `redactRawOutput` with literal-only substitution | promise 3, CLI structural test and MCP structural test exit 1; each asserts `stdout` equals `password=***REDACTED***\n` and receives `password=SecondCanary7043\n` |
| 3 | `exec.ts` persists `command` instead of `auditCommand` | `bun test tests/core/brain/secrets/exec.test.ts` exits 1; `a foreign bare secret in argv is redacted in the persisted audit trail` fails its `not.toContain` assertion on the foreign vendor-shaped token in the persisted audit |
| 4 | `store.ts` read-only resolve bypasses the held key by refusing when the envelope has a held key | `bun test tests/mcp/secret-custody-door.test.ts` exits 1; `an offer consumed by a run holds the key, and a later internal error naming the stored value leaves redacted` reports `errorRedacted: false`, `errorCarriesValue: true` |

Control: `redactRawOutput("safe CustodyCanary7042", { redactTokens: true })` without literals returns `safe CustodyCanary7042` with the canary intact, so the failing suites exercise the literal pass.

## Disabled behaviours (section 5.1)

Each mutation was made alone in the disposable copy; `bun test tests/contract/secret-custody-promises.test.ts` exited 1 on its own assertion, and passed again after restore.

| Promise | Disabled behaviour | Failing assertion |
| --- | --- | --- |
| 1 | `resolveSecretReadOnly` stamps `last_used_at` through `touchLastUsed` | read-only route test fails `toEqual([null])` on the metadata stamp |
| 2 | `unlockSecretKeyfile` skips the verify-and-hold after the first wrap | `lock, a missing keyfile and a wrong unwrap` fails `storeLockedForThisProcess` expected false; the held-key row rejects with `SecretStoreLockedError` |
| 3 | `runWithSecret` hands the invocation a vector differing in its last element | `both streams are redacted ... matched vector` fails the recorded `requests` vector equality |
| 4 | `importSecretBundle` writes an unauthenticated entry before `deriveWrapKey` | `authentication, identifier and collision failures publish no entry` fails on the premature entry; the round-trip test also fails on the collision it leaves |
| 5 | `resolveAgentForTokenAt` accepts the previous token at `now === graceUntil` | grace boundary test fails `toBeNull()` at `rotatedAt + ROTATION_GRACE_MS` |
| 6 | `holderSlot` returns one shared slot for every keyfile | both promise 6 tests fail: a locked keyfile is treated as held, and an offer consumed by one keyfile unlocks another |

## Guards (section 5.2)

| Guard | Disabled in the copy | Failing check |
| --- | --- | --- |
| Door inventory | `index.ts` re-exports `readStore` | `tests/contract/secret-custody-door.test.ts` fails `it exports exactly its values` and the private-name compile case |
| Signature pin | `wrapKeyfile` makes its protection parameter optional | door test fails `wrap-without-protection` expected argument-count diagnostic |
| Load comparison | `dispatch.ts` imports `listSecrets` statically from the door | `boundaries:measure --compare "$T/base" ...` exits 1 with `added src/cli/dispatch.ts ...` lines |
| Host environment | `secretChildEnvironment` spreads the full parent environment | CLI and MCP route suites fail their minimal-environment assertions; CLI reports `CUSTODY_ROUTE_FOREIGN_CANARY` |
| Process-use search | `crypto.ts` calls `process.stderr.write` again | `grep -rnE 'process\.(env\|pid\|stderr)' src/core/brain/secrets` reports `crypto.ts:84: process.stderr.write`; binding suite fails its no-stream source check and warning-channel test |
| Interface check | `module.json` drops the `core/redactor.ts` exception | `bun run boundaries:check` exits 1 with `forbidden M2 ... -> src/core/redactor.ts` |
| Declaration form | `module.json` sets `until` of `core/redactor.ts` to `this file is claimed into this module` | `bun run boundaries:check` exits 1 with `forbidden M1 ... -> core/redactor.ts` |
| D1 inner edge | `admin-policy-tools.ts` imports `listSecrets` from `store.ts` | `bun run boundaries:check` exits 1 with `new D1 ... -> src/core/brain/secrets/store.ts: no entry` |
| Carried process count | adds a third `process.env` read to `envelope.ts` | `bun run boundaries:check` exits 1 with `new C2 ... 3 breaches, the entry records 2` |
| Carried process count | adds one `process.env` read to `secret-ref.ts` | `bun run boundaries:check` exits 1 with `new C2 ... 4 breaches, the entry records 3` |
| Invocation authority fault patch | `verification/secret-custody/faults/invocationAuthority.patch` makes the allowlist match false in `exec.ts` | `fault-proofs-invocationAuthority.test.ts`: the clean staged copy passes and the patched property reports `invocation-without-authority` |
| Protection fault patch | `verification/secret-custody/faults/protectionClean.patch` drops the stored literal from the stream redaction in `exec.ts` | `fault-proofs-protectionClean.test.ts`: the clean staged copy passes and the patched property reports `secret-in-protected-result` |
| Credential authority fault patch | `verification/secret-custody/faults/credentialAuthority.patch` makes the grace comparison `now > graceUntil` in `token-store.ts` | `fault-proofs-credentialAuthority.test.ts`: the clean staged copy passes and the patched property reports `invalid-credential-authorized` |

## Final runs

The reconciliation of the tier 2 evidence onto the merged model changed no file under `src/`. Lines that say earlier were measured on the tree before the carry; the rest were measured on this tree.

- New tests with the page test earlier in the change: 65 pass, 0 fail across 6 files.
- `bun test tests/core/architecture tests/contract --timeout 60000` on this tree, rebased onto the merged combined relocation, in the isolated environment of the QA gate: 2049 pass, 1 skip, 0 fail across 101 files; `relocation-seams.test.ts` passes its 14 tests. Earlier, on the tree before the carry: 2021 pass, 1 skip, 27 fail, the failing names identical to that base.
- Module test folders earlier: 1100 pass, 10 skip, 0 fail.
- `bunx tsc --noEmit -p .` exits 0.
- `bun run lint` exits 0 with warnings only.
- `bun run fmt:check` exits 0.
- `bun run check:paths:strict` exits 0.
- `bun run pack:check` exits 0: `pack manifest verified: 2447 paths, 8048641 packed bytes, 27358353 unpacked bytes`; the manifest was not stale and no regeneration was needed.
- `bun run boundaries:check -- --base origin/main` exits 0 with `boundaries: ok`.
- `openspec validate secret-custody-door --strict` exits 0 with `Change 'secret-custody-door' is valid`.
- `PATH="$PWD/scripts:$PATH" python3 -m unittest discover -s tests/python` was run earlier with 232 pass, 2 skip; the Python plugin source and schemas were not changed by this revision.
- `bun run boundaries:cycles -- --json` earlier equals the base in every field; the revised files under `tests/verification/` and `verification/` add no source import edge.
- The pinned OpenClaw build earlier ran twice and reproduced the tracked bundle byte for byte.
- `bun run catalog:check` exits 1 with 16 problems in `docs/catalog/*.json` code paths; the untouched base gives the same 16.
- Full `bun test` earlier, before this verification revision: 42012 pass, 68 skip, 34 fail across 3128 files. Every failure fails on the untouched base too: 24 dependency direction, 3 destructive-site census, 3 vault write-guard census, 2 doctor exit census, 1 bench metric and 1 feature catalogue test. It was not rerun after the verification-only revision.
- `bun test tests/verification/secret-custody`: exit 0, 47 pass, 0 fail across 10 files in 124 s, the three fault proofs included.
- `bun test tests/verification`: exit 0, 342 pass, 0 fail across 59 files in 189 s.
- `bun test tests/scripts/verify-models-run.test.ts`: exit 0, 50 pass, with the expectations of the base, since `checks.json` keeps the nine check ids of the merged model.
- `bun run verify:models --only secret-custody --json` ran twice warm and exited 0 both times with nine checks at the expected words; times are in the tier 2 model section below.
- `bun run verify:models --json` for every protocol: exit 0, 149 checks, no mismatch, 1,350 s serially; the slowest protocol, `pulse`, sums 395 s, and `secret-custody` 88 s, each within the 900 s half of its own 30-minute leg.

## Tier 2 model

The model of record is the one the base already holds, merged before this change with its own review: `verification/secret-custody/model.qnt` with `controls.qnt`, the nine checks of `checks.json` and the kept traces under `traces/`, with `bounds.test.ts`, `guided.test.ts`, `guided.ts`, `machines.test.ts`, `schedules.ts` and `traces.ts` under `tests/verification/secret-custody/`. Its `invariants.md` left conformance through the door and the seeded faults to the change that declares the module, as rule 14 lets a model land before its module is declared. This change keeps that model and adds what it left open: the replay through the door, the generated properties, the seeded faults and the protocol checks over temporary files. `decisions.md`, "Changes made with the declaring change" and "Conformance, properties and seeded faults", and `mapping.md`, "Conformance", hold the details. The model changed in two ways, each a contract change under rule 7: the action `lock` was added, with the kept traces `invocation-locked` and `custody-two-keys`, and `rotate` and `revoke` take a usable key of the caller, after the first generated histories showed the code refuses a token write on a locked vault while the model allowed it.

A separate per-invariant model was first written for this change on a tree that lacked the merged one. It is not kept: the merged model states the same three invariants from raw facts rather than from flags, holds key and token state in one machine, and models writer-lock takeover, split writes, a missing name, a transformed echo and per-caller held keys, which the per-invariant rows did not. What that work proved and the merged model lacked is carried over: replay through the door with the invocation read from the operation call, varied argument vectors and allowlist forms in the generated histories, the protocol checks over temporary files and one seeded fault per invariant.

| Per-invariant work | Successor in the kept evidence |
| --- | --- |
| Row `invocationAuthority`, control `SKIP_ALLOWLIST`, witness `invocationAuthorityUnreached` | Invariant `invocationAuthority`, control `invocationControl` (`SKIP_INVOCATION_GUARD`), witness `invocationGuardUnreached` |
| Row `protectedResult`, control `NO_LITERAL_REDACTION`, witness `protectedResultUnreached` | Invariant `protectionClean`, control `protectionControl` (`DROP_LITERAL_REDACTION`), witness `protectionUnreached` |
| Row `credentialAuthority`, control `GRACE_OPEN`, witness `credentialAuthorityUnreached` | Invariant `credentialAuthority`, control `credentialControl` (`INCLUSIVE_GRACE`), witness `credentialUnreached` |
| Kept traces `invocationAuthority`, `protectedResult`, `credentialAuthority` | The nineteen kept traces of the merged model, eighteen replayed through the door |
| Lock action of the key rows | Action `lock` added to the merged model |
| Takeover as an invocation on the other vault | Writer-lock takeover of the merged model; an aged lock that no operation holds taken over by the next writer in `protocol.test.ts` |
| Crash between a write and its audit record | `protocol.test.ts`; the model keeps audit out of its boundary |
| Offer consumption once per process | Not in either model's kept evidence now; the door promise tests and the MCP held-key rows prove it |
| Foreign token presented to a vault | Not modelled; the promise 6 door test proves the token maps of two vaults stay apart |
| Value pairs where one value contains the other | Not carried; longest-first literal redaction is proven by the existing reference and redaction suites |
| Fault patches `invocationAuthority`, `protectedResult`, `credentialAuthority` | `faults/invocationAuthority.patch`, `faults/protectionClean.patch`, `faults/credentialAuthority.patch`, the same three changes of the code |

- `bun run verify:models --only secret-custody --json` ran twice warm and exited 0 both times: the three invariants `PASS`, the six controls and witnesses `FAIL` for their definitions. The checks took 89.6 s and 89.9 s summed, the heaviest `invocationAuthority` at 18.9 s; the nineteen kept traces rederive in 6.0 s, so the warm sum is about 96 s against the 900 s half of the 30-minute leg. The merged model before this change took 84.3 s on the same machine.
- `tests/verification/secret-custody/replay.test.ts` replays the eighteen kept traces that a run of the code can follow through the door, state by state; `credential-rotate-crash` is model-only and its replay must differ at the crash.
- The generated properties reached, with the fixed seed: `invocationAuthority` executedRaw 53, executedHeld 12, executedWildcard 22, deniedVector 102, deniedPrefix 34, deniedPermutation 36, deniedExtra 16, deniedEmpty 26, refusedLocked 53, missingName 48; `protectionClean` clean 15, literal 15, transformed 14; `credentialAuthority` currentGranted 27, previousInGrace 13, previousExpired 13, revoked 15.
- Each fault proof passes the clean staged copy and makes its own invariant's property report its wrong result: `invocation-without-authority`, `secret-in-protected-result`, `invalid-credential-authorized`.
- The warm time on the run of the pull request is not recorded yet; task 6.5 stays open until it is.

Faults outside the three patches, each applied alone in a disposable copy, with the replay and the generated properties run on it:

| Fault | Caught by |
| --- | --- |
| A denied run still calls the invocation operation before it throws | Replay of `invocation-right`; the property reports `invocation-without-authority` |
| A trailing `*` accepts a vector with no further argument | The property reports `invocation-without-authority` on the prefix vector under `tool *` |
| Lock keeps the held key | Replay of every trace that wraps or locks |
| One held-key slot serves every keyfile | Replay of `custody-two-keys` |
| Revoked tokens stay in the index | Replay of `credential-witness`; the property reports `invalid-credential-authorized` |
| The `secret_exec_started` record is skipped | Nothing in the model evidence: audit lies outside the model's boundary and the three invariants; the CLI and MCP route suites fail on their audit order |

## Acceptance rows (task 6.3)

Each control ran in a disposable copy of the tracked and untracked files under `$T`, with git history for the rows that need it; a "base records" row restored `boundaries/` from the base, made the violation, then ran `bun run boundaries:update -- --base origin/main`. Every copy was restored and its gate passed again.

| Row | Result | Known violation and its failure |
| --- | --- | --- |
| Renames and shims | No `R` or `C` line; 11 forwarding files on base and head | Moving `device-token-path.ts` prints `R100`; moving it with a forwarding file prints `C100` and the count becomes 12 |
| Check and update | `boundaries: ok` | An import of `listSecrets` from `store.ts` in `admin-policy-tools.ts` reports `new D1 ... no entry`; dropping the `core/redactor.ts` exception reports `forbidden M2` |
| Module listing | `level declared`, `unmet 2 14`, `unmet 3 108`, `unmet 5 4`; no `inner`, `shim`, `host` or `later` line | The `until` `this file is claimed into this module` reports `forbidden M1 ... -> core/redactor.ts` |
| Process uses | Only C2 `envelope.ts` 2, C2 `secret-ref.ts` 3, C2 and L1 `secret-resolver.ts` 4 and 1; no C3, D1 or R4 line for a file of the unit | Base records with the environment read and the child start back in `exec.ts`: the update writes C2 and C3 lines for `exec.ts`. A third read in `envelope.ts` and an added read in `secret-ref.ts` report counts above the carried ones. `process.stderr.write` back in `crypto.ts` is found by the search |
| D1 pairs | Base records updated from the base reproduce the 192 pairs exactly | Base records with a type-only import of `envelope.ts` in `src/cli/bootstrap/run.ts`: the comparison names the pair |
| Load comparison | `findings 0`, accept file `{}` | A static door import in `dispatch.ts` prints 63 `added` lines and exits 1; an accept file with a surplus file prints `surplus` and exits 1; a static import of attestation signing in `exec.ts` adds it to the door route (207 to 234 files) and exits 1 |
| Door and page tests | Pass | An export of `readStore` fails the inventory and the private-name case; an optional protection input of `wrapKeyfile` fails the signature case; an `## Exceptions` line naming C2 fails the page shape test |
| Route suites | Pass | The seeded faults above |
| Model checks | Nine checks at their expected words (three `PASS`, six `FAIL`); warm protocol time about 96 s against 900 s; nineteen kept traces rederive, eighteen replay through the door and the model-only one differs at its crash; every counted situation reaches at least ten histories; three fault proofs pass | A changed intermediate state fails at that state (`replay.test.ts`); a situation below ten histories fails its counter (`properties.test.ts`); each seeded fault reports its wrong result on the patched copy and the clean copy passes (`fault-proofs-*.test.ts`); a guided run shorter than its schedule or off its choices is refused by `traces.ts --check` |
| Catalogue | `RESULT pass` twice | `allow` emptied in the JSON form alone reports `allow differs from the declaration` and exits 1 |
| Package | `pack manifest verified` | Removing the door from `package-files.txt` reports `unlisted packed path` and exits 1 |
| Contract | Pass | Moving `brain_secrets` to position 54 fails composition on the duplicate position and the MCP surface check exits 1 |

## Corrections applied to the specification

- `design.md` "Routes" and `tasks.md` 3.4: the destructive-site registry is `src/core/brain/policy/destructive-sites.ts`; its `store.ts` reason names the staging folder without a suffix and stays.
- `design.md` "Routes": the header count of the lane census rows with no handler ancestor follows the scan (239 to 243), because the census search follows static imports only; its rows and classes are unchanged.
- `design.md` "Routes": the route rows that need no door pass on the base and the head; the child rows that import the door run on the head.
- `design.md` "Routes": the names read through the door go to `listNamedSecretAvailabilityIn` and `namedSecretAvailableIn`, added beside the existing functions, so the store is read once.
- `design.md` "Contract and tests" and `tasks.md` 2.3: the read-only leg is proven through the MCP error redaction route, whose literal collection resolves stored values read-only; a new test does not import the resolver file.
- `design.md` "Door": the 44 values are the eligible names minus those of the reference files, the owner-only copy, the owner-protection input and the attestation key paths.
- `design.md` "Clear": `SecretContext` holds the identity, the clock and the two operations; the vault and the config path stay parameters.
- `design.md` "Lists derived on the merged base": the base may print the time shim with carried R4 entries, which "Own imports" retires.
- `design.md` "Acceptance": the host route is read from the comparison without `--module`.

The precondition check stays as written: a merged precondition is archived. Of the three changes that were active when the check first ran, `preparatory-cuts` and `combined-relocation` are archived on the base; `relocation-rules` is still active there and is the open precondition of the archive step.
