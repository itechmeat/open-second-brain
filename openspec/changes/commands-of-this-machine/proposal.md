# Proposal

## Why

Open Second Brain runs a few programs its user names in a setting: a judge of the benchmark, the change command of the pulse board, the resolver of contested facts. All but one are read from this machine's own configuration or its environment. The resolver, `hygiene.resolver_cmd`, has its place in the settings of the brain. It gets the same place as the others.

What a machine runs is for the person at that machine to say.

The secret store of a brain holds a second kind of such lines: the commands a stored secret may be handed to, the variable it is handed in, and its value. They are confirmed on each machine now.

## What Changes

1. A setting that names a program or a command line counts only from this machine's own configuration file or its environment. In the settings of a brain it has no effect.
2. Where the command would have run, one sentence says that it did not, by the name of the setting, with the way to set it on this machine.
3. Nothing copies such a line into the machine's configuration: not the start of a session, the migration, an install, an update or a settings tool.
4. `o2b brain settings set hygiene.resolver_cmd "<command>"` writes the command the owner types into the configuration of this machine. It is the owner's call, and it never reads the command from the brain.
5. `o2b brain doctor` and `o2b doctor` name a line left in the settings of a brain, and a line in this machine's configuration that an earlier version may have copied. Settings that cannot be read are said to be, and neither doctor shows a value of a block.
6. The rule is one type in one place. A command line reaches a shell only as a value that the readers of the machine's configuration make, so a setting that goes around the rule does not compile.
7. The commands, the variable and the stored value of a secret count on a machine once they were set or confirmed there. `o2b brain secret confirm <name>` confirms one; it is the owner's command. An import confirms what it stores only as the owner's call, and prints it. `o2b brain secret list` and `brain_secrets` say which are confirmed. The confirmation is a record of the machine and lies in no vault. A machine that began with the brain store and never took state over from a vault has nothing to do.
8. A variable that steers a shell, a loader or a runtime is refused where a secret is set, imported, confirmed and used. A bundle with such an entry imports the others and names it.
9. `brain_secrets` with `run` is refused below local reach.

A machine that is not switched to the brain store now reads `brain_hygiene_resolver_cmd` from its configuration, as a switched one did before.

## Capabilities

### New Capabilities

- `machine-commands`: a command that Open Second Brain runs because a setting names it is named by this machine alone.
- `confirmed-secrets`: a stored secret starts a command only where this machine confirmed its commands, its variable and its value.

### Modified Capabilities

None.

## Impact

- A user who set `hygiene.resolver_cmd` in a brain on purpose sets it once on each machine that should run it. Until then contested facts wait for review, as they do without a resolver.
- A user whose secrets lie in the vault confirms each once on every machine that runs commands with it, and again after its value was replaced on another one.
- The policy settings, the import of the migration, the hygiene command and tool, two doctors, the settings command, the template of `_brain.yaml`.
- No load point gains a file. No stored record changes its form.
- A write to the machine configuration keeps the other `brain_*` lines as they are written.
