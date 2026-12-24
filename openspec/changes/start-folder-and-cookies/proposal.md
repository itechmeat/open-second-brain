# Proposal

## Why

An agent host starts the commands, the hooks and the tool servers of Open Second Brain in the project it has open. Bun, which runs them, reads settings files of the folder it starts in before any code of ours runs. These files belong to the project and not to the user, so they must not decide which brain, configuration or code is used. And a login cookie names no credential word, so the redactor did not know it for a secret, and left it readable in stored and exported text.

## What Changes

1. Every start of our own code hands Bun an empty file in place of the `.env` files, `bunfig.toml` and `tsconfig.json` of the start folder, and turns its automatic install off, so the folder's `.npmrc` has no part either.
2. Exported variables and the configuration file count as before. A file with variables is named on purpose, with `BUN_OPTIONS="--env-file=<file>"`.
3. The commands registered in Grok Build, and those a registry install registers in a host, carry the same flags. A registration of an earlier release is still recognised.
4. The redactor hides a login cookie by its place: a `Cookie:` or `Set-Cookie:` header in raw text, in JSON and in saved browser traffic (HAR), and the cookie given to curl or wget on the command line.
5. Where bare tokens are hidden, those of Doppler, Supabase, Cloudflare and Telegram bots and the other token kinds of GitLab are hidden too.

## Capabilities

### New Capabilities

- `start-folder`: what the folder a command, a hook or a tool server starts in may decide about it.
- `secret-redaction`: which login cookies and vendor tokens the redactor hides, and what it leaves readable.

### Modified Capabilities

None. No capability describes the start of the product or the redactor yet.

## Impact

1. Code: the launchers in `scripts/` and `bin/`, `native/forward/o2b-forward.c`, `plugins/hermes/provider.py`, `src/core/paths/platform-dirs.ts`, `src/core/install/` (`payload.ts`, `grok-asset.ts`, `command-probe.ts`), `src/core/maintenance/o2b-command.ts`, `src/core/redactor.ts`, and `openclaw/index.js` as rebuilt. The package gains the empty file `scripts/_empty-settings`, which Windows needs in place of `/dev/null`.
2. A user who kept `VAULT_DIR` or another setting in the `.env` file of a project moves it to the shell or to the configuration file. A user of Grok Build registers it again.
3. No setting is added, and text stored earlier is not changed.
4. Two gaps remain. With a Bun older than 1.3.2 a `tsconfig.json` of the folder can still take effect. And in an install from the npm registry the commands started by name still read the folder's files, because Bun itself starts them.
