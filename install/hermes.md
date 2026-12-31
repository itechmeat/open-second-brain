# Hermes

Hermes installs Open Second Brain through its native plugin and
memory-provider machinery, not through `o2b install --target hermes`.
The flow below assumes a working Hermes Agent with `hermes` on PATH.

Open Second Brain registers as a native Hermes **memory provider**:
one mechanism that injects `Brain/active.md` into the system prompt,
recalls context before each turn, captures turns for the deterministic
`dream` pass, mirrors Hermes built-in memory writes into `Brain/`, and
exposes the `brain_*` tools - all over a single internal `o2b mcp`
bridge. There is no separate `mcp_servers` entry to maintain.

## 1. Install the plugin

```bash
hermes plugins install itechmeat/open-second-brain --enable
hermes gateway restart
```

Or paste `https://github.com/itechmeat/open-second-brain` into the
Hermes Dashboard -> Plugins -> Install from GitHub URL. Do not pin
a tag - the CLI resolves to the latest released version on its own.

Hermes runs its security scan over the clone before it installs or
updates the plugin. Open Second Brain is checked against that scanner in
CI and scans `safe`, so the install and every later
`hermes plugins update` go through without a question. Install the
repository itself, as above: a subdirectory install
(`itechmeat/open-second-brain/plugins/hermes`) also scans `safe` but does
not work, because the provider reads its templates and the `o2b` wrapper
from the repository root.

On native Windows (Hermes desktop app or `install.ps1`), Hermes keeps its
home in `%LOCALAPPDATA%\hermes`; the plugin, the provider and the steps
below are the same, with the Windows paths from
[`windows.md`](windows.md).

## 2. Publish the `o2b` CLI on PATH

```bash
~/.hermes/plugins/open-second-brain/scripts/o2b install-cli
```

Creates symlinks for `o2b`, `o2b-mcp`, `vault-log` and `o2b-hook` in
`~/.local/bin`. Survives `hermes plugins update`.

Or install the CLI from the registry instead (Bun is the only
prerequisite; do not also publish the launcher of the plugin with
`install-cli` on one machine):

```bash
bun add -g open-second-brain
```

## 3. Initialize the vault

```bash
o2b init --vault /path/to/vault --name "My Second Brain" \
    --agent-name "<chosen-agent-name>" --timezone "<chosen-tz>"
```

On a fresh machine `o2b init` creates the brain store in the vault's hidden
`.open-second-brain-store/` folder
and binds the vault to it; a separate `o2b brain init` is not needed.
Dream runs on one device and agent, the dream owner: the installation that
creates the brain becomes it when its agent name is known. Check with
`o2b dream owner`; to make this Hermes install the owner of an existing
brain, run `o2b dream owner --here --agent "<chosen-agent-name>"` on
this machine (on another device it asks the current owner, which hands
the role over the next time it looks). Other devices preview dream and
refuse a live pass with `dream_not_owner`.

## 4. Enable the memory provider

Run the setup wizard and choose `open-second-brain`:

```bash
hermes memory setup
```

Or set it directly in `~/.hermes/config.yaml`:

```yaml
memory:
  provider: open-second-brain
```

Then restart the gateway:

```bash
hermes gateway restart
```

Only one external memory provider can be active at a time; selecting
`open-second-brain` makes it the active provider. The provider reads
the vault, agent name, and timezone from the Open Second Brain config
written in step 3 (`~/.config/open-second-brain/config.yaml`), so no
vault path is duplicated in the Hermes config.

The dashboard's Memory Provider panel reads those same three values
back from the provider, so a vault configured in step 3 shows there as
already set and the panel reports the provider as ready. Saving from
the panel writes the Open Second Brain config, not the Hermes one.
Clearing a field is the one edit the panel cannot make - the host
resubmits the current value in place of an empty one - so unset a key
with `hermes memory setup` or by editing the config file.

### Activation lifecycle

Hermes activates memory providers through the `memory.provider` config
key, not at install time — `hermes plugins install` only makes the
provider *available*. This is by design (exactly one provider is active
at a time), so activation is one explicit command:

| Action | What happens | What you run |
|---|---|---|
| First install | Not auto — install only makes it available | `hermes memory setup open-second-brain` |
| Plugin update | **Automatic** — `memory.provider` persists in `config.yaml` | nothing |
| Deactivate / uninstall | Not auto | `hermes memory off` (reverts to built-in) |

### Multiple Hermes profiles

A Hermes gateway with `gateway.multiplex_profiles: true` serves several
profiles from one process, and that process's environment belongs to
the profile that launched it. Since v1.70.0 the plugin then reads its
profile-scoped settings from each turn's own profile scope - the
profile's `.env`, as Hermes composes it - and never from the gateway
process environment:

| Variable | Setting |
|---|---|
| `VAULT_DIR` | vault |
| `VAULT_AGENT_NAME` | agent name |
| `VAULT_TIMEZONE` | timezone |
| `OPEN_SECOND_BRAIN_CONFIG` | config file path |
| `OPEN_SECOND_BRAIN_MCP_TIMEOUT` | MCP request timeout |

Set these in each profile's `.env`. A variable the profile does not set
falls through to the Open Second Brain config chain (the project
pointer, the active profile, the config file, the default), not to the
gateway environment. Each profile gets its own `o2b mcp` child, started
with its own vault, agent name, timezone and config path, so two
profiles that share a vault but not an agent name write under their own
names. Without multiplexing nothing changes: the plugin reads the
process environment as before.

When one of these variables is also set in the gateway process
environment, the gateway log names it once per process with a WARNING
from the plugin's config module, never its value:

```
open-second-brain: ignoring VAULT_AGENT_NAME from the gateway process environment on a multiplexed gateway; set it in the profile's .env instead
```

If the gateway bound no profile scope for a call, the plugin refuses to
guess: the provider reports a `ProfileScopeError` naming the variable
and the remedy (`hermes gateway restart`), and a turn in that state
runs without the vault reminder instead of failing.

What stays process-wide on a multiplexed gateway:

- `HOME`, `PATH` and `PATHEXT` describe the machine, not the profile,
  and are read from the process environment in both modes.
- `XDG_CONFIG_HOME` and `LOCALAPPDATA`, which locate the config file,
  are read from the profile's `.env` first; a profile that does not set
  one uses the gateway process environment's value, so a value set in
  the launch profile's `.env` is seen by every profile that sets none.
- Other variables the `o2b mcp` child reads - the search settings,
  `OPEN_SECOND_BRAIN_MCP_API_KEY`, embedding provider keys and the
  `TELEGRAM_*` settings - are still inherited from the gateway process
  environment. For a profile that uses a shared server the key is read from
  the profile instead (see "One shared brain server" below).
- A gateway that serves a routed profile home without multiplexing
  reads the process environment, as Hermes's own memory providers do.
- `OPEN_SECOND_BRAIN_MCP_LOCK_WAIT` (see "A memory call that hangs"
  below) is read from the gateway process environment: the queue it
  bounds belongs to the gateway, not to a profile.

One install pitfall: Hermes looks for a memory provider in its own
bundled `plugins/memory/open-second-brain/` before
`$HERMES_HOME/plugins/open-second-brain/`. A copy left in the bundled
location shadows the plugin `hermes plugins install` and
`hermes plugins update` manage, so an update appears to change nothing.
Remove such a copy and restart the gateway.

**Current Hermes limitation:** The per-profile configuration above describes
what this provider supports. With separate copies of this buildable plugin in
two profile homes on the same machine, Hermes's plugin manager can fail to
resolve its workspace on `hermes update` because both copies declare the same
Python package name. The update may disable the plugin in the second profile.
Until the host issue is resolved, avoid installing separate copies in multiple
profile homes. See [Hermes issue #138702](https://github.com/NousResearch/hermes-agent/issues/138702)
for the host-side status. A shared clone was reported as a workaround in
[issue #308](https://github.com/itechmeat/open-second-brain/issues/308), but
has not been validated on every Hermes version or platform. Updating a shared
clone affects every profile that uses it.

### One shared brain server

By default the provider starts its own `o2b mcp` child. It can use a server
that already runs instead, so that several Hermes profiles, on one machine or
on several, work with one brain: one vault, one process that writes it, no
copies to keep in step.

On the machine that holds the vault, start the server with a key and as the
Hermes harness, which applies the standing rules written for Hermes:

```bash
OPEN_SECOND_BRAIN_MCP_API_KEY=<key> o2b mcp --transport http --port 8765 --harness hermes --vault /path/to/vault
```

Where the gateway runs, set:

| Variable | Setting |
|---|---|
| `OPEN_SECOND_BRAIN_MCP_URL` | address of the server, for example `http://127.0.0.1:8765/mcp` |
| `OPEN_SECOND_BRAIN_MCP_API_KEY` | the key of the server, or a token minted for one agent |

On a multiplexed gateway they belong in the `.env` of each profile, like the
variables in the table above, and the gateway process environment is not used
for them. Otherwise they are read from the process environment. Remove
`OPEN_SECOND_BRAIN_MCP_URL` and the provider starts its own child again.

**What the server decides.** The vault, the timezone and the search settings
are those of the server. A vault set for the profile is not used, and none is
needed. `hermes open-second-brain status` and `hermes memory status` name the
server in its place.

**Whose name a write carries.** With the shared key, the provider sends the
agent name of the profile (`VAULT_AGENT_NAME` or `agent_name`) with
`brain_feedback`, `brain_apply_evidence`, `brain_note` and `brain_board`. A
profile without a name writes under the name of the server. Turn captures and
mirrored Hermes memory writes carry no name of the profile. To have the server
enforce the name, mint a token per agent on its machine and give each profile
its own as the key:

```bash
o2b mcp token mint --agent <agent-name>
```

You run this command yourself, at your own terminal; in a script add
`--as-owner`.

The token must be minted for the agent name the profile has: the server refuses
a write that names another agent.

**From another machine.** `o2b mcp` speaks plain http. Reach it through an SSH
tunnel, which makes it a loopback address, or through a TLS proxy with an
`https://` address. A proxy in front of a server bound to loopback has to pass
a loopback `Host` header on, or the server answers 403. A plain http address of
another machine is refused, because the key and the memory would cross the
network unencrypted. On a network you trust, such as a VPN, set
`OPEN_SECOND_BRAIN_MCP_ALLOW_INSECURE_HTTP=true` in the same place as the
address to accept it; the gateway log then says so once. A server bound with
`--host` to an address other than loopback treats every caller as remote:
private pages are left out and the task board is refused.
Certificates are always verified (name a private certificate authority with
`SSL_CERT_FILE`), redirects are not followed, and proxy variables such as
`HTTPS_PROXY` are not used.

**When the server is away.** A connection that is not made within 10 seconds
counts as no server. The 10 seconds count for each call that tries, and
`OPEN_SECOND_BRAIN_MCP_TIMEOUT` (120 seconds unless set) limits a call as it
does for a child. After a call that waited in vain, further calls fail at once
for 30 seconds instead of waiting again; then the next one tries the server
again. A refused connection, a failure that cost no time and a call that hung
while the server answered others are not remembered. So a restart of the server
needs no restart of the gateway. While the server is away a turn runs without
recall. Calls run side by side, so a slow one holds up only its own session. A
call that may have reached the server is never sent a second time.

**What happens to captured turns.** The server reads the first 40,000
characters of a capture, so many turns are sent in several requests, each of
whole turns within that length. Of a single turn that is longer, only the first
40,000 characters are sent; the gateway log says how many were left out.

Turns that certainly were not stored are kept in memory, in order, for the next
flush of the session, up to about 8 million characters; beyond that the oldest
are given up. That covers a server that is away or refuses the key, a frozen
brain, a running store migration, and a store that took none of the records.
Turns the server refuses for another reason, of which it stored only a part, or
whose request broke off so that nobody knows whether it was carried out, are
given up. The gateway log names the number and the reason each time.

The end of a session has 30 seconds for all its calls together, and so has the
flush before each compaction. The server needs time for each record, so a long
backlog may not fit; what was not sent by then is kept as above. If the same
provider goes on with a new session of the same profile, unsent turns are sent
under the session they were captured in. If it goes on with another server, key,
agent name or Hermes home, they are dropped with a warning and never sent there.
Turns still unsent when a provider has shut down are not sent by a new provider,
nor after the gateway has stopped. The provider writes every turn it captures to
`open-second-brain/session-transcript.jsonl` in the Hermes home as well, and
they stay there.

### A memory call that hangs

The sessions of a gateway share one `o2b mcp` child, which answers one
call at a time. A call that gets no answer within
`OPEN_SECOND_BRAIN_MCP_TIMEOUT` seconds (120 by default; `0` waits
without a limit) fails, its child is stopped, and the next call starts a
fresh one. A session that starts meanwhile does not wait for that call.

A call that finds the child busy waits as long as one call may
legitimately run plus the time to stop a hung child: 133 seconds at the
default timeout, and without a limit when the timeout is off. Past that
it fails with a busy error, which the provider treats like an
unavailable bridge: the turn runs without recall, a tool call reports
the error, and the turns captured at the end of a session are kept for
the next flush, with a WARNING in the gateway log. To fail sooner, set
`OPEN_SECOND_BRAIN_MCP_LOCK_WAIT` to a number of seconds (`0` waits
without a limit).

### How Hermes discovers the provider

The plugin install path needs no packaging metadata: `hermes plugins
install` git-clones the repo into `~/.hermes/plugins/open-second-brain/`,
and Hermes discovers the provider by scanning that plugin directory -
the `plugins/hermes` package ships `plugin.yaml` declaring
`memory_provider: true`, and the loader imports `plugins.hermes` and
finds the `register` callable there. A git clone registers no Python
entry-point metadata, so this path never consults the entry point.

The declared `hermes_agent.memory_providers` entry point group - the
`open-second-brain` entry names the same `plugins.hermes` module - is an
extra discovery route for pip or wheel installs only: entry-point
metadata exists when the package has been installed into the
environment, not when a checkout is cloned. That route presumes a clean
environment - the target rides the top-level `plugins` package name,
which only an operator-controlled install environment guarantees - so it
is a convenience layered on top of the directory scan, never a
requirement for the plugin install in step 1.

Registering the provider is automatic; running it is not entirely. The
provider serves memory by driving the Open Second Brain CLI over an
internal `o2b mcp` bridge, and Bun is required in every context: the
`o2b` wrapper on PATH (step 2 creates the links) is itself a bash script
that checks `command -v bun` first and refuses to run without it, and
the checkout fallback launches the repo's TypeScript entry point through
`bun run` directly. With Bun installed, either context - `o2b` on PATH
or a checkout - needs nothing beyond the install above. When Bun is
missing, or neither an `o2b` binary nor a checkout is present,
registration still succeeds and the failure surfaces later as a bridge
start error in the gateway log, so keep step 2 in place and Bun
installed.

## 5. Verify

```bash
o2b doctor --vault /path/to/vault --repo .
hermes memory status
```

`hermes memory status` shows `Provider: open-second-brain` with
`available ✓` once active. Run the daily-identity check described in
`install/prerequisites.md`.

On a fresh gateway start the log shows
`Memory provider 'open-second-brain' registered (12 tools)` - the
provider advertises its curated `brain_*` tool set at registration
time, before the internal `o2b mcp` bridge starts. A `(0 tools)`
registration line indicates a version older than 1.0.1.

> A provider-specific `hermes open-second-brain` subcommand is not
> surfaced on current Hermes. Use `hermes memory status` for provider
> state and `o2b doctor` for the full readiness suite - together they
> cover the same ground.

## 6. Recall what Hermes wrote

Hermes built-in memory writes are mirrored into the Open Second Brain
continuity ledger, and `o2b brain continuity promote` is what makes
those mirrored facts recallable: each becomes an ordinary preference
page under `Brain/preferences/`, so page search finds it and the
context pack and its confirm flow treat it like any imported host
memory. Promote does not restore Hermes built-in memory - the ledger
stays the durable copy, and `o2b brain continuity export` remains the
full-fidelity audit path.

Promote is dry-run by default and writes nothing. Run it, read the
per-record plan, then apply with the approval digest it prints:

```bash
o2b brain continuity promote --vault /path/to/vault
o2b brain continuity promote --vault /path/to/vault --apply \
    --approval-digest <digest-from-the-dry-run>
```

`--apply` lands exactly the plan the digest seals or nothing at all; a
non-interactive apply must carry the digest. Promoted pages land
unconfirmed and stay under the trial window
(`dream.unconfirmed_window_days`) until the confirm flow accepts them,
like any other preference.

## A session that works for another one

```bash
OPEN_SECOND_BRAIN_SESSION_ROLE=child hermes -z "<task>"
```

A session that starts this host headless to work for it sets the variable.
The Open Second Brain servers it starts then offer only the tools for looking
something up, with a short instruction text, where this host hands them the
variable. The memory provider keeps listing its tools; a call of
one that writes a rule, a note, evidence, the outcome of a context pack, the
pinned note or the task board is refused. What the provider does by itself goes
on: recall before a turn, the mirror of memory writes and the capture of the
turns. Without the variable it is a main session. Whoever starts it
arranges a reader for its report. The whole list, and the cases nothing
covers: [Sessions that work for another session](../docs/how-it-works.md#sessions-that-work-for-another-session).

## Update

```bash
hermes plugins update open-second-brain
hermes gateway restart
o2b doctor --vault /path/to/vault --repo .
```

`memory.provider` persists across updates, so the provider stays active
with no re-activation step.

Releases up to 2.0.2 scan `caution` under Hermes 0.23 (about 25,000
findings, 26 of them high: quoted attack strings in old design notes, test
fixtures and code comments), and Hermes asks before it installs a
`caution` tree, so an update without a terminal stops at "Requires
confirmation (caution verdict)". The default branch has scanned `safe`
since the fix that shipped in 2.0.4, and an unpinned install or update
takes that branch, so it goes through with nothing to do. To install
or update to 2.0.2 or earlier, answer yes in a terminal or add `--force`
(`hermes plugins update open-second-brain --force`); `--force` accepts
`caution` only, never a `dangerous` verdict. The same holds for a plugin
directory that is a clone of, or a link to, a full checkout: Hermes scans
the pulled tree before it keeps it.

Keep the `o2b` on PATH at the plugin's version. The links step 2
creates point into the plugin and follow it; an `o2b` installed some
other way must be updated too. Since v1.70.0 the plugin launches its
bridge with `o2b mcp --harness hermes`, and an older `o2b` refuses
`--harness` as an unknown flag, so the bridge does not start; the
gateway log shows the flag in the bridge's stderr.

## Uninstall

Deactivate first (reverts to built-in memory), then remove:

```bash
hermes memory off
hermes plugins remove open-second-brain
o2b uninstall --apply-local --remove-cli
hermes gateway restart
```

`hermes memory off` is the native way to switch back to built-in memory
(or use `hermes memory setup` to pick a different provider). The vault
and its Markdown files are never deleted.
