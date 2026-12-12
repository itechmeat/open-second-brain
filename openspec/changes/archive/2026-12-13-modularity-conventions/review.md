# Independent review

## Findings

Two rounds, all findings fixed in the artifacts.

First round:

1. design, spec: the process-state rule bound all new code under `src/core`, where host code also lives; and top directories were given directions while named directories were banned. Fixed: the rule binds new portable code only, host kinds are named as excluded, and the top-directory rules are carved out of the ban. No new top directory.
2. design: "process helpers" sat in the kernel, which may not start processes. Fixed: the kernel holds platform helpers that obey the context rules; helpers that start processes are host.
3. design: the door rule left type-only imports of inner files open. Fixed: no outside import of any other file, by value, type or dynamically, with two named exceptions.
4. design: imports of undeclared code and shims inside declared modules were undefined. Fixed: declaration is bottom-up, a temporary import is a listed exception with a removal condition, and a shim is exempt from the dependency and layer rules while it exists.
5. design: the relocation rule claimed that history follows a move beside a shim and asked for dynamic imports to be rewritten in the first step. Fixed: the claim is dropped, dynamic importers move in the second step, and entry points under `bin/`, `scripts/`, `hooks/` and `plugins/` are named.
6. design: the unit mapping matched `src/core/brain` itself and did not cover new top directories. Fixed.
7. design: "export declarations" allowed local declarations in a door, and the ban on default exports met framework entry points. Fixed: re-export declarations only; such an entry lives in a dedicated entry file.
8. design: forbidden outside imports and dynamic imports were underspecified. Fixed: sorted and unique, transitive over the run-time closure, `node:` and bare forms with subpaths, type-only imports excluded; dynamic imports in declared modules take a string literal.
9. design: Bun process and spawn calls were missing, and the state rules had no layer scope. Fixed: the calls are named, host and composition may read process state, and the state rules bind portable modules.
10. design: tier 0 seemed to lack a declaration, the contract page repeated dependencies, the two-vault test was too broad. Fixed.
11. design, spec: `types.ts` as a second entry. Fixed: removed; types go through the door.
12. design, spec, tasks: forty-eight rules. Fixed: thirty numbered rules, each marked static or review; guidance is unnumbered; tier 2 is a placeholder.
13. tasks: lines that were not about the change, and a literal exclamation mark. Fixed.
14. spec: layer name "domains". Fixed: "domain".
15. design: the contributor guide was asked for a path, the spec for a link. Fixed: a Markdown link.
16. design: a "three-line" sample for a two-line shim. Fixed.
17. design: vocabulary, the wording of what `src/` holds, sort order, the size of a contract page, the place of the `node:fs` sentence. Fixed.

Second round:

1. design, spec: declaring a module made every existing outside import of its inner files illegal. Fixed: existing edges are recorded in a baseline and tolerated; new ones are forbidden.
2. design, spec: no way to finish declaring units that import each other. Fixed: the transition is spelled out; declaration is bottom-up except for listed temporary dependencies, and a cyclic group may stay partly undeclared.
3. design: importers of a shim inside a module were in breach during the first relocation step. Fixed: an import of a shim keeps the status it had, and new importers stay forbidden.
4. design, spec: reachability of forbidden external targets followed declarations, not code. Fixed: it follows resolved run-time edges through any source file and stops at external targets; an unresolved dynamic edge is an error.
5. design: the `exceptions` field was loosely defined. Fixed: exact file paths, sorted and unique, with errors for unused entries and for entries naming a declared module.
6. design: "new" could not be decided from one tree. Fixed: Static means decidable from the tree and the baseline, and from the tree before and after a change where a rule speaks of what a change adds; a Static rule has exactly two recorded forms of exception.
7. design: whether undeclared code is host code is a judgment. Fixed: that classification is a review decision, and the named uses are checked once it is known; the full host definition is referenced.
8. design: several Static rules held parts a program cannot decide. Fixed: each keeps its decidable predicate, and the rest is a marked review part; the forbidden uses are listed by syntactic form.
9. design, spec: no common definition of an import. Fixed: "import edge" is defined once with its forms and kinds; other loading forms are not used under `src/`.
10. design: `allow` and external matching were imprecise. Fixed: `allow` is the exact set of other modules imported; matching is by whole path component for built-ins, packages and paths outside `src/`.
11. design, spec: a declaration could sit in any directory, and files directly in `src/` had no unit. Fixed: declarations only at unit roots that are not flat roots, a missing door is an error, no file directly in `src/`, and a unit is never subdivided into modules.
12. design, spec: the top-directory directions covered undeclared code only. Fixed: they hold for every edge with an end outside a declared module, exceptions included, and for future entry units.
13. design: a relocation was allowed to change only paths, yet needed more. Fixed: the permitted mechanical changes are enumerated, and every step leaves declarations valid.
14. design, spec: forwarding exports does not preserve every behaviour. Fixed: doors and entry points are excluded from the shim procedure and moved in one change.
15. design: a file could gain exemptions by looking like a shim. Fixed: exact marker line, one existing target that is not a shim, and a shim only where a file was before.
16. design, spec: a door could forward other modules or packages. Fixed: door targets are files of the same module that are not shims.
17. design, spec: no rule for a disagreement between the catalogue and a declaration. Fixed: the catalogue plans, a valid declaration is what is enforced, and the two agree for a declared module; `tier` is always written.
18. design, spec: handle isolation was stated too broadly, and the two-vault test lacked its tiers in the spec. Fixed.
19. design: the wording rules omitted commit hashes and named one file. Fixed: they cover all four edited files.

The rule count is thirty-one (one rule added for the baseline) and the document limit is 400 lines.

## Verdict

Ready for implementation: yes
