# Aider

Aider has no native MCP client at the time this file was written.
`o2b install --target aider --apply` instead writes a marker-fenced
managed block into `~/.aider.conf.yml` that points at a generated
context file under the vault. Aider auto-includes that file as
read-only context on every chat turn.

## Install

On a fresh machine with the registry package, one command configures
the machine and the brain, runs this install and verifies it (see
[`install.md`](../install.md#install-from-the-registry)):

```bash
o2b setup --target aider --vault /path/to/vault --agent-name "<agent-name>" --timezone UTC --apply --yes
```

On a machine that is already configured, the adapter alone:

```bash
o2b install --target aider --apply --yes
```

The command:

1. Renders `templates/install/aider-context.md.tmpl` to
   `<vault>/.open-second-brain/aider-context.md` with the current
   `@agent_name` and vault path substituted in.
2. Appends a managed block to `~/.aider.conf.yml` under `read:`
   listing the generated file.

The block is fenced by
`# >>> open-second-brain managed >>>` /
`# <<< open-second-brain managed <<<`. Anything outside those
markers is preserved byte-for-byte.

When a link leads the context file into a version control or key folder of the
vault, such as `.git`, the command writes nothing there and says so;
`o2b aider wrap` does the same, and `o2b uninstall` leaves such a file.
`--read-only` does not apply to Aider, which has no server entry, and exits `2`.

## Verify

```bash
o2b install --check --target aider
```

Confirms both the managed block and the sidecar context file are
on disk.

A successful check prints:

<!-- expected-output: o2b install --check --target aider -->

```text
o2b install --check
--------------------
  aider         ok                $HOME/.aider.conf.yml: managed block present; sidecar ok
```

`$HOME` stands in for your home directory. This block is asserted
against the adapter's real `verify()` output by
`tests/docs/install-verify-conformance.test.ts`, so it cannot drift
from the code.

## Uninstall

```bash
o2b uninstall --target aider --apply
```

Removes the managed block plus the generated context file. Your
own `~/.aider.conf.yml` content above and below the block stays.

## Notes

- `OPEN_SECOND_BRAIN_SESSION_ROLE=child`, which declares a session that works
  for another one (`aider --message`), changes nothing in what Aider shows the
  session: it runs no hook and no server of Open Second Brain. It holds for the
  commands: a write of the pulse board from such a session is refused. See
  [Sessions that work for another session](../docs/how-it-works.md#sessions-that-work-for-another-session).
- If you also set a project-local `read:` list elsewhere in
  `~/.aider.conf.yml`, Aider's YAML loader treats duplicate
  top-level keys as ambiguous. Merge the two `read:` lists by hand
  if you keep your own.
- Aider was tracked as a potential MCP host in the v0.10.11
  design. If a future Aider release ships native MCP, this adapter
  will switch to JSON-merge transparently — the CLI surface stays
  the same.
