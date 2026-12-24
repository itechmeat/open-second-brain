# Proposal

## Why

An import of a bank bundle that nobody vouched for set the confirmed rules of the brain back to unconfirmed, and the next dream pass could retire them at once. It could, because the state of a rule in the store was read field by field: a rule put on trial again kept the deadline of its first day, held by the owner's older record. A rule the owner recorded again after such a retirement could then not be read at all. The way back, an import with `--trusted-restore`, reported a rule as restored while the owner's own words, pin or rejection kept hiding it.

## What Changes

1. An import without `--trusted-restore` leaves what the owner of the brain decided: a rule held as confirmed, in quarantine or pinned keeps its status, pin and words, and a rule the owner retired stays retired. A rule that is there with the same words is listed as kept and does not count as a failure.
2. An import with `--trusted-restore` takes effect over the owner's own records, and only for what the bundle holds. Whose rule it is does not change, and what the owner set beside the bundle stays and is named.
3. A rule the owner forgot stays forgotten in a brain on the store, whichever form the import has.
4. The import with `--trusted-restore` counts as the owner's own decision. It is one of the owner's commands: the program refuses it without proof of the owner, the gate refuses it in an agent's shell, and the text says that the agent hands the command over.
5. The state of a rule is read as one thing: the owner's return after a rejection, the reason of a retirement and the deadline of a trial each come from the record that decided them.
6. The repair that copies the state of a rule to where the pages read it settles: a copy that would change nothing is not written again, and the rule is listed as the owner's work.

**BREAKING** for scripts: `o2b brain bank-import` exits 1 where a rule of the owner's was left in place against a row with other words, and where the owner rejected the rule or, in a brain on the store, retired it in another way or forgot it. It exits 0, no longer 1, where a rule held as confirmed, in quarantine or pinned has the same words as a row of a lower revision. Its JSON gains `preferences.kept`, `preferences.keptAhead` and `preferences.fieldsStanding`.

## Capabilities

### New Capabilities

- `rule-bundle-import`: what an import of a bank bundle may change of the rules a brain holds, with and without the owner's word for it, and what it reports.
- `rule-state-reading`: how the state of a rule is read from records of different authorities, and that the repair of rule states settles.

### Modified Capabilities

None.

## Impact

1. Code: `src/core/brain/portability/preference-restore.ts`, `src/core/rules/` (`preference.ts`, `preference-txn.ts`), `src/core/store/fold-preferences.ts`, `src/core/repairs/rules/rule-states-follow-rules.ts`, `src/cli/brain/verbs/bank-import.ts`, and the gate in `hooks/lib/detect.ts`.
2. Stored data: no record is rewritten and no field is added. What is read from the same records changes, and `src/core/store/FORMAT.md` states the rules. The digest two machines compare still holds the plain registers, so an older release agrees with it.
3. An older release still retires a rule that was reset. Every machine of a store is updated before the confirmations are brought back.
4. The model of the rule lifecycle gains the row `stateAsOne`, with an invariant, a control, a witness, replayed traces and two seeded faults.
5. Not in this change: a brain in files keeps no trace of a forgotten rule, so an import brings it back there. A rule that was retired in files is written anew from the bundle, as before. A rejection in files is refused while a retired page of that rule exists. A second trusted import of one bundle over a rule whose scope this brain holds and the bundle does not is refused as a conflict of revisions, as before. A rejection by the owner records the words of the rule as the owner's, and a restore after it does not give them back to the agent. An import knows nothing of a decision that has not reached the machine.
