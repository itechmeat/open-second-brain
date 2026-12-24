# CLAUDE.md

Guidance for agents working in this repository.

## Versioning

`package.json` `version` is the single source of truth. The version is
mirrored into several manifests (`plugin.yaml`, `plugins/hermes/plugin.yaml`,
`.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`,
`plugins/codex/.codex-plugin/plugin.json`, `openclaw.plugin.json`),
`pyproject.toml` and `uv.lock`.

Never hand-edit the version in those mirrored files. To bump the version,
edit `package.json` only, then propagate with:

```
bun run scripts/sync-version.ts
```

CI gates on `bun run scripts/sync-version.ts --check` (the `validate` job,
step "Verify manifest version sync"). Hand-editing one file leaves the
others drifted and fails that gate before any other check runs. Run the
`--check` form locally before pushing a version change.

### WHEN to bump: inside the feature PR, before the first push

The version bump is part of the change itself, NOT a separate later step.
Bump `package.json` (and run `sync-version.ts`) on the feature branch and
include it in the SAME pull request as the feature, before you push. Every
release-bearing squash commit on `main` carries its version in the title -
e.g. `feat: … (v1.5.0) (#NN)` - because the bump rode in with the feature.

Concretely, for any feature/fix PR that ships a release:

1. Add the `CHANGELOG.md` entry under the new `## [X.Y.Z] - <date>` heading
   AND its `[X.Y.Z]: …/compare/…` link-reference at the bottom of the file.
2. Bump `package.json` to `X.Y.Z` and run `bun run scripts/sync-version.ts`.
3. Commit both, then push the branch and open the PR.

Do this even though `main` is protected (direct pushes are rejected; all
changes go through a PR) - which is exactly why the bump cannot be a
post-merge step: a forgotten bump means `package.json` and the `CHANGELOG`
heading disagree on `main` and a second PR is needed to reconcile them.

This OVERRIDES the generic `feature-release-playbook` default ("do not bump
version mid-PR; bump once in the release phase"). That default assumes a
maintainer can push the bump straight to `main` at release time; this repo
cannot, so the bump belongs in the feature PR. The GitHub release
(`gh release create vX.Y.Z`) is published AFTER that PR merges and only tags
the already-bumped commit - it never changes the version.

## Codex plugin mirrors

Codex installs the plugin from `./plugins/codex` only, and its cache copy
drops symlinks. So `plugins/codex/skills/` is a real, byte-identical copy of
`skills/`, `LICENSE`, `README.md`, `SECURITY.md` and `.codexignore` in
`plugins/codex/` are real copies generated from the repository root, and `plugins/codex/hooks/hooks.json` is generated from
`hooks/hooks.json` (SessionEnd timeouts capped at Codex's 3 s limit, the
other timeouts raised to 30 s, and a `commandWindows` PowerShell form added
to every hook). Every hook command must
end in the `o2b-hook <name>` fallback, or the sync refuses it. Never
edit the copies and never turn them back into symlinks. After changing a
skill or `hooks/hooks.json`, run:

```
bun run sync-plugin-mirrors
```

CI gates on `bun run sync-plugin-mirrors:check` (the `validate` and
`windows` jobs), and the pre-commit hook runs the same check.

## Feature catalog

`docs/catalog/` describes the product by feature: one hand-edited JSON
file per area (`docs/catalog/<area>.json`, contract
`docs/catalog/feature-catalog.schema.json`) and a generated `INDEX.md`. Every
coverable CLI verb, MCP tool, hook script and skill belongs to exactly
one feature, every declared setting to at least one, and every MCP tool
is named in backticks in `docs/mcp.md`. A command with subcommands that
also runs by itself carries `runnable` in `src/cli/command-manifest.ts`
(`tests/cli/manifest-runnable.test.ts` holds it to what the command does).
After adding, renaming or removing any of them, or after editing an area
file, run:

```
bun run catalog:build
bun run catalog:check
```

CI gates on `bun run catalog:check` (the `validate` job), and the
pre-commit hook runs the same check. Never hand-edit `INDEX.md`; it
stays within 22000 bytes. The catalog and its schema are repository
documentation under `docs/`, which the npm package does not ship.
`docs/catalog/README.md` holds the field and slug rules.

## Command and tool registrations

Each planned module of `docs/module-catalogue.json` that contributes
commands or MCP tools registers them in its own file:
`src/cli/registrations/core/<module>.ts` and
`src/mcp/registrations/core/<module>.ts` (`cli.ts` and `mcp.ts` for the
entry units themselves). A command registration names its parent path
and its zero-based position among the parent's siblings; a tool
registration names the tool (`tool:`), the array that holds its
definition, its position in the complete table and its membership of
`BRAIN_TOOLS`, the writer set and the profile windows. Positions decide
every order, never the order of files or imports. A new command or tool
at the end of its sequence touches its owner's file only; one placed
between two siblings also raises by one the positions after it in that
sequence, in their owners' files. `owners.ts` lists the owner files and
`compose.ts` builds the manifest, the table and the profiles; neither
holds a list of items. The five inline tool definitions stay in
`src/mcp/tools.ts`, and no file under `src/mcp/registrations/` declares
a `name:`. `tests/contract/registration-per-domain.test.ts` covers the
composers; the surface snapshots below hold the result.

## CLI surface snapshot

`tests/contract/snapshots/cli-surface.txt` records the whole command
surface (every command and subcommand in manifest order, its summary,
its flags and their types), and `cli-help.txt` and `cli-usage.txt` beside
it record what the help renderers return for `o2b help` and for the short
usage. `tests/contract/cli-surface.test.ts` fails on any difference from
what `src/cli/command-manifest.ts` and `src/cli/help-render.ts` produce.
After an intended change to the command surface, run:

```
bun run scripts/cli-surface.ts
```

and commit the changed snapshot files in the same pull request. Never
edit them by hand. A snapshot diff that was not intended is a change of
the surface to undo, not a file to regenerate.

## Module conventions

[docs/module-conventions.md](docs/module-conventions.md) binds every
declared module (a directory with a `module.json`) in full. What any change
adds is bound by B1 (no breach that is not recorded in the baseline), L1
(no new `require()` or other loading form), L4 (no new file directly in
`src/core` or `src/core/brain`), L5 (`src/` holds only what is published,
no tests), D2 (no new `export *`), Y2 (`src/core` imports no entry unit,
and no entry unit imports another), R1 to R5 (every relocation), and C2
and C3 (no process state, no child process) for code under `src/core` that
is not host code. Which code is host code follows from the layers in
`docs/module-catalogue.json`. Existing breaches are tolerated and not
rewritten merely to conform. After the end of the planned work, old
code moves only as the section "After the plan" of
[docs/module-graduation.md](docs/module-graduation.md) allows.

The baseline of B1 is `boundaries/`: one file per unit under
`boundaries/baseline/`, one entry per line, and `boundaries/recorded.txt`.
It only loses entries. Never add or edit a line by hand: a new breach is
removed from the code, not recorded. After removing a breach, or moving a
file that has entries, run:

```
bun run boundaries:update -- --base origin/main
bun run boundaries:check -- --base origin/main
```

A merge conflict in a file under `boundaries/` is resolved by deleting the
marker lines, keeping the lines of both sides, and running the same two
commands. CI gates on `bun run boundaries:check` against the first parent
(the `validate` job), and the pre-commit hook runs it against `HEAD`.
`bun run boundaries:report` prints the progress numbers.

What the commands, the tool servers, the OpenClaw plugin and the hooks take
from undeclared files under `src/core` is listed in
`boundaries/callers/<caller>.txt`, one path per line, and the lists only
shrink (rule D7; the lines `callers flat-roots` and `callers units` of
`boundaries/recorded.txt` stay). A new import of a file its list lacks goes
to the door of the owner, which the finding names. After a listed file moved
or was cut, run the update: the line follows the names the file declares.
Rename a name in another change than the one that moves it.

A `module.json` and a relocation shim are checked by the same gate. A
finding marked `forbidden` cannot be recorded: repair the code, the
declaration or the catalogue row. The pull request that declares a module
or leaves a shim runs `bun run boundaries:update -- --base origin/main`
once, which records the imports that already reach past the door or point
at the shim; no later change can add to them. For a command, a tool or a
hook a declaration records only what the same file took before; a new
import of an inner file is refused, and a caller file is not moved or
renamed in the change that declares the module.

`boundaries/cycle-cuts.jsonl` lists the imports to remove so that the
cycles end: imports against the order of `docs/module-catalogue.json`
inside a cycle of planned modules, and dynamic imports without a value kind
inside a run-time cycle of files. Type-only edges never qualify at file
level. Run `bun run boundaries:update -- --base origin/main` to remove
obsolete lines and transfer entries after moves.
`bun run boundaries:cycles` prints the members of every cycle and the
proposed cuts; a proposal that is not listed is reported and not gated.

A relocation is carried out with `bun scripts/relocate.ts`. A direct
relocation, the procedure of rule R3, runs in three commands on a JSON
move plan: `derive --rules <rules.json> --out <plan.json>` computes the
plan from the rules file and the module catalogue (`--check <plan.json>`
exits 1 when a committed plan differs from a fresh derivation), `direct
--plan <plan.json> --dry-run` previews the whole move and writes
nothing, and `direct --plan <plan.json>` applies it with no shim: every
importer rewritten to the final path, the old paths gone. `verify
--plan <plan.json> --base <ref> --report <file>` then proves against
the base that every changed file is explained by the plan. The report
of `direct` lists the regeneration commands in order; run them
afterwards and edit no generated file by hand:
`bun run fmt`, `bun run boundaries:update -- --base origin/main --plan
<plan.json>`, `bun run boundaries:check -- --base origin/main --plan
<plan.json>`, `bun run boundaries:catalogue`, `bun run catalog:build`,
`bun run scripts/pack-manifest.ts --write`, and
`bunx bun@1.4.4 run build:openclaw` when an endpoint is reachable from
`src/openclaw/index.ts`. The gate and the load comparison take the
same plan: `bun run boundaries:measure -- --compare <dir> --plan
<plan.json> --exact` holds a relocation to equality of load sets. The
three commands of the shim procedure, `move`, `rewrite` and `remove`
(with `check` previewing `move`), stay for the shims that exist and
for a stated exception under R3; `move` and `rewrite` may share a pull
request and `remove` never shares one with `move`.

A `doors` run of the same tool needs no plan:
`bun scripts/relocate.ts doors [--from <path>]... [--within <path>]...`
retargets each statement whose door can serve it to that door and
keeps every other statement with the first reason that applies (a
test edge to an inner file, a form the door cannot serve, a
declaration that would have to change, a direction fault, a withheld
name, a change of what loads, or a cycle), and it verifies the
combined result before writing anything. Every run of the sweep
names its scope with `--from`, one path per scope entry, so a
candidate outside the scope stays untouched. The command removes
nothing: drained shims go through `remove` with a plan, and a
drained forwarder is deleted separately. A change that removes a
registered path also deletes its row of
`docs/modules/forwarding-paths.md`; the test of that register fails
for a retained path of the archived scope list that has no row.

With `--by-load-points` the same command follows each name to its
declaration and judges the whole rewrite by what every load point
loads. The home of a name is the door that exports the same binding, or
the declaring file when no declared module holds it; a statement whose
names have several homes is split. A statement that would make one load
point gain a file, or lose a file with a top-level effect or a package,
is kept as `load` with the point and the file named; one that would make
a point run two files in another order is kept as `order`; one that
would take a name past a file a test mocks is kept as `mock`. Load
points are the entries, the hooks, every target of an import on demand,
and each test, helper and script by itself. Two files may change places
only when neither writes what the other reads or writes; the classes of
code that write nothing are listed by name in
`scripts/relocation/load-effects.ts`, and
`tests/scripts/relocation-load-effects.test.ts` holds them and the facts
of this repository they rest on. The run also keeps `allow`,
`exceptions`, the catalogue rows and their page exact, those of modules
without a declaration included; the formatting, the boundary records
and the OpenClaw bundle are regenerated afterwards with the commands
the report lists in order. A file that only reads counts as an effect
when an import on demand can load it later. Every target is checked
before the first write; a write that fails names the files already written and the way
back, and a repeated run finishes an interrupted one, its lists
included.

`bun scripts/relocate.ts verify-doors --base <ref> --scope <file>
[--report <file>]` proves such a rewrite against its base. It shares no
rule with `doors` except the reading of one file (`load-facts.ts`,
`load-effects.ts`, `load-starts.ts` and `value-uses.ts`), so a fault
there would pass both. It exits 1 with the file and the reason when code
changed besides import and export statements (a comment inside one
included), when a name ends at another declaration,
changes between value and type (a door that forwards it as a type
included) or loses an import attribute, when a load point gains a file,
loses an effect or a package or runs two files in another order, when a
run-time cycle of files is new, when a name leaves or meets a mocked
file or nothing loads a mocked file any more, and when a list of a
`module.json` or of the catalogue does not follow from the imports. The
scope file holds one path per line; blank lines and lines
that start with `#` do not count. Its paths prove nothing: they must
exist in the base, and the report names each that still has importers.
The scope file and `boundaries/` are outside the comparison, and the
report lists each of them that changed. An empty output is no pass, only
the exit code 0 is. Run it before the OpenClaw bundle is rebuilt: a
changed bundle is a finding.

Two imports on demand that are under way at once (`Promise.all`, two
that are begun and awaited later, the groups of a light door) run their
files in either order, whichever graph is read first. A pair whose order
comes to matter only through the rewrite is kept by `doors` and is an
`order` finding of `verify-doors`. A pair whose order mattered in the
base too, and whose graphs changed, is not decided by any import:
`verify-doors` lists it as a note that starts with `not decided by the
imports` and still exits 0, and `doors` keeps nothing for it. Read those
notes: a shorter way to a file can turn the order that was met so far.
Neither command follows an import that outlives the function that began
it, a function that is only known as a value, or two requests of one
process at the same time; a call beside an import in one `Promise.all`
that cannot be followed is listed as well.

## Verification

[docs/verification.md](docs/verification.md) holds the rules of protocol
verification for modules of tier 2: what a model covers, when a property
is accepted, the result words `PASS`, `FAIL` and `INCONCLUSIVE`, and the
changes that weaken a check and are stated as contract changes. Each
protocol has a folder `verification/<protocol>/` whose `checks.json`
lists its checks; every invariant has a negative control and a witness
at its own bound. Run them with:

```
bun run verify:models
```

On Linux, `verification-plan` lists the protocol folders,
`verification-protocol` checks each in its own leg,
`verify-self-test` runs `bun run verify:models --self-test`, which
proves the runner can fail, and the aggregate `verification` reports
the result of the three. The
checker needs Java 17 or newer and downloads Apalache into `QUINT_HOME`
on first use; the runner's own tests use a stand-in checker and run in
the test shards whenever the test selection reaches them.

## Hermes plugin schemas

`plugins/hermes/_schemas.py` vendors the name, description and input
schema of every curated Hermes memory tool, and
`tests/python/test_static_schemas.py` compares them with a live
`o2b mcp` `tools/list`. So a change to the description or input schema
of any tool in `MEMORY_TOOLS` (`plugins/hermes/provider.py`) re-vendors
that file in the same change. Run the Python plugin tests the way CI
does, with this checkout's own `scripts/` first on `PATH`:

```
PATH="$PWD/scripts:$PATH" python -m unittest discover -s tests/python -v
```

Without that `PATH` entry the anti-drift test starts whichever `o2b` the
shell finds first. In a linked worktree that is usually the main
checkout's launcher, so the test compares the vendored copies with the
server on `main`, not the branch, and passes on a branch that changed a
schema. It skips itself when no `o2b` is found at all.

To re-vendor, take the projection of the curated tools from that live
`tools/list` (the test's `_live_memory_tool_projection` returns it), keep
the tools in the file's existing order, and write the tuple with
`pprint.pformat(..., indent=4, width=96, sort_dicts=False)`, the layout
the file already has, so the diff shows only what the server changed.

CI gates on the Python plugin tests (the `validate` job and the first
`windows` shard), and both also fail when the anti-drift test skips
itself. Neither git hook runs them.

## MCP surface snapshot

`tests/contract/snapshots/mcp-tools.txt` records the `tools/list` answer
of the default MCP server (every tool in order with its description and
schemas), `mcp-profiles.txt` records which tools each named tool profile
lists, hides and withholds, `mcp-registry-meta.txt` records the `kind`,
`previewBudget` and `hidden` mark of every tool, and `mcp-resources.txt`
records the resource lists. `tests/contract/mcp-surface.test.ts` fails on
any difference from what the code produces. After an intended change to a
tool definition, a profile or a resource descriptor, run:

```
bun run scripts/mcp-surface.ts
```

and commit the changed snapshot files in the same pull request. Never
edit them by hand. A snapshot diff that was not intended is a change of the
surface to undo, not a file to regenerate. A tool of `MEMORY_TOOLS` is
re-vendored for Hermes as well (the section above).

## Windows test shards

The Windows CI job splits the suite into ten shards and the Linux job
(`validate-tests`, with `validate` the one check over them and the
static job) into four. Both cut by the staged map of their platform:
`bun scripts/test-timings.ts stage --platform <windows|linux> --out <file>`
replays the run files under `.github/test-timings/<platform>/` in
increasing run ID order over the starting map
`.github/<platform>-test-timings.json` and keeps the tests git tracks.
The selector cuts an affected plan's slices from the same bytes, and Bun
only ever writes a temporary copy. A test file the staged map does not
list weighs the median. Never edit the starting maps or a run file by
hand; prefer several files of one table, sharing a fixture module, over
one file that runs for minutes.

`.github/scripts/<platform>-timings.sh <run-id>` folds one CI run into
`.github/test-timings/<platform>/<run-id>.json`, a new file of its own,
so independent folds never touch the same lines; commit that file.
Without a run id both scripts read the latest green scheduled complete
run on `main`. A pull request that adds a test file taking more than
5000 ms on a platform (exactly 5000 ms does not count) folds its own CI
run once for that platform; each platform is judged on its own
measurements.

## Test selection

CI runs one verified plan per run (`scripts/test-selection.ts`): `none`
for eligible documents alone, `affected` for the tests that reach the
changed source, tests or helpers (imports, exact loads, proven launches
and repository reads), and `full` whenever coverage cannot be
established. Static checks run on every head. A pull request with the
`full-suite` label, a schedule and a manual dispatch run everything,
and a release builds only after a trusted `full-suite` pass on its
commit. To see what a range selects locally, on a clean checkout of the
head:

```
bun scripts/test-selection.ts select --base <sha> --head <sha> --out plan.json
```

The selector reads code, so code shapes decide how far a change reaches.
A test or helper that launches a command it cannot prove, or reads a
repository path it builds from runtime values, is selected for every
change of its kind; prefer fixed paths and proven entry files. What sits
behind `if (import.meta.main)` counts only where the module is started, an
`-e` text that names nothing but timers and its own process reaches no
file, and a computed `import()` below a fixed folder reaches that folder.
A door test builds its compiler program with
`tests/helpers/source-program.ts`, which reads `src/` and not the whole
tree. Fixtures,
snapshots, child entry scripts, the common preload (`tests/setup.ts` and
its imports) and anything outside `src/` and `tests/` run everything,
except boundary metadata: a `module.json`, `docs/module-catalogue.json`,
`boundaries/recorded.txt`, the unit files under `boundaries/baseline/` and
the lists under `boundaries/callers/` select the boundary tooling's tests
and the repository readers.
The common preload stays small: the shared MCP mode lives in
`tests/helpers/shared-mode-preload.ts`, which only the shared row of
`scripts/test-mcp-modes.ts` loads. A change to the selection rules bumps
`SELECTOR_VERSION` in `scripts/test-selection/plan.ts`, and
`tests/scripts/test-selection-real.test.ts` must keep its real-tree
cases inside their bounds.

## Languages

Open Second Brain knows two languages: English, the language of every
fixed word it writes, and the user's language, whatever the user writes
to the agent in, which the product never names. Nothing in the
repository ties it to any other language: no source file, comment,
test, fixture, document, spec, catalog text, skill, commit subject or
pull request text names another language or script, holds a letter of
another script, or uses a language tag other than `en` as an example
(`fr` in tests). Replacing one language by several is the same fault:
neutral means no language at all.

- Literal text is English. A test that needs text that is not English
  (bytes beyond ASCII, an accented capital) uses French, in natural
  sentences, and no other language, Latin-script ones included.
- A test that needs a property French does not have (a letter outside
  the Latin script, a caseless letter, a combining mark that survives
  composition, a letter of two UTF-16 units, a right-to-left letter, a
  sentence end beyond ASCII, ideographs) builds its input from Unicode
  properties through `tests/helpers/unicode-samples.ts`, says the
  property in its title, and computes its expectations from the built
  input. Where a product rule keys on a region of the code space, the
  test picks that region by number; it never names the script.
- Product code reads text by Unicode property (`\p{L}`, `\p{M}`,
  `\p{Sentence_Terminal}`, `\p{Ideographic}`, `\p{Bidi_Control}`,
  `Intl.Segmenter` with no locale), never by a list of one script's
  letters or punctuation or of one language's words. A product table no
  property can replace stays on the guard's allowed list, with its
  reason, until the owner decides.
- `tests/core/no-named-language.test.ts` enforces all of this over every
  tracked file and fails closed; it holds the names and tags it looks for
  as digests, so it names none. Only dated plans and brainstorm records
  of released work sit on its history list, and only the released
  sections of `CHANGELOG.md` and the archived change documents are out
  of scope. `tests/core/english-only.test.ts` keeps every literal letter
  beyond ASCII out of the shipped source.

## Stored data baseline

Three kinds of recorded file pin what the product writes and declares:
the golden store `tests/contract/snapshots/store-golden.txt` (every file
of a store and its view folder, as a fixed scenario writes them), the
plugin surface `tests/contract/snapshots/plugin-surface.txt` (hooks, skill
headers, manifests, the curated Hermes tool list), and the vaults four
released versions wrote, `tests/fixtures/released-stores/<version>.txt`.
Their update commands are `bun run scripts/store-golden.ts`,
`bun run scripts/plugin-surface.ts` and
`bun run scripts/released-store-fixture.ts <version>`. A change that
alters what the product writes, a recorded manifest field, a hook
definition or a skill header runs the matching command and commits the
changed file. A released fixture is never rebuilt to make a test pass.
The tests under `tests/contract/` are the gate, with no CI step and no
hook of their own.

## Git hooks

Run `bun run hooks:install` once in a new checkout to enable the local pre-commit hook.
