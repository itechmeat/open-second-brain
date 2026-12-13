# Independent review

Two independent reviews read the artifacts, one round each. Every figure that a disposition below depends on was measured with `scripts/boundaries/graph.ts`, the gate and the catalogue aid on a scratch copy of the tree with the design applied. Where the reviews disagreed, `design.md` ("Settled review points") gives the evidence.

## Findings

First review:

1. Load-point check cannot pass (blocker). Fixed in design, spec and tasks. The listing now records file sets, and a load point may gain only doors of declared modules and files of modules the declaration allows. The branch adds `src/core/paths/index.ts` and `context.ts` at nine load points and the door at one; `note-path.ts` was already loaded there, so the general rule replaces the proposed list of four files.
2. Moving `src/core/brain/handoff.ts` rewrites `boundaries/cycle-cuts.jsonl` (blocker). Fixed in proposal, design, spec and tasks. A third condition (the plan permits the import and no cut names the edge) keeps `handoff.ts` on its recorded edge; the figures become `source 11 29` and 118 recorded edges; the D1 control uses `src/cli/brain/verbs/import-session.ts`. The update does rewrite the cut line to target the door when the import moves.
3. The template omits convention gates (major). Fixed in design. Step 2 states R1 and when to declare in place; step 3 resolves incoming exceptions (M2), imports against the plan, and C1 to C3, S1, S2 and M3; step 5 covers every inner file or shim of a declared module (D1); step 8 yields to the conditions of step 7; step 9 follows the tier and the layer (T1 to T4).
4. A door-only test cannot reach the ledger bytes (major). Fixed in design, spec and tasks. Discovery is proved read-only on the vault folder and on the isolated state root that the preload sets. The deep comparison through `readSessionLedger` is not used, because that name leaves the door under second-review finding 5.
5. The unused-`allow` control can be masked by M1 (minor). Fixed in design and tasks: `["core/fs", "core/paths"]`, sorted. An unsorted list gives an M1 finding alone.
6. No failing control for `doc` (minor). Fixed in design and tasks: only the JSON copy changes, and both `check` and `doc` fail.
7. Scope: keep the pilot small, split the formats later. Accepted. The formats module needs a 39th module below composition and a relocation that R1 keeps apart. The next pull request claims the module's own flat-root files, so the claim step is tried on this module before a second one copies the template.

Second review:

8. Moving `handoff.ts` deletes a listed cut (blocker). Fixed with finding 2. The update rewrites the cut line instead of deleting it; the fix does not depend on which.
9. The door is itself a newly loaded file (blocker). Fixed with finding 1. Exempting doors alone is not enough: `src/core/paths/context.ts` is not a door and is newly loaded at nine load points.
10. "Graduated" is unreachable and incomplete (major). Fixed in design: four conditions, the complete catalogue row among them and test entries left to D5; every recorded importer names its disposition, and Decision 4 fills them in.
11. Order of claim and declaration, false `until` texts (major). Fixed in design and tasks. Step 2 sets the order; the `until` text follows the kind of owner, with a separate text for the declared owners `core/fs`, `core/paths` and `core/integrity`; Decision 2 states when an entry ends; step 3 handles imports against the plan.
12. The door exports names no importer can take (major). Fixed in design, spec and tasks, counting the new third condition as well: 17 values and 7 types instead of the proposed 21 and 7. The four further names are imported only by files planned into the module, by `src/core/runtime/host-facts.ts`, which the module reaches, and by `core/board`, whose edges are listed cuts and which Y1 forbids to import a host module.
13. Wrong reason for one door (minor). Fixed in design: the catalogue plans one row, a formats module is a catalogue change and a relocation (L4).
14. Wrong timing files (minor). Fixed in tasks: the per-run file under `.github/test-timings/<platform>/`, with the 5000 ms threshold on each platform.
15. The catalogue row loses 19 planned dependencies (minor). Fixed in design and tasks: the row keeps them in `intended`. The aid's `check` and `doc` pass with it, and the gate compares only `layer`, `tier` and `allow` of a declared row.
16. Position on scope: claim `src/core/brain/import-census.ts` and `src/core/brain/session-mining-ledger.ts` here. Rejected: R1 keeps a relocation out of a pull request with the time rewrites and a new door, the one R1 exception of the kernel doors has ended, and `session-mining-ledger.ts` imports two files planned for `core/store`. Taken as the next pull request, the review's own alternative.
17. Positions on the declared state, on the store dependence and on moving only eligible importers. Accepted; the last with one importer fewer.
18. Position on splitting the formats. Accepted for this pull request. Open question 3 is decided, with its date, before a second module copies the template.

## Verdict

Ready for implementation: yes
