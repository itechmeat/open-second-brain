# Module `core/install`

The host module of Open Second Brain that puts it into the programs of this machine and takes it out again: the adapters of the supported hosts, the payload each one receives, the managed blocks in their instruction files, the record of what was installed, the versions and launchers of the command line, the creation of a brain and of its store, and the probes that check a finished install. It is used through its door, `src/core/install/index.ts`. The door exports `openInstall()` and types; every operation is a member of one of the 17 groups of the install handle, loaded with its own files at the point of use. The groups with their files are pinned in `tests/contract/install-door.test.ts`.

Operations of other modules arrive from the caller. The read of the `install:` settings is a member of the environment of a run, and `openInstallBlockReader()` takes it from the policy door; a run that builds a payload or reads a hook limit needs it. The creation of a store needs the claim of the view writer role and the operations of that role, and for a new brain the claim of the dream owner, which the caller takes from the door of `core/dream`. An entry without the operation it needs is refused with a `MissingOperationError` that names the member, before a host file or a store is written, and no catch before the writes turns that refusal into another answer; `o2b init` checks what its store needs before it writes the machine config (`tests/contract/host-missing-operation.test.ts`). The store self-test at the end of `o2b setup --apply` runs after the writes; there a refusal is a failed step of the report that names the member, so the report of what was written is not lost.

## State

The module owns the entries it writes into the configuration of a host, the managed blocks in instruction files, the copies of a host file it makes before a change, and in each vault the record of installs and of instruction blocks. The configuration of a host belongs to its user; the store, the settings and the secrets belong to the modules called. The runner of the host's own command line tool is a value of the process in `host-probe.ts`, `adapters/codex.ts` and `adapters/copilot-cli.ts`, which tests replace; it depends on no vault.

## Promises

1. A second install changes nothing a host reads: every host file stays as it was, byte for byte. The vault's own record of installs may take the time of the second run (`tests/contract/install-promises.test.ts`).
2. What the user wrote is kept. An install and an uninstall leave every entry, comment and key they did not write (`tests/contract/install-promises.test.ts`), and text outside a managed block is untouched (`tests/core/install/managed-block.test.ts`).
3. A JSON configuration of a host that does not parse is refused and left as it was. The files of grok (TOML) and aider (YAML) are not judged, because the built-in parsers refuse files these hosts load: the text of the user is kept, the added part stands after it, and an uninstall gives the file back (`tests/contract/install-promises.test.ts`). The TOML file of codex, which is edited when its command line tool is absent or fails, is not judged either; that test does not walk it.
4. A detection, a plan and a check write nothing (`tests/contract/install-promises.test.ts`).
5. A frozen vault stops an install and an uninstall before their first write into a host file (`tests/core/install/adapters/frozen-vault.test.ts`).
6. A plan shows no secret of another server in the configuration it changes (`tests/core/install/adapters/json-mcp-smoke.test.ts`).
7. Vaults do not affect each other. An install and an uninstall of one vault leave the files and the record of another as they were (`tests/contract/host-two-vaults.test.ts`).
