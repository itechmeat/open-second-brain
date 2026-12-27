# Tasks for the rules light door

## 0. Base
- [x] 0.1 Save the load sets of every point and the traced routes and hooks of the base.

## 1. Change folder
- [x] 1.1 Proposal, design, tasks, spec, accepted loads and evidence; strict validation passes.
- [x] 1.2 The spec states a requirement with a scenario for every contract change: the door's inventory and
  the values that left it, the 18 groups and `storeSignal`, the opener's load shape, the load points, the
  route pins and the census rules.
- [x] 1.3 The design and the evidence state one set of figures, each read from a test or from the
  measuring command: the group inventory with the load set of each `route` line, the 79 new load points
  and the existing point `scoped-rules.ts`, and the route pins.
- [x] 1.4 The proposal names the capability `rule-lifecycle-module` as modified, and its delta modifies
  the requirement "The door is the only public entry".

## 2. Door and opener
- [x] 2.1 `src/core/rules/open.ts` with the 18 groups, `groups(...)` and the types.
- [x] 2.2 `src/core/rules/index.ts` holds the opener and the types only.
- [x] 2.3 The package manifest lists the opener, and the pack check passes.

## 3. Door tests
- [x] 3.1 The door test pins the opener, the types, each group's members and their identity.
- [x] 3.2 The load test pins the eager closure and the literal group imports.

## 4. Importers
- [x] 4.1 The 24 files that load the door take the groups they read.
- [x] 4.2 The contract tests and the replay adapters reach the door through the groups.
- [x] 4.3 No bound group is passed on whole: the `brain lessons` verbs bind `digests` and pass their
  synchronous block helpers a port of the three members they read, with no module-level copy, and
  `classifySession` binds the `capture` member it reads.

## 5. Censuses
- [x] 5.1 The census of durable writes follows rules handle members; its table is unchanged.
- [x] 5.2 The visibility census follows rules handle members; its population is unchanged.
- [x] 5.3 Both censuses read the opener forms through `tests/helpers/opener-forms.ts`: every form is
  followed or refused with the file and the line, each form has fixture cases in both census tests, and
  removing any one rule fails at least one case.

## 6. Pins and page
- [x] 6.1 The owned route pins are the measured figures.
- [x] 6.2 The module page states the door's shape.

## 7. Records and checks
- [x] 7.1 Boundaries, catalogue, package, surfaces and the stated test set pass; evidence written.

## 8. Archive
- [x] 8.1 Archive the change after `rule-lifecycle-door` is archived, so that the capability
  `rule-lifecycle-module` exists for the modified requirement. Done: archived with the other merged changes.
