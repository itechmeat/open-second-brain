# Design

## Context

The rule lifecycle door made `core/rules` a declared module with one door. No file outside the module
imports that door by value: 24 files load it with a literal dynamic import at their point of use, 21
import types from it, and 365 recorded edges still reach 75 inner files directly. The door's eager closure
is 414 files: 16 leaf files with closures of 1 to 3 files, a middle tier of 12 to 92, the store and log
foundation of 160 to 260 that most writers share, and the extraction prefilter with the decision model at
320. The policy door is the precedent: a door of the opener and the types, operations in groups behind a
synchronous handle.

## Decisions

1. The door holds `export { openRules } from "./open.ts"`, the types of the opener, the 79 type names it
   exports today and `WriteDispositionPolicy`. It holds no value besides the opener, so its eager closure
   is the door and the opener.
2. `openRules()` takes no context. Every rule operation receives its vault, store, identity and policy as
   parameters already, so binding them into a handle would change every signature; the handle holds no
   state and needs no close. Each member is the identical binding of its file, so no behaviour changes.
3. Groups follow the families of the module and the demand of their callers: a group is loaded whole, so
   a group holds only files its callers read together. The three groups the notes module needs from
   routes of other modules (`signals`, `preferencePages`, `gates`) add no file at those routes beyond what
   they load today. The extraction prefilter is its own group because it alone loads the decision model.
   The 18 groups, their interfaces and their files are listed under "Groups"; they hold 322 members.
4. No leaf fact is an eager door value. Most routes that will open the door for one group do not load the
   leaf files, so an eager leaf would add a file to each of them; the leaves form the group `facts`.
5. One call-site form: `const rules = await (await import("<door>")).openRules().groups(...)`, the groups
   of the names the site reads, so each use `rules.<name>` stays as it is. The function that binds a group
   reads it by member; a bound group or handle is never passed on, returned or assigned as a whole value,
   because the censuses below cannot follow a value and refuse that form. A synchronous function that
   needs an operation receives the members it reads from its async caller, typed as a `Pick` of a group
   interface, as the rule writers receive the claims operations as `RuleCallerPort`; the caller builds
   that value from member reads. The block helpers of the `brain lessons` verb are synchronous and run in
   loops over target files, so each verb that calls them binds `digests` and passes them
   `LessonsBlockPort`, the three members they read; the verb keeps no module-level copy of a group. The
   session census function `classifySession` takes no such value and binds the one `capture` member it
   reads itself instead of receiving the group from its caller. A group loaded again in the same process
   resolves from the module cache, so neither adds a file to any route.
6. `groups(...)` returns a fixed intersection of fixed group interfaces; it loads no file a group does not
   load and returns no module namespace.
7. The table-time constants read before any await stay the pinned inner edges of the door test.

## Contract additions and removals

- Removed from the door's exports: the 321 values; each stays reachable as a member of exactly one
  group under the same name, the identical binding.
- Added: the value `openRules`; the types `RulesHandle`, `RulesGroups`, `RulesGroupName`,
  `RulesGroupsOf` and the 18 group interfaces; the type `WriteDispositionPolicy`; the group member
  `storeSignal` of `signal-state.ts`, in the group `signals`.
- Added to the tests: the door test pins the opener, the types, the members of each group and their
  identity; the load test `tests/contract/rules-loads.test.ts` pins the eager closure and the literal
  group imports; the route tests pin every owned route and the two unrelated ones (under "Route pins");
  both censuses follow the opener forms and refuse the others (under "Censuses").

## Groups

Each group method loads exactly its files by literal dynamic imports; `tests/contract/rules-loads.test.ts`
and the door test pin the same file lists. The figure after each file is the size of its load set, the
count of its `route` line in `bun run boundaries:measure -- --compare`.

| Group | Interface | Members | Files (load set of each `route` line) |
| --- | --- | --- | --- |
| `facts` | `RulesFactsGroup` | 49 | `gates/repair-key.ts` 1, `gates/view-names.ts` 1, `gates/view-paths.ts` 2, `lifecycle/page-axes.ts` 1, `lifecycle/session-codec.ts` 1, `preference-provenance.ts` 1, `signal-archive.ts` 1, `trust/assess-rule-quality.ts` 1, `trust/compute-trust-verdict.ts` 1, `trust/instruction-file-ceiling.ts` 1, `trust/retrieval-receipts.ts` 1, `trust/role.ts` 1, `trust/rules-block-id.ts` 1, `trust/self-approval-guardrail.ts` 1, `active-budget.ts` 2, `active-budget-pressure.ts` 3 |
| `signals` | `RulesSignalsGroup` | 12 | `signal.ts` 242, `signal-state.ts` 210 |
| `preferencePages` | `RulesPreferencePagesGroup` | 10 | `preference-page-write.ts` 245, `preference-store.ts` 165 |
| `preferences` | `RulesPreferencesGroup` | 33 | `preference.ts` 244, `preference-txn.ts` 246, `preferences-collect.ts` 248, `preference-body.ts` 166 |
| `pages` | `RulesPagesGroup` | 20 | `memory-pages.ts` 201, `memory-page-records.ts` 257 |
| `gates` | `RulesGatesGroup` | 10 | `write-disposition.ts` 71, `gates/view-guard.ts` 92, `trust/owner-write-gate.ts` 78 |
| `checks` | `RulesChecksGroup` | 15 | `gates/recoverability.ts` 70, `gates/durability.ts` 70, `gates/legacy-archive.ts` 166, `gates/role-tokens.ts` 167, `commitment.ts` 71, `confidence.ts` 71 |
| `subjects` | `RulesSubjectsGroup` | 38 | `rule-subject.ts` 55, `rule-subject-write.ts` 205, `rule-subject-store.ts` 201, `rule-subject-summary.ts` 208, `rule-subject-place.ts` 190, `rule-classify.ts` 207, `rule-state-place.ts` 187 |
| `evidence` | `RulesEvidenceGroup` | 11 | `apply-evidence.ts` 249, `evidence.ts` 72, `evidence-read.ts` 219, `most-applied.ts` 218, `pref-audit.ts` 206 |
| `lifecycle` | `RulesLifecycleGroup` | 25 | `merge.ts` 275, `merge-candidates.ts` 248, `lifecycle/correction.ts` 279, `lifecycle/curator.ts` 215, `lifecycle/tombstone.ts` 278, `lifecycle/tombstone-read.ts` 230, `lifecycle/temporal-replace.ts` 260, `lifecycle/memory-target.ts` 256, `lifecycle/edit-history.ts` 210, `retire-siblings.ts` 73, `signal-retire.ts` 259 |
| `expiry` | `RulesExpiryGroup` | 12 | `expiration.ts` 12, `expiration-set.ts` 278, `retention.ts` 258 |
| `digests` | `RulesDigestsGroup` | 31 | `active.ts` 274, `compiled-digest-path.ts` 190, `lessons.ts` 284, `lessons-promotion.ts` 286 |
| `capture` | `RulesCaptureGroup` | 4 | `capture-boundary.ts` 70, `session-mining-ledger.ts` 226, `session-mining-surveys.ts` 162 |
| `extraction` | `RulesExtractionGroup` | 9 | `extract-signals.ts` 274, `dead-letter.ts` 163 |
| `standing` | `RulesStandingGroup` | 17 | `standing-rules.ts` 213, `standing-rules-write.ts` 227, `scoped-rules.ts` 228 (existing point), `scoped-rule-key.ts` 24 |
| `trust` | `RulesTrustGroup` | 17 | `trust/retrieval-gate.ts` 75, `trust/untrusted-provenance.ts` 23, `trust/operator-summary.ts` 248, `trust/compute-verification-delta.ts` 245 |
| `mirror` | `RulesMirrorGroup` | 4 | `shared-namespace.ts` 245 |
| `prefilter` | `RulesPrefilterGroup` | 5 | `extract-signals-prefilter.ts` 320 |

## Load points

The door's own load point `src/core/rules/index.ts` gains `src/core/rules/open.ts` and loses 413 files:
an accepted load (`accepted-loads.json`). The opener names 80 files by literal dynamic imports, each a
`route` line of the comparison with the figure listed under "Groups". 79 of them are new load points. The
80th, `src/core/rules/scoped-rules.ts`, was a load point already (a dynamic import of `src/cli/dispatch.ts`)
and keeps its load set of 228 files; it gains `open.ts` as a second dynamic importer. No other load point
changes: the comparison prints `load points 386 added 79 removed 0 findings 0`. A route of another module
that later takes a group gains the door and the opener (2 files, under half a millisecond) and nothing
else at the notes points measured.

## Route pins

The route tests pin each traced figure as a ceiling, together with the existing ceiling of 600 files over
the figure before the rule lifecycle door. Measured on the head:

| Route | Pin |
| --- | --- |
| CLI `brain feedback`, `apply-evidence`, `retention`, `reject`, `merge`, `audit` | 541, 410, 438, 544, 533, 410 |
| CLI `brain lifecycle`, `expire`, `rules`, `standing-rules`, `extract-signals`, `signal`, `lessons` | 543, 524, 376, 415, 552, 440, 551 |
| MCP `brain_feedback`, `brain_apply_evidence`, `brain_expire`, `brain_retention` | 1674, 1674, 1695, 1673 |
| MCP `brain_audit`, `brain_extract_signals`, `brain_lifecycle`, `brain_rules` | 1673, 1714, 1679, 1673 |
| CLI `brain note` (owned by another module) | 507 |
| MCP `brain_note` (shares the evidence handler file) | 1671 |

## Model evidence

No inner file changes, so the model, its checks, traces and fault patches stay valid as they are. The
replay adapters and the contract tests reach the same bindings through the groups; the door test proves
each group member identical to its file's export.

## Censuses

Two censuses follow a rules member to the file that defines it: the census of durable writes reachable
from the MCP tool handlers and the visibility census. Both read the opener forms through one recogniser,
`tests/helpers/rules-opener-forms.ts`, so they follow and refuse the same forms. A reading of text cannot
follow a value, so each form is either followed exactly or refused, and a refusal fails the census with
the file and the line.

Followed, whatever the name and the line layout:

- a group bound to a name with `const`, `let` or `var`, with or without a type annotation, from one group
  method or from `groups(...)` of several groups;
- the members of a loaded group destructured, under their names or aliases, in the binding itself or in a
  second statement `const { a } = rules;`;
- the opener reached through a name: the door bound by a literal dynamic import or a namespace import,
  the opener bound by a static value import or destructured from a literal dynamic import of the door,
  under its name or an alias, or a handle bound first and a group method called on it;
- a member called inline on a loaded group, `await (await <opener>.signals()).writeSignal(vault)`;
- a member read as `rules.<member>`, called or passed on as a value.

Refused: any other use of `openRules` (an import the census does not bind, a module taken from a value, a
`then` chain, a return), a literal dynamic import of the door outside a followed form that is no type
reference (a computed key such as `["openRules"]` hides the name), and a bound group, handle, door or
opener read as a whole value (passed to a call, returned, assigned, spread, read by a computed key). The census of durable writes also
reads the opener: a member written `name: module.member`, on one line or wrapped on two, of a module the
opener loads by a literal dynamic import forwards that name, and any other line of a member block fails the
census, as does an inline member the opener does not define.

Every rule has fixture cases in both census tests, and removing any one rule fails at least one of them.
The real tables and populations stay equal: no real file uses a refused form, and every one of the 24
files that open the handle uses a followed form.
## Stop rules

- Any traced route or hook gains a file other than `src/core/rules/open.ts`.
- Any captured output, census table or census population differs.
- A fault patch no longer applies or no longer fails its replay.
- A group cannot be formed without a file that one of its foreign points does not load.
