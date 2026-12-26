# Generic (printout)

Use this target when your runtime is not in the per-runtime list
above. `o2b install --target generic` never edits any external
config; it prints the canonical MCP server payload and leaves the
operator to wire it into whatever the runtime expects.

## Print to stdout

With the registry package on a fresh machine, `o2b setup --target generic
--vault /path/to/vault --agent-name "<agent-name>" --timezone UTC --apply
--yes` configures the machine and the brain, prints the same entries and
exits `7`: merging them into your host is the step that remains. On a
machine that is already configured:

```bash
o2b install --target generic --apply --yes --out -
```

`--apply` runs the same consent gate as every install lane: an
interactive terminal is shown the payload and asked once, while a
non-interactive run (`--json`, CI, no TTY) refuses without `--yes`
(exit code 6) - see
[prerequisites.md](prerequisites.md#consent-before-apply).

Default format is JSON:

```json
{
  "mcpServers": {
    "open-second-brain": {
      "command": "o2b",
      "args": ["mcp", "--vault", "/path/to/vault"],
      "env": { "VAULT_AGENT_NAME": "...", "VAULT_TIMEZONE": "..." }
    },
    "open-second-brain-writer": {
      "command": "o2b",
      "args": ["mcp", "--writer-only", "--vault", "/path/to/vault"]
    }
  }
}
```

YAML is also available:

```bash
o2b install --target generic --apply --yes --out - --format yaml
```

## A host that may only read

```bash
o2b install --target generic --read-only --apply --yes --out -
```

This prints `open-second-brain` alone, started with `--read-only`, and no
writer entry: searches and reads are answered, a call that writes is refused.
What it does not stop:
[CLI reference](../docs/cli-reference.md#a-host-that-may-only-read).

## Write to a file

```bash
o2b install --target generic --apply --yes --out /path/to/snippet.json
```

A JSON file that is there keeps its other servers and settings. An
entry of ours that you changed, and a YAML file that holds anything
else, are replaced with `--force` only. What stood there goes into a
copy beside the file first, and the copy's path is printed.

The path is recorded in the sidecar manifest so `o2b install
--check --target generic` can confirm the file still exists.
`o2b uninstall --target generic --apply` will _not_ delete the
file — the consuming runtime may still depend on it. The
uninstall step prints the path so the operator can clean it up by
hand.

## Verify

```bash
o2b install --check --target generic
```

A successful check prints:

<!-- expected-output: o2b install --check --target generic -->

```text
o2b install --check
--------------------
  generic       ok                generic: payload written to $HOME/o2b-mcp.json (runtime wiring is operator-managed)
```

`$HOME/o2b-mcp.json` is whatever path `--out` was given. This block
is asserted against the adapter's real `verify()` output by
`tests/docs/install-verify-conformance.test.ts`, so it cannot drift
from the code.

## Notes

- Detection always reports `not-installed` (there is no canonical
  config to probe for this target).
- The `generic` target is the right escape hatch when a new
  runtime appears between Open Second Brain releases. Per-runtime adapters land
  in subsequent releases as needed.
