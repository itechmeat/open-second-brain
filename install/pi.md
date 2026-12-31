# Pi (pi.dev)

Pi intentionally chose "CLI-tool + README + skill" over MCP. Open Second Brain
installs as a thin skill that points at the `o2b brain *` CLI
verbs.

## Install

On a fresh machine with the registry package, one command configures
the machine and the brain, runs this install and verifies it (see
[`install.md`](../install.md#install-from-the-registry)):

```bash
o2b setup --target pi --vault /path/to/vault --agent-name "<agent-name>" --timezone UTC --apply --yes
```

On a machine that is already configured, the adapter alone:

```bash
o2b install --target pi --apply --yes
```

Creates a symlink at `${PI_HOME:-$HOME/.pi}/skills/brain-memory`
pointing at the bundled `skills/brain-memory/` directory inside
this plugin checkout. Override the destination with
`--pi-skill-dir <path>`.

## Verify

```bash
o2b install --check --target pi
```

Confirms the symlink is valid and the source `SKILL.md` is
readable.

A successful check prints:

<!-- expected-output: o2b install --check --target pi -->

```text
o2b install --check
--------------------
  pi            ok                $HOME/.pi/skills/brain-memory → <plugin>/skills/brain-memory
```

`$HOME` is your home directory and `<plugin>` the plugin checkout.
This block is asserted against the adapter's real `verify()` output
by `tests/docs/install-verify-conformance.test.ts`, so it cannot
drift from the code.

## Uninstall

```bash
o2b uninstall --target pi --apply
```

Removes the symlink only. The bundled source directory is never
deleted.

## Notes

- `OPEN_SECOND_BRAIN_SESSION_ROLE=child`, which declares a session that works
  for another one (`pi -p`), changes nothing in what Pi shows the session: it
  runs no hook and no server of Open Second Brain. It holds for the commands:
  a write of the pulse board from such a session is refused. See
  [Sessions that work for another session](../docs/how-it-works.md#sessions-that-work-for-another-session).
- `--read-only` and `--allow-writes` do not apply to Pi, which gets no server
  entry; `o2b install --target pi` exits `2` with either one.

- If the Pi runtime stabilises a different convention for its
  skill directory in the future, `--pi-skill-dir` is the override
  knob until the adapter picks up the new path automatically.
- An existing non-symlink directory at the target path is refused
  without `--force`. This guards a user-authored folder under
  `~/.pi/skills/brain-memory/`. With `--force` that folder moves to
  `~/.pi/brain-memory.bak.<milliseconds>`, outside `skills/`, where Pi
  would still load it, and the command names the new place.
