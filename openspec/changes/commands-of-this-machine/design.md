# Design

## Decision 1. The settings concerned

Every setting whose value reaches the start of a process:

| Setting | Read from | Before | Now |
| --- | --- | --- | --- |
| `hygiene.resolver_cmd` | `_brain.yaml`; on a switched machine `brain_hygiene_resolver_cmd` of the machine configuration | Settings of the brain | Machine alone |
| `bench_judge_cmd`, `skill_rewrite_judge_cmd` | Machine configuration or environment | Machine alone | The same |
| `pulse_command` | Machine configuration | Machine alone | The same |
| `maintenance_custom_<name>` | Machine configuration | Machine alone | The same |
| `dream_agent_command`, `dream_agent_fallbacks` | Machine configuration or environment | Machine alone | The same |
| `board_open_command` | Machine configuration or environment | Machine alone | The same |

The other programs that are started are fixed names (`git`, `tar`, `codegraph`, the client of a host), this install itself, or the command a host of this machine has registered. The plugin of one host takes the name of the hook program from `O2B_HOOK_BIN`, a variable of this machine's environment alone.

A field of the brain has a third way in beside its own line: a record of the whole block `hygiene`. The home of a single field is not asked there. So the command is not filtered at each way in; the settings of a brain no longer hold it at all.

## Decision 2. A home of its own

The table of the brain settings (`policy/settings-keys.ts`) gives each key a home: `shared`, `device` or `drop`. A key that names a command gets a fourth, `command`. The key stays known, so a line of an earlier version is no unknown key, but the parsed settings do not carry it, and the import of the migration names it and hands nothing to the writer of the machine configuration.

## Decision 3. One type, made in one place

`MachineCommand` is a text with a mark only `machineCommand()` of `core/paths` gives. The start of a shell (`shellArgv`), the two bridges to an outside command, the runner of the pulse command and the runner of the maintenance commands take that type and no plain text. Three files make one: `core/config.ts`, the reader of the maintenance commands and the reader of the brain settings, each from the machine's configuration or environment. A test holds that list.

What the compiler cannot see, a census holds. It lists each source file that starts a process or loads native code or a computed module, with where the program comes from; a new file fails until it is listed. It sees the runtime taken under another name, by its index, as an argument and from its own module, and the launcher under `bin/` as well as the sources. A second list names each file that hands a program to an operation which starts any program.

A third list holds every setting of a brain with what its value is: a number, a switch, a path, a command. A new setting fails until it stands there, and what the list calls a command must have the home `command`, and nothing else may. So whoever adds a setting says what it is, whatever its name.

`dream_agent_command` and `board_open_command` are a program with arguments that go to no shell. They keep their types, and the census holds the files that start them.

## Decision 4. Who is told, and when

A scan or an apply that meets a contested fact without a command of this machine, while the brain names one, says so once in that run: on standard error at the command line, as `resolver_notice` in the answer of `brain_hygiene`. A run with nothing to resolve says nothing, since nothing would have run. The sentence holds the name of the setting and the command to set it, and neither the command that stands in the brain nor a path.

## Decision 5. The doctors

`o2b brain doctor` reports `command-in-brain-settings` with the file and the line as a warning: the line does nothing, and its user may believe it runs. The line in the configuration of this machine, `command-in-machine-config`, stands in the `uncertain` stream, which changes neither the exit code nor `--strict`: it may be meant. A line in a `_brain.yaml` the store took the place of stands there too. `o2b doctor` holds both in the check `machine_commands`, which does not fail.

Settings that cannot be read name no command, but that is no finding of "none": `o2b doctor` says that they could not be read, with the place and the reason, and still names the lines it can read elsewhere. `o2b brain doctor` reports unreadable settings in a check of its own. A block that is no map of keys counts as unreadable, since `{resolver_cmd: ...}` in one line reads as a text. The reason holds the line number or the kind of the value (`a string`, `a list`) and never the value, for every block.

Of two lines of one setting in the configuration the last counts; the earlier is named as one without effect.

The look costs little. `o2b doctor` loads no file for it: it looks at what it has read already for the name of such a setting, and opens the reader of the settings only where one may stand or something cannot be read. `o2b brain doctor` takes what the settings file names from the reading of its other checks. On a switched machine no other check reads the `_brain.yaml` that stayed beside the store as settings, so there the look is one read.

The migration appended its lines without a mark and kept no list of them, so a copied line looks like one the user wrote. The doctor says where the line stands and that an earlier version could have copied it, and leaves the judgement to the reader. It does not compare the two values, since equal ones prove nothing. The text of a command is not shown: it can hold a credential. Below local reach the finding about the machine configuration is left out.

## Decision 6. One step to move it

`o2b brain settings set hygiene.resolver_cmd "<command>"` appends `brain_hygiene_resolver_cmd` to the machine configuration. The user types the command, so what the brain says is looked at before it counts. The call is the owner's alone, as for the other settings that widen what may happen. Where the configuration holds another value already, nothing is written and the line is named. `brain_settings` refuses the setting for an agent.

The call is shown with quotes everywhere, since a command with arguments is one text; without them the call fails and says so.

Another writer of the machine configuration wrote every line again as a text in double quotes. A `brain_*` line is read as JSON where it can be, so a path with backslashes changed its meaning and a number became a text. Each such line now keeps its value as it is written.

No environment variable is added for this setting; nobody asked for one.

## Decision 7. A secret starts a command only where this machine confirmed it

A stored secret carries three things that decide what starts: the list of commands it may be handed to, the name of the variable it is handed in, and the value. All lie in the secret store. Setting a secret is a statement of the person at one machine, so the three count on a machine only when they were set or confirmed there.

**What is confirmed.** One digest over the name, the variable, the list, in order, and the value as it is stored, encrypted. The stored form changes with every write of the value, so a value written elsewhere asks once more, the same value written again included. `set` on this machine confirms by itself, and wrapping the key or stamping a use changes none of it. The price: a key that is replaced on one machine is confirmed again on each other one. It is named in the upgrade step and in the reference. Leaving the value out was the other choice. The confirmation covers the entry as a whole, so it was not taken.

**Where it is kept.** One file for the machine, `confirmed-secrets.json`, in the state folder of all brain stores, beside the marker that says which machine was switched. It never lies in a vault, a store or a backup of either. An entry stands under the vault and under the folder of the secrets, by the digest of the real path, and either is enough, so the switch to the brain store asks for nothing again. A vault that is moved to another folder is confirmed again. A file that cannot be parsed confirms nothing; one of a newer format is refused by name.

**Who confirms.** `set` records it, since its caller holds the value. `import` records it only where the call is shown to be the owner's, by the rule of the owner's commands; a passphrase says nothing about who calls. Any other import goes on, since an agent may restore a backup, and leaves its entries unconfirmed. Either prints the name, the variable and the commands of each entry it stored. On a machine whose store counts as its own, that import first records the secrets that count so far and then sets the mark that ends the exception, so the others keep working. For everything else there is `o2b brain secret confirm <name>`, one of the owner's commands. It prints what it confirmed. There is no form for all secrets at once: the point is to look at each.

**Which vault the calls name.** A refusal names two calls for the owner to type. They carry `--vault` with the path wherever the vault is not the one the configuration of this machine names, also where a variable or the link of a project chose it, since the owner types them in another session. A tool server compares with the configuration of the account and not with a file of its own.

**A state folder inside the vault or the brain store.** Nothing can be confirmed there. `set` still stores the secret, since a setting may read it, and says that no command can be started with it.

**What an existing user meets.** The place says whether a store can only be this machine's own: the state lies outside the vault, the vault holds no folder of secrets, nothing in the state was copied from a vault (the seeding of a bare vault and the taking over of its secrets each leave a mark), and no migration brought it. A mark of a seeding counts whatever it lists: an earlier version could take the secrets over after it, without a mark of that. Then its secrets work on without a step. A store in a vault cannot be told from one that arrived with it, whatever its dates say, so each secret there needs one confirmation. The refusal names the call.

**What is not asked.** `$secret:` references in the configuration of this machine read the value alone and start nothing, so they need no confirmation.

## Decision 8. Variables that steer a program

The child of a run gets a short list of variables and the secret. A name such as `PATH` or `NODE_OPTIONS` belongs to a shell or a runtime and not to a secret, so it is refused where a secret is set, imported, confirmed and used. The list names families by their beginning (`LD_`, `DYLD_`, `BUN_`, `PYTHON`, `GIT_`, `PERL5` and others), single names of shells, runtimes, build tools and pagers, and the endings by which programs take a command (`_ASKPASS`, `_CMD`, `_COMMAND`). It is compared without case, since a system may not tell the case apart.

A family holds names of credentials too. `NPM_CONFIG_TOKEN` is the variable `bun publish` reads, and `GIT_TOKEN` or `LD_SDK_KEY` are ordinary names of a credential. So a name that ends in `_TOKEN`, `_PASSWORD`, `_KEY` or `_SECRET` passes the families; the single names and the other endings stay refused. The endings hold the programs that show or edit a text too (`_PAGER`, `_EDITOR`, `_BROWSER`).

An earlier version could store a refused name, and a bundle of it may be the only copy. An import therefore stores what it can, names each entry it did not store and exits 1; the file still holds them. A bundle that was edited or that the passphrase does not open stays refused as a whole. Every refusal of a variable outside `set` names the call that stores the secret under another one, and says that the value and the commands are given again, since the store never shows a value. The confirmation shows the variable of every other secret.

## Decision 9. No run from another machine

The document of the tool promises no run over the network, and the caller of `brain_secrets` below local reach is not at this machine. `run` is refused there with a fixed sentence, as the run of the maintenance lane is. `list` answers as before.
