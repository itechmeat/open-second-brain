# Module `core/runtime`

The host module of Open Second Brain that knows the process it runs in and the programs around it: the folder and environment of the caller it works for, the published facts of each supported host, the base folders of this process, the liveness and start identity of a process, the restriction of a file to its owner, and the start of programs with a deadline. It is used through its door, `src/core/runtime/index.ts`, a static door over seven light files. The names are pinned in `tests/contract/runtime-door.test.ts`, which also holds that loading the door starts no program and reads no configuration. The files behind the door load at their point of use, each through a loader of `load-permission-warnings.ts`: `loadPermissionWarnings`, `loadVaultPathField`, `loadMarkdownNeutralizeMode`, `loadAgentPrograms`, `loadCustomTasks`, `loadSecretInvocation`, `loadDeviceConfig`, `loadAnswerQuoteCheckModes`, `loadSessionRole` and `loadPulseDispatcher`.

The commands, tools and hooks take the names they need of the seven files from the door as well: `absoluteVaultRoot`, `currentConnection`, `TOOL_CEILING_KINDS`, `isWindows`, `noVaultRoot`, `userBinDir`, `RUNNING_PROCESS` and `ownStartInstant`, with the types `ToolCeilingKind`, `AnswerQuoteCheckReads` and `HostPathPolicySource`. Each stands in a file the door loads anyway, and a type loads nothing. A caller that would load more files through the door keeps the import of the inner file, with its reason in `boundaries/callers/reasons.jsonl`.

The files that start a program, read the configuration or serve one command stay behind the door: `run-program.ts`, `custom-task-host.ts`, `pulse-command.ts`, `secret-invocation.ts`, `device-config.ts`, `quote-check-modes.ts`, `session-role.ts`, `vault-path-field.ts` and `markdown-neutralize-mode.ts`. The door answers each of them through its loader, which loads the file when it is called. A command, hook or tool that would load more files through the door, or that uses such a name where nothing can be awaited, keeps the import recorded in `boundaries/baseline/`; a declared module does not.

`session-role.ts` says whether the launcher of a session declared it a child (`OPEN_SECOND_BRAIN_SESSION_ROLE=child`) and holds the line a child or a subagent is told of its report. The role is never guessed: any other value is that of a main session.

Two operations arrive from the caller. The modes of the answer quote check take the two reads of the settings from the policy door, and the placing of the token map takes the two paths of that map from the door of `core/brain/secrets`. A missing one is refused with a `MissingOperationError` that names it, before anything is read or written (`tests/core/runtime/garbage-and-quote-modes.test.ts`, `tests/core/store-migration/device-config.test.ts`).

## State

The module owns the values that describe this process: the connection a call belongs to in `connection-context.ts`, the identity of the owner and the paths restricted already in `owner-acl.ts`, the warnings told already in `permission-warnings.ts`, and the start identity in `process-identity.ts`. None of them depends on a vault. The device configuration and the token map are files it writes for the migration of the store; their content belongs to the policy and to the secrets.

## Promises

1. A program gets its arguments unchanged and without a shell (`tests/core/process/run-program.test.ts`).
2. The deadline of a program ends everything it started (`tests/core/process/run-program.test.ts`, `tests/core/runtime/custom-task-host.test.ts`).
3. A program that cannot start is reported as not started (`tests/core/process/run-program.test.ts`).
4. Inside a connection the folder and the environment are those of that connection, also while others are served at the same time (`tests/contract/runtime-promises.test.ts`).
5. A limit a host does not publish is unknown, with the reason, and never unlimited (`tests/contract/runtime-promises.test.ts`).
