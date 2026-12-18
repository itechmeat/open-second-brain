# Brainstorm

## Problem

Which promise can a caller rely on when opening a second store without leaving the process?

## Alternatives

1. Export every name used outside the current directory. That would freeze the meaning of preferences, settings and page moves alongside the shard grammar. A change to the board would then change storage.
2. Give a subdirectory of the current store its own declaration. L2 assigns the whole directory to one unit. A nested declaration cannot separate those subjects.
3. Declare the existing directory and list its other files in `exceptions`. M2 covers edges to undeclared files outside a module. It cannot exempt a module's own state, and a declaration would immediately record the existing deep imports.
4. Build a second reader and writer for new callers. The current compatibility suite could stay green while the new implementation diverged. A common protocol and tests that cross the old and new interfaces make this visible.

## Decision

Use a distinct unit for the planned engine. Keep the old paths as inputs to the transition. A compatibility call can supply values that a new caller must supply explicitly. It cannot make the engine discover them.

## Risks worth testing

A root-only cache looks correct with two different roots. Use the same root with different local state too. A cache keyed by store id looks correct until a store is copied. Use copies as well. A strictly increasing wall clock can hide a lost receive step. Hold it still and read a later stamp before answering.
