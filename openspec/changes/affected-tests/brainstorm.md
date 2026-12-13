# Selecting tests safely

## Problem

Open Second Brain runs thousands of tests for changes that affect only a few files. A document correction should run no tests. A source change should run the tests that can observe it. A daily complete run and a complete release gate provide independent protection.

## Evidence from the tree

- The boundary extractor exposes raw imports. Its filtered graph drops edges between importers outside `src/`. Selection needs the raw edges.
- The startup smoke child discovers source modules at runtime. A visible importer alone cannot identify every consumer.
- The common Bun preload reaches cleanup helpers and currently imports shared server setup eagerly. Shared mode belongs only to its MCP test population.
- The current common setup also imports heavyweight modules for three constants. Removing those imports reduces its closure.
- Even after that separation, the store and machine-state imports reach `src/core/store/seen-shards.ts`, which uses a literal `require` of `./local-lock.ts`.
- A read-only runtime import census of the current tree found 2,923 test files. Explicit closures of 2,392 files contain a loading form or computed import. Explicit closures of 2,555 contain a C3 process signal. Treating every syntactic occurrence as an unavoidable dependency on every change would exceed the real-tree acceptance limits.
- Tests inspect files under `openspec/`. Mixed document changes need to include those readers.
- The module boundary report exists before the baseline gate. The current tree has no boundary baseline data file. The future gate defines its exact paths.
- Python discovery and the live schema assertion currently run in static work. An isolated TypeScript test edit cannot change the live server.
- Release verification currently accepts check names or reruns on Linux. A successful subset cannot establish complete release coverage.

## Decision

Use a verified document exemption, runtime import reach and conservative per-test classification of indirect dependencies. Resolve exact loads and bound identifiable operations before assigning broad consumers. Preserve broad coverage whenever a narrower target cannot be established.

Handle common and shared preloads separately. Select boundary metadata consumers. Require actual affected decisions with bounded file counts on the repository tree.

Record what ran. Use the failed daily run itself as the only signal and investigate surviving failures with existing execution evidence and bounded file replay.

## Alternatives

- Directory maps omit cross-area imports.
- A global fallback for each open operation prevents meaningful selection.
- Counting every process import or literal loader in a transitive module closure as an arbitrary executable dependency prevents the required reduction on this tree.
- Timing thresholds can expand an otherwise valid selection because one platform has expensive process tests.
- Recomputing old selections loses the actual push ranges, rule versions and recovery decisions.
- Replaying every commit or publishing separate notifications adds cost without improving the required daily signal.
