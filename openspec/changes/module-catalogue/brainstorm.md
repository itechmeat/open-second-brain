# Brainstorm

## Problem

The conventions define modules, layers, tiers and declarations, and leave open which modules there will be. The catalogue must name them from the code as it is: about eighty units and two flat roots holding close to four hundred files. It must give a direction to every pair of planned modules that import each other, say which few modules owe tier 2 verification, and rank modules by how often their files change, so that work starts where change happens.

## Related work

The change `modularity-conventions` defines the vocabulary this change uses (unit, flat root, module, door, import edge, layer, tier, baseline) and the rule ids it cites. `docs/catalog/` is a different thing: it lists the product by feature and maps features to code paths; it does not look at imports. No other change in flight concerns module boundaries.

## Doubts

1. Whether the list can be derived from the code or is a matter of taste.
2. Whether a module may be planned from several units and from files of a flat root, given that a unit is never subdivided and a flat root is not a module.
3. Whether an acyclic dependency graph exists at all when almost every unit sits in one import cycle today.
4. Whether a ranking by change frequency is stable enough to steer work.
5. Whether a program can read the catalogue without a second file.
6. Whether code that only exists on the user's machine can be told from portable code before any module is declared.
7. Whether a rough scan is good enough to plan with, and what may rest on its numbers.

## Approaches considered

1. **One module per unit.** Nothing to decide, but about eighty modules, many of a few files, and the pairs of units that import each other heavily would each need an artificial lower module. The conventions say that the catalogue may plan one module from several units.
2. **One module per feature of the product.** The feature list has close to ninety entries and the features share the same mechanisms; cutting by feature gives pieces that all pull the same code.
3. **Modules by mechanism, derived from imports.** Start from the units. Join units that import each other and share a subject; keep apart units that share a name and no import. Give every module a place in one total order and a layer; a dependency is planned only on a module that is earlier in the order and permitted by the layer table. The graph is then acyclic by construction, and every existing import that points the other way is counted as an import against the plan. The count shows how far the tree is from the plan. It chooses between orders only when both are sound: a layer that fits what the module does and one subject per module come first, even when they raise the count.
4. **Markdown only.** One file, but the boundary check would parse tables, and the checks of this change (every unit owned once, every group matching a file, the order respected) would be done by eye.
5. **Data file only.** A program reads it, a person does not. The reasons for a direction and the hypotheses have no place in it.
6. **Markdown and a data file**, the Markdown for people and the reasons, the data file for the module list, and one comparison that proves they agree.
7. **Assign every flat-root file now.** Exact, but close to four hundred single decisions made long before the files are touched, most of which will be revisited. Naming groups by pattern, a name stem with a wildcard or a single file that anchors a subject, covers most of the files and most of their change.

## Decision

Approach 3 for the list, approach 6 for the form, groups by pattern for the flat roots. The catalogue fixes for each module its name (the path of its future root), layer, tier, the units that feed it whole, the flat-root groups that feed it, and the modules it may depend on. The order of the modules in the data file is the planned order. A measurement aid kept with this change (`measure.py`) derives the dependency lists from the code and checks the data file. It is an approximate scan and stays one: its numbers are estimates, no acceptance item depends on their equality with the import edges the conventions define, and the boundary check supersedes it. A starting list (`starting-catalogue.json`) is given and must be verified against the code, not taken on trust; every module whose composition or placement the imports do not settle is marked as a hypothesis with its evidence and its split condition.

Layers follow the conventions. A module that needs a child process, the process environment or the user's home directory by its nature is a host module; a portable module that does so today in a few files keeps its layer and the files are counted as host residue. The largest group of imports against the plan is portable code importing the machine configuration, so the catalogue prescribes the remedy and does not only count: a portable module receives what it needs in a narrow, read-only context type of its own, built by the entry units; it is never handed a general way to run a program, only a resolved result or an interface named for one subject; the configuration schema is portable and reading the file is host; state inside a vault is portable.

The mutual pairs are listed in full, because each is a decision; imports against the plan that have no counterpart are summed by target, because they are a list of work and not of decisions.

Tier 2 is decided by a criterion with three tests, not by a feeling of importance. The owner of a protocol that meets a test is tier 2 whatever its size; the cap of eight does not overrule the criterion.

The 80 percent line is an order of priority and not a limit: a module above it brings its prerequisites with it, because declaration is bottom-up.

A row has two kinds of dependency list. For a module that is not declared it is the planned set from the scan; for a declared module it is the declaration. Dependencies the plan intends and the code does not show are a third, separate list, so that a module nothing feeds yet can still name what it will import and who will import it.

The ranking counts file touches read from a release tag from a fixed instant in UTC, so that it can be reproduced after the default branch has moved, at any hour and in any time zone.

## Rejected

1. One module per unit: too many modules, and it does not resolve the mutual imports.
2. One module per feature: features are not boundaries of code.
3. Markdown only: not readable by a program, checks by eye.
4. Data file only: no place for reasons and hypotheses.
5. Assigning every flat-root file: premature and out of scope.
6. Free dependency lists without a total order: acyclicity would have to be proven instead of following from the form.
7. Shared server and transport code of the two entry units inside the machine module: it is a subject of its own with a lock and a control channel, so it is planned as a host module of its own.
8. The whole of diagnostics as a host module: it would lower the count of imports against the plan and exempt the checks of a vault from the context rules; only the installation checks move to a host module.
9. Tier 2 for every module that stores something: the cost of tier 2 is high and the conventions speak of "the few modules".
10. An exact parser inside the measurement aid: that is the boundary check, which is another change; a second parser here would be thrown away.
11. A limit at the 80 percent line that forbids work below it: it would forbid declaring a low-churn kernel module that a high-churn module depends on.
12. A general process runner handed to portable modules as context: it would leave them starting processes.
13. A sliding window ("the last 90 days") in the tracked document: the numbers could not be reproduced a week later.
