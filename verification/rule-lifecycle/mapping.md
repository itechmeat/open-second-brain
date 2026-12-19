# Mapping of the rule lifecycle model to the door

How the records and actions of the rule lifecycle model of Open Second Brain
translate into calls of the declared module. The action name is the model's
`deliver`; each delivered record is one store record with its envelope
identity, kind, authority, stamp, value, extra field and target. Where a file is
named it is the final path the relocation gives, never an intermediate path.

## Translation contract

1. Every delivered record is one store record with its envelope id, clock,
   device, agent, kind and body. A reader holds the records delivered to it;
   the same record delivered twice is applied once by its id, and two distinct
   occurrences with equal content stay distinct. The record's authority,
   fields, target and kind are data read by the row's fold; the fold resolves a
   field register by authority then clock, counts evidence records, follows
   links and counts strikes.
2. The adapter reaches the code only through the door of the rule lifecycle
   module, and the chain walk through the door of the module that declares it.
   A forget is an environment action that appends a `preference-remove` through
   the store engine door, the adapter's only write that does not go through
   this module's door. A crash between two records of one write is the partial
   prefix of a delivery that stops after the first record, and two devices are
   two store-only vaults whose records are delivered by copying.
3. After every step the replay compares existence, the winning field records
   and their authority, subject registers, retire reason, superseded-by, copy
   counts per source and writing device, the tombstone mark, the chain walk
   result, state-only field contents, and per strike identity the active
   strikes, gate verdict, refusal code or result word and remedy. The adapter
   projects and translates only; it supplies no default, reorders nothing and
   leaves out no mapped field.

## Actions

| Model record data or kind | Door call and function names | Observation |
| --- | --- | --- |
| Content and creation records (`set`, `create`) | `writePreference` and `writeStorePreference`, the preference store record builder | Existence, words, principle, subject and winning records; a create over a retired rule starts a new life |
| Evidence records | `apply-evidence` through the door, appending a `preference-evidence` record | Counters and the evidence records of the dropped and kept rules |
| Owner records (`owner`, `owner-reject`, `owner-write`) | `moveToRetired` at human authority for the owner's reject; `writePreference` at human for words; a classification at human through the subject writer; the owner's later write through the writer at human | Owner status, words and subject values and winning record identities |
| Pass retirement (`retire`) | `moveToRetired` with the stale or expiry reason at agent or model authority | Rule retired with its reason and fields retained |
| Merge, merge records and merge attempts | `mergePreferences`, including its presence check, the copied-record skip by `merged_from`, the evidence copy and the retirement through `moveToRetired` | Copy counts per `merged_from` and writing device, completion flags, merge result, dropped status |
| Supersede, tombstone and chain walk | `supersede` from the tombstone writer and the declaring module's `resolveChainTip` | Rules, superseded-by links and the walk result `(tip, steps, cycle, resolvedAll)` |
| Forget (`remove`) | The store engine door appending `preference-remove` | Rule absent and fields cleared |
| State record and content source (`state`, `content`) | The preference fold's state fields, `withRuleState`, `ruleStateFields` and the retirement writer | Existence, words, status and the winning record identity |
| Strike, feedback, classification, owner write and owner class records | `checkSubject`, `recordSubject`, `classifyRules`, `strikeGateRemedy`, `strikeLimitOf` and the strike record reader | Writer identity and supplied name, write instant, strike stamps, folded and requested class, sentence, outcome, refusal code, remedy and counted strikes |

## Fold and observations

Each field register resolves by authority then clock; the existence register
chooses between content and removal records and ignores state records, and a
state record proposes no existence or words and offers its status at its own
authority, so the record it comes from, written later at the same authority,
wins status over it wherever both are read. Evidence counters count delivered `preference-evidence`
records, merge copies carry a source and writing device and are counted without
a cap, subject registers resolve by authority then clock, the chain walk
follows `superseded_by` under a depth limit and reports a cycle or exhausted
depth, and the strike gate counts the authenticated identity's strikes with
timestamps from 30 days before to one day after the write and checks the owner
sentence, owner write, owner class and equal class against the folded subject.
The module is declared at the final root `src/core/rules/`; its door is
`src/core/rules/index.ts`.

## Reproduction

```sh
bun run verify:models --only rule-lifecycle --json
bun tests/verification/rule-lifecycle/traces.ts --check
```
