# Design

## Decision 1. The settings concerned

Every setting whose value reaches the start of a process:

| Setting | Read from | Before | Now |
| --- | --- | --- | --- |
| `hygiene.resolver_cmd` | `_brain.yaml`; on a switched machine `brain_hygiene_resolver_cmd` of the machine configuration | Travels with the brain | Machine alone |
| `bench_judge_cmd`, `skill_rewrite_judge_cmd` | Machine configuration or environment | Machine alone | The same |
| `pulse_command` | Machine configuration | Machine alone | The same |
| `maintenance_custom_<name>` | Machine configuration | Machine alone | The same |
| `dream_agent_command`, `dream_agent_fallbacks` | Machine configuration or environment | Machine alone | The same |
| `board_open_command` | Machine configuration or environment | Machine alone | The same |

The other programs that are started are fixed names (`git`, `tar`, `codegraph`, the client of a host), this install itself, or the command a host of this machine has registered.

A field of the brain has a third way in beside its own line: a record of the whole block `hygiene`. The home of a single field is not asked there. So the command is not filtered at each way in; the settings of a brain no longer hold it at all.

## Decision 2. A home of its own

The table of the brain settings (`policy/settings-keys.ts`) gives each key a home: `shared`, `device` or `drop`. A key that names a command gets a fourth, `command`. The key stays known, so a line of an earlier version is no unknown key, but the parsed settings do not carry it, and the import of the migration names it and hands nothing to the writer of the machine configuration.

## Decision 3. One type, made in one place

`MachineCommand` is a text with a mark only `machineCommand()` of `core/paths` gives. The start of a shell (`shellArgv`), the two bridges to an outside command, the runner of the pulse command and the runner of the maintenance commands take that type and no plain text. Three files make one: `core/config.ts`, the reader of the maintenance commands and the reader of the brain settings, each from the machine's configuration or environment. A test holds that list.

What the compiler cannot see, a census holds. It lists each source file that starts a process or loads native code or a computed module, with where the program comes from; a new file fails until it is listed. And each known brain setting with a name that reads like a command must have the home `command`. A setting with an unsuspicious name that is handed as an argument to a program of this install is not found by either; the review of the listed file is what is left.

`dream_agent_command` and `board_open_command` are a program with arguments that go to no shell. They keep their types, and the census holds the files that start them.

## Decision 4. Who is told, and when

A scan or an apply that meets a contested fact without a command of this machine, while the brain names one, says so once in that run: on standard error at the command line, as `resolver_notice` in the answer of `brain_hygiene`. A run with nothing to resolve says nothing, since nothing would have run. The sentence holds the name of the setting and the command to set it, and neither the command that stands in the brain nor a path.

## Decision 5. The doctors

`o2b brain doctor` reports `command-in-brain-settings` with the file and the line as a warning: the line does nothing, and its user may believe it runs. The line in the configuration of this machine, `command-in-machine-config`, stands in the `uncertain` stream, which changes neither the exit code nor `--strict`: it may be meant. A line in a `_brain.yaml` the store took the place of stands there too. `o2b doctor` holds both in the check `machine_commands`, which does not fail. The look costs `o2b brain doctor` one more read of `_brain.yaml`, on a switched machine as well.

The migration appended its lines without a mark and kept no list of them, so a copied line looks like one the user wrote. The doctor says where the line stands and that an earlier version could have copied it, and leaves the judgement to the reader. It does not compare the two values, since equal ones prove nothing. The text of a command is not shown: it can hold a credential. Below local reach the finding about the machine configuration is left out.

## Decision 6. One step to move it

`o2b brain settings set hygiene.resolver_cmd <command>` appends `brain_hygiene_resolver_cmd` to the machine configuration. The user types the command, so what the brain says is looked at before it counts. The call is the owner's alone, as for the other settings that widen what may happen. Where the configuration holds another value already, nothing is written and the line is named. `brain_settings` refuses the setting for an agent.

No environment variable is added for this setting; nobody asked for one.
