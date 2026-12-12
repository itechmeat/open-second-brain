# Proposal

## Why

The source tree of Open Second Brain has grown without enforced boundaries: most directories under `src/core` and `src/core/brain` import each other's inner files, two directories hold several hundred files directly in their root, and nothing written down says what a module is, what it may import or how a file is relocated safely. Work on boundaries cannot start from habit. It needs one short, binding document that every later change (the module catalogue, the boundary check, each relocation) can cite by rule id.

## What Changes

1. A new tracked document, `docs/module-conventions.md`: the minimum binding version of the conventions of the code base, written in the "Convention over Configuration" style (the location and the name of a file say what it is; a declaration holds only what a path cannot say).
2. `docs/README.md` lists the document under "Contribute".
3. `docs/architecture.md` gains one pointer to it, with the sentence that tells the runtime layers of that page from the source layers of the new one.
4. `CLAUDE.md` gains a short "Module conventions" section that names the document and the rules that bind new code.

No source file, test, script, workflow or manifest changes. No behaviour changes. No version bump and no `CHANGELOG.md` entry: the document is for contributors and changes nothing a user can observe.

## Capabilities

### New Capabilities

- `modularity-conventions`: the tracked rules of how the source tree is divided into modules, what a module exposes and owes, how context and state are passed, and how files are relocated.

## Impact

1. Docs: `docs/module-conventions.md` (new), `docs/README.md`, `docs/architecture.md`, `CLAUDE.md`.
2. Code: none.
3. Tests: none added. `tests/docs/table-columns.test.ts` reads every Markdown file directly under `docs/`, so the tables of the new document must be well formed.
4. Risks: a document that states rules the code does not yet follow can be read as a description of today. The document opens with its status and with which rules bind which code. A second risk is over-specification before the first module exists: the document is the minimum, and is revised once after the first modules are declared.
5. Not in this change: the module catalogue (which modules exist, their layers, their allowed dependencies, their tiers), the automated boundary check and its baseline, the relocation tool, any door or declaration for an existing directory, any relocation.
