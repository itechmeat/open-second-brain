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

## Windows test shards

The Windows CI job splits the suite into ten shards by
`.github/windows-test-timings.json`. A test file that file does not list
weighs the median, and shards are contiguous runs of sorted paths, so a
pull request that adds slow test files (more than a few seconds each on
Windows) folds its own CI run into the file with
`.github/scripts/windows-timings.sh <run-id>` and commits the result.
Prefer several files of one table, sharing a fixture module, over one
file that runs for minutes.

The Linux suite runs the same way in four shards (`validate-tests`), cut
by `.github/linux-test-timings.json`; `validate` is the one check over
them and the static job. When the shards' summary lines in a run drift
apart, fold that run in with `.github/scripts/linux-timings.sh <run-id>`.

## Git hooks

Run `bun run hooks:install` once in a new checkout to enable the local pre-commit hook.
