# Design

## Context

A brain on the store folds the fields of a rule from records of several authorities. For each field the owner's record wins over an agent's, and among equals the later one wins. Two things followed. An import, which writes as an agent, could change the status of a rule and leave the deadline of the owner's older record in force. And a restore the owner asked for lost against the owner's older records without a word.

## Decisions

1. **The gates sit in the rule transaction.** An untrusted row is judged where every preference write is judged, under the lock and against the state read there. The import only turns the answer into kept or failed. A gate in the import would read the rule before the lock.

2. **A trusted row is written with the authority of the import, and a second record of the owner's authority carries only what stands in the way.** That record holds a field of the bundle's row where a record of the owner holds another value, and the end of a retirement of the owner's. Writing the whole row with the owner's authority was rejected: every rule an agent recorded would have become the owner's own, shown in About me and closed to later learning.

3. **What the bundle gives no value for is not vouched for.** A field the owner set beside the row stays, since the owner's word covers the content of the bundle and nothing else. Clearing it would lift a privacy mark nobody asked to lift. The import names what stayed, so nobody takes the rule for an exact copy of the bundle's. The pages of a brain in files are written as before.

4. **The status itself is not written with the owner's authority.** Only the cleared time of the retirement is. Otherwise no later pass could change the status of the rule again. One case is left out: a rule the owner tombstoned has no cleared time that ends the tombstone, so its restored status is written with the owner's authority, and only the owner changes it from then on.

5. **The state is read as one, and stored as before.** Alternatives were a record that carries all state fields at once, which older releases would not write, and a repair that rewrites old records, which would have to run on every machine. A rule of reading holds for the records a brain already has.

6. **The digest keeps the plain registers.** A machine with an older release folds the same registers from the same records, so the comparison between machines reports no difference that is only one of reading.

7. **A row of its own in the model.** With the owner's return and the trial inside the row `ownerWins`, the check of that row passed the time limit of one check.

## Risks

- The model leg takes longer. All twenty-nine checks took 747 seconds in a measured run, under the limit of 900 for the leg. The time of the leg on a run of the pull request decides.
- The owner's restore ends a rejection the owner had made since the bundle. The command lists every rule it restored, and the notes for the upgrade say so before the command.
