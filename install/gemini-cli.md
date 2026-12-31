# Google Gemini CLI

`o2b install --target gemini-cli --apply` writes the two Open Second Brain MCP
servers into `~/.gemini/settings.json` under the `mcpServers` key
(documented at
`github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md`).
Existing entries are preserved.

## Install

On a fresh machine with the registry package, one command configures
the machine and the brain, runs this install and verifies it (see
[`install.md`](../install.md#install-from-the-registry)):

```bash
o2b setup --target gemini-cli --vault /path/to/vault --agent-name "<agent-name>" --timezone UTC --apply --yes
```

On a machine that is already configured, the adapter alone:

```bash
o2b install --target gemini-cli --apply --yes
```

## Verify

```bash
o2b install --check --target gemini-cli
```

A successful check prints:

<!-- expected-output: o2b install --check --target gemini-cli -->

```text
o2b install --check
--------------------
  gemini-cli    ok                $HOME/.gemini/settings.json: both O2B keys match the canonical payload (configuration comparison; no MCP handshake attempted)
```

`$HOME` stands in for your home directory. This block is asserted
against the adapter's real `verify()` output by
`tests/docs/install-verify-conformance.test.ts`, so it cannot drift
from the code.

## A host that may only read

```bash
o2b install --target gemini-cli --read-only --apply --yes
```

This registers `open-second-brain` alone, started with `--read-only`, and takes
the writer entry away: searches and reads are answered, a call that writes is
refused. Later installs and updates keep the choice, and `--allow-writes
--apply`, at your own terminal, takes it back. What it does not stop:
[CLI reference](../docs/cli-reference.md#a-host-that-may-only-read).

## A session that works for another one

```bash
OPEN_SECOND_BRAIN_SESSION_ROLE=child gemini -p "<task>"
```

A session that starts this host headless to work for it sets the variable.
The Open Second Brain servers it starts then offer only the tools for looking
something up, with a short instruction text, where this host hands them the
variable. Without the variable it is a main session. Whoever starts it
arranges a reader for its report. The whole list, and the cases nothing
covers: [Sessions that work for another session](../docs/how-it-works.md#sessions-that-work-for-another-session).

## Uninstall

```bash
o2b uninstall --target gemini-cli --apply
```

## Notes

- A liveness check for the runtime itself is `gemini --version`
  exit-code 0. `o2b mcp --probe` covers the MCP-side handshake.
