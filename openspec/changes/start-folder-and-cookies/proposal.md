# Proposal

## Why

An agent host starts the commands, the hooks and the tool servers of Open Second Brain in the project it has open. Bun, which runs them, reads settings files of the folder it starts in before any code of ours runs. These files belong to the project and not to the user, so they must not decide which brain, configuration or code is used. The same holds for a link file (`.o2b-vault.json`) that came with the project, and for the programs a repository names in its git configuration. And a login cookie names no credential word, so the redactor did not know it for a secret, and left it readable in stored and exported text.

## What Changes

1. Every start of our own code hands Bun an empty file in place of the `.env` files, `bunfig.toml` and `tsconfig.json` of the start folder, and turns its automatic install off, so the folder's `.npmrc` has no part either.
2. Exported variables and the configuration file count as before. A file with variables is named on purpose, with `BUN_OPTIONS="--env-file=<file>"`.
3. The commands registered in Grok Build, and those a registry install registers in a host, carry the same flags. A registration of an earlier release is still recognised.
4. A link of a project to a brain is followed, and names the project, only when this machine made it. Any other one is ignored, and a person at a terminal, in Claude Code or in Codex is told once, with the command that links it.
5. With the automatic install off, a checkout without its packages installs them itself, whichever launcher, hook or registered command starts first. One installation runs at a time for all of them, and a hook waits for it within the limit of its host. After one that did not come to its end the hooks do not wait again for five minutes, and a hook that loads no package never waits.
6. `o2b update` and `o2b doctor` name a host whose registered command is not the one this version writes. What the user changed by hand is kept, and `o2b doctor` counts it as a fault only while its commands lack the flags. `o2b install-cli` links `o2b-mcp` too.
7. Git is asked about a folder without starting a program the folder's configuration names, and without asking its remote.
8. The redactor hides a login cookie by its place: a `Cookie:` or `Set-Cookie:` header in raw text, in JSON and in saved browser traffic (HAR), and the cookie given to curl or wget on the command line.
9. Where bare tokens are hidden, those of Doppler, Supabase, Cloudflare and Telegram bots and the other token kinds of GitLab are hidden too.

## Capabilities

### New Capabilities

- `start-folder`: what the folder a command, a hook or a tool server starts in may decide about it.
- `checkout-packages`: how a checkout whose packages are missing gets them.
- `secret-redaction`: which login cookies and vendor tokens the redactor hides, and what it leaves readable.

### Modified Capabilities

None. No capability describes the start of the product or the redactor yet.

## Impact

1. Code: the launchers in `scripts/` and `bin/`, `native/forward/o2b-forward.c`, `plugins/hermes/provider.py`, `src/core/paths/platform-dirs.ts`, `src/core/paths/vault-pointer.ts`, `src/core/config.ts`, `src/core/install/` (`payload.ts`, `grok-asset.ts`, `command-probe.ts`, `launcher-layout.ts`, `update.ts`), `src/core/maintenance/` (`o2b-command.ts`, `dependency-tree.ts`), `src/cli/deps-bootstrap.ts`, `src/cli/vault-dirty.ts`, `src/core/project-history/git/reader.ts`, `src/core/discipline/activity-git.ts`, `src/core/redactor.ts`, and `openclaw/index.js` as rebuilt. The package gains the empty file `scripts/_empty-settings`, which Windows needs in place of `/dev/null`.
2. A user who kept `VAULT_DIR` or another setting in the `.env` file of a project moves it to the shell or to the configuration file. A user of Grok Build, or of an earlier install from the npm registry, runs `o2b update`. A folder that was moved after it was linked, a git worktree outside the linked folder, a second clone, or a folder whose link file was copied by hand, is linked again.
3. No setting is added, and text stored earlier is not changed.
4. Two gaps remain. With a Bun up to 1.2.18 a `tsconfig.json` of the folder can still take effect. And in an install from the npm registry `o2b`, `o2b-mcp` and `o2b-hook` started by name still read the folder's files, because Bun itself starts them; `o2b install-cli` closes this where its folder stands first on `PATH`.
5. From Bun 1.2.19 to 1.4.2 each start with the flags prints one harmless line on standard error on Linux and macOS.
6. A partial clone is no longer completed from its remote while its history is read.
7. `o2b doctor` loads the adapters of the hosts this machine registered, and only those, because comparing a registration is its own work. A hook command of Grok Build, which starts no launcher, loads the entry that waits for missing packages before its own file. No other command, hook or tool server loads more files than before.
