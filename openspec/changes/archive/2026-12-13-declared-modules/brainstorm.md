# Brainstorm

## Problem

Make the declaration of a module something a program holds true: the door is the only way in, `allow` is exactly what the module imports, the layers and the forbidden external targets hold, exceptions do not rot, and a shim is exactly the forwarding file rule R2 describes. It has to be proved before any real module exists, and it must leave the gate of the real tree untouched until one does.

## Related work

1. The change `boundaries-gate` gives the gate, the update, the base, the findings, the baseline format and `boundaries/recorded.txt`.
2. `buildGraph` already lists every `module.json` with its unit and whether it is placed in a unit root, marks a unit as declared, and offers a `visit` callback that hands every parsed file to a later check in the same parse.
3. `directionFaults` and `collectBreaches` already leave out the edge of a file named in `BoundaryPolicy.shims` and, for rule Y2, an edge whose two ends lie in declared units.
4. `docs/module-catalogue.json` holds the planned row of every module: layer, tier and `allow`.

## Doubts

1. Which breaches of a declared module may be tolerated at all. Rule B1 names exactly two recordings beyond the first baseline: edges from outside into a module at its declaration, and edges to a shim at its creation. Everything else about a declaration is either right or an error.
2. A file with `export *` is a shim only if something says so. Deciding it from the statements alone would turn every old `export *` into a malformed shim.
3. Rule R2 needs the tree before the change: a shim may appear only where a source file was. The base of the gate gives the path list and single files of that tree.
4. B1 says an import rewritten from a shim to its target is the same edge, and that entries follow a file that moved and left a shim. The successor relation of the gate needs both paths and the R3 rewrite to an existing door.
5. The moment of a recording must not be repeatable: a module that is undeclared and declared again would record afresh.
6. Whether the default export line of a shim can be checked. It can: the syntax distinguishes a run-time default from a type-only export.
7. Reachability for `forbidExternal` crosses module borders and files in no module; the cost is one traversal per module that declares the field.
8. A declared unit that the catalogue calls host while its declaration says domain, or the reverse.

## Approaches considered

1. **Make every rule of a declared module baselinable.** Rejected: the conventions give a Static rule exactly two forms of exception, and a declaration with recorded faults is not a declaration.
2. **Hard findings for everything except the two recordings of B1.** Chosen. A finding of a rule that has no recording is of the class `forbidden` and can only be repaired in the code or the declaration.
3. **Recognise a shim by its statements.** Rejected for doubt 2. A shim is a file whose first line starts with the marker comment; a file with the marker that is not in the exact form is an error.
4. **Recording moments as lines of `boundaries/recorded.txt`**, `module <name>` and `shim <path>`, as the gate does for rules. The update records while the line is absent; the comparison with the base refuses an entry whose line the base has. Chosen.
5. **Checking on the base tree that a recorded edge existed there.** It needs the graph of the base. Rejected as out of proportion; the limit is stated as a risk.
6. **A separate command for declared modules.** Rejected: one gate, one CI step.

## Decision

The gate reads the declarations, gathers the facts of doors and shims in the parse it already does, and adds findings of the class `forbidden` for every rule of a declared module that has no recording, and of the classes of the gate for the two that have one. Shims are recognised by their marker line, validated, checked against the base, and given to the existing policy so that the exemptions apply. Two new kinds of line in `boundaries/recorded.txt` mark the two recording moments. A declared unit is host or portable by its declared layer, and its declaration must equal its catalogue row. Proof is by fixture trees; the real tree holds no declaration.

## Rejected

1. Baseline entries for malformed declarations, doors or shims.
2. Shim recognition without a marker.
3. Building the graph of the base tree.
4. Declaring a real module in this pull request.
5. A second gate command or CI step.
6. A line in `CHANGELOG.md`: nothing a user can observe changes.
