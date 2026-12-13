# Brainstorm

## Problem

Which kernel contracts can callers use now without depending on an unfinished storage or host split?

## Related work

The catalogue groups files by eventual subject. The boundary gate sees a declaration at a directory and checks every file below it. The relocation tool preserves existing imports. It can recognise a matching re-export by name and source, but cannot tell where a caller should obtain a vault or when it should sample time.

## Doubts

- A small door can conceal a reverse dependency elsewhere in the same directory.
- A defaulted function can still accept an empty argument list after its name appears in a new index.
- Comparing a shim with its target proves forwarding even when both give the wrong answer.
- A first baseline can record an accidental new importer alongside the old ones.

## Approaches considered

1. Declare the entire catalogue layer together. This couples the first doors to changes in configuration, identity, locking and consent.
2. Add indexes without declarations. This leaves the dependency direction and the public boundary unenforced.
3. Declare closed roots, preserve existing bindings for independent operations and give context-dependent operations distinct names. Compare the first recording with the original graph and use independent expected values for behaviour.

## Decision

Choose the third approach. The old entry paths can coexist with the new API while the type system makes the choice of context visible.

## Rejected

A mutable current context would allow one call to change the next. An adapter at a shim path would also lose the mechanical forwarding guarantee.
