@echo off
rem Open Second Brain MCP server (stdio).
rem Windows twin of the bash launcher beside it (scripts/o2b-mcp); cmd.exe
rem cannot run that one. Resolves Bun the way _bun-precheck.sh does: PATH
rem first, then the default %USERPROFILE%\.bun\bin install location.
rem DisableDelayedExpansion: a ! in the checkout path must stay a character
rem even where delayed expansion is switched on in the registry.
setlocal DisableDelayedExpansion
rem cmd.exe looks in the current directory before PATH, so a bun.cmd or
rem bun.exe in the project an agent host opened would run instead of Bun.
set "NoDefaultCurrentDirectoryInExePath=1"
set "O2B_ROOT=%~dp0.."
set "O2B_BUN=bun"
where bun >nul 2>&1
if errorlevel 1 (
  if exist "%USERPROFILE%\.bun\bin\bun.exe" (
    set "O2B_BUN=%USERPROFILE%\.bun\bin\bun.exe"
  ) else (
    >&2 echo error: 'bun' is not on PATH. Open Second Brain runs on Bun ^(^>=1.1.0^). Install it with:
    >&2 echo   powershell -c "irm bun.sh/install.ps1 ^| iex"
    exit /b 127
  )
)
rem Bun would read .env, bunfig.toml, tsconfig.json and .npmrc from the folder
rem it starts in, the project an agent host opened. An empty file stands in
rem for each; _bun-precheck.sh says more.
set "O2B_NONE=%~dp0_empty-settings"
set O2B_FLAGS=--no-install "--config=%O2B_NONE%" "--env-file=%O2B_NONE%" "--tsconfig-override=%O2B_NONE%"
rem Dependency bootstrap. A marketplace add/upgrade replaces this checkout
rem wholesale, so node_modules can arrive missing even though package.json and
rem bun.lock ship with the tree, and the CLI then cannot start. One file stat
rem when the tree is present; when it is not, src\cli\deps-bootstrap.ts
rem installs it or waits for the start that does. Mirrors the block at the
rem bottom of _bun-precheck.sh; O2B_SKIP_DEP_BOOTSTRAP opts out. A root inside
rem a node_modules folder is a package manager's own install.
if defined O2B_SKIP_DEP_BOOTSTRAP goto start
if exist "%O2B_ROOT%\node_modules\proper-lockfile\package.json" goto start
if not "%O2B_ROOT:\node_modules\=%"=="%O2B_ROOT%" goto start
rem stdout joins stderr: an MCP host reads JSON-RPC there, and an install
rem report must never interleave with it.
call "%O2B_BUN%" run %O2B_FLAGS% "%O2B_ROOT%\src\cli\deps-bootstrap.ts" --ensure-tree <nul 1>&2
if errorlevel 1 (
  >&2 echo See install/codex.md and docs/updating.md.
  exit /b 1
)
:start
"%O2B_BUN%" run %O2B_FLAGS% "%O2B_ROOT%\src\cli\main.ts" mcp %*
exit /b %ERRORLEVEL%
