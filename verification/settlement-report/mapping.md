# Mapping of the settlement report model to the code

The code is the group `settlement` of the door of `core/brain/notes`
(`src/core/brain/notes/pending/settlement.ts`) and its callers
`hooks/lib/settled-writes.ts` and `hooks/session-resume.ts`. `look`, `claim`,
`finish` and `recover` are the parts of `settledWriteReport`, which hands the
caller each state in turn; the interleavings test drives those same steps.

| Action | Call |
| --- | --- |
| `stage` | `recordPendingInterest`, called by `stageForReview` once the entry is written |
| `settle` | `applyPendingLane` or `rejectPendingLane`: the resolution row of the decision ledger |
| `look` | `settledInterests`: the open interests with a resolution row |
| `claim` | `claimSettledInterest`: the rename of the file to a name with the time and a random part |
| `print` | the write of the hook's output |
| `finish` | `finishSettledInterest`: the deletion of the claim, after that of the earlier interests of its id, which no verdict can reach any more; the model follows one interest and holds none of those |
| `crash` | the end of the process at any point after `look` |
| `recover` | `recoverSettledClaims`: a claim older than `SETTLEMENT_CLAIM_MS` gets its open name back |
| `misjudge` | the same call while the holder still runs |
