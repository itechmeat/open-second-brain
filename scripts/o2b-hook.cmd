@echo off
rem Open Second Brain hook launcher: o2b-hook.cmd <hook-name> [args...]
rem Windows twin of scripts/o2b-hook. Fail-soft like it: a missing hook, a
rem missing Bun or a hook that exits non-zero never blocks the agent - the
rem launcher always exits 0 and says why on stderr.
rem DisableDelayedExpansion: a ! in the checkout path must stay a character
rem even where delayed expansion is switched on in the registry.
setlocal DisableDelayedExpansion
rem cmd.exe looks in the current directory before PATH, so a bun.cmd or
rem bun.exe in the project an agent host opened would run instead of Bun.
set "NoDefaultCurrentDirectoryInExePath=1"
set "O2B_HOOK=%~1"
if "%O2B_HOOK%"=="" (
  >&2 echo o2b-hook: missing hook name; skipping
  exit /b 0
)
rem Whether the feature of this hook is proven off, so that Bun need not start;
rem the twin of feature_off in scripts/o2b-hook, with the same rule: every doubt
rem goes to :undecided, which starts the hook. Off is only a variable that is
rem absent or holds spaces alone, and a config that is absent or was searched
rem to its end without the name of the setting.
set "O2B_VARIABLE="
if "%O2B_HOOK%"=="pretool-orient" (
  set "O2B_VARIABLE=OPEN_SECOND_BRAIN_HOOK_STRICT_ENABLED"
  set "O2B_SETTING=hook_strict_enabled"
)
if "%O2B_HOOK%"=="reground-deliver" (
  set "O2B_VARIABLE=OPEN_SECOND_BRAIN_REGROUND_PARTS_ENABLED"
  set "O2B_SETTING=reground_parts_enabled"
)
if not defined O2B_VARIABLE goto decided
rem Options of the user for Bun may set a variable.
if defined BUN_OPTIONS goto decided
rem With delayed expansion a value is never read as part of the command.
setlocal EnableDelayedExpansion
set "O2B_VALUE=!%O2B_VARIABLE%!"
if defined O2B_VALUE set "O2B_VALUE=!O2B_VALUE: =!"
if defined O2B_VALUE goto undecided
rem The places of src\core\paths\config-file.ts, in its order.
set "O2B_FILE=!OPEN_SECOND_BRAIN_CONFIG!"
if defined O2B_FILE goto placed
set "O2B_BASE=!XDG_CONFIG_HOME!"
if not defined O2B_BASE set "O2B_BASE=!LOCALAPPDATA!"
if not defined O2B_BASE if defined USERPROFILE set "O2B_BASE=!USERPROFILE!\AppData\Local"
if not defined O2B_BASE goto undecided
set "O2B_FILE=!O2B_BASE!\open-second-brain\config.yaml"
:placed
rem Only a full path on a drive, which leaves out ~, a relative path and a share.
set "O2B_FILE=!O2B_FILE:/=\!"
if not "!O2B_FILE:~1,2!"==":\" goto undecided
if not "!O2B_FILE:..=!"=="!O2B_FILE!" goto undecided
rem A folder in the place of the file.
if exist "!O2B_FILE!\" goto undecided
if exist "!O2B_FILE!" goto search
rem Absent only when the nearest folder above can be listed: without that right
rem a config that is there looks the same.
set "O2B_ABOVE=!O2B_FILE!"
set "O2B_FOUND="
for %%N in (1 2 3 4) do if not defined O2B_FOUND (
  set "O2B_ABOVE=!O2B_ABOVE!\.."
  if exist "!O2B_ABOVE!" set "O2B_FOUND=1"
)
if not defined O2B_FOUND goto undecided
dir /a "!O2B_ABOVE!" >nul 2>&1
if not "!ERRORLEVEL!"=="0" goto undecided
goto off
:search
findstr /l /c:"!O2B_SETTING!" "!O2B_FILE!" >nul 2>&1
rem Exactly 1 is "not found". 0 is a hit, 2 an error; "if errorlevel 1" is both.
if not "!ERRORLEVEL!"=="1" goto undecided
rem findstr is said to answer 1 for some files it cannot open, too. Every config
rem with a setting holds a colon, so a second search proves that it was read.
findstr /l /c:":" "!O2B_FILE!" >nul 2>&1
if not "!ERRORLEVEL!"=="0" goto undecided
:off
rem Read the input to its end: a host that still writes a large one reports a
rem closed pipe as a failed hook. A batch file can neither limit that wait nor
rem tell a terminal without one more program, so an input that is left open is
rem waited for until the host ends the hook. The full path, because a "find" of
rem another kind can stand first on the PATH.
"!SystemRoot!\System32\find.exe" /v "" >nul 2>&1
exit /b 0
:undecided
endlocal
:decided
rem Read here, not where it is used: "shift" below moves %%0 as well.
set "O2B_NONE=%~dp0_empty-settings"
set "O2B_ROOT=%~dp0.."
if defined CLAUDE_PLUGIN_ROOT if exist "%CLAUDE_PLUGIN_ROOT%\hooks\%O2B_HOOK%.ts" set "O2B_ROOT=%CLAUDE_PLUGIN_ROOT%"
if not exist "%O2B_ROOT%\hooks\%O2B_HOOK%.ts" if defined O2B_PLUGIN_ROOT set "O2B_ROOT=%O2B_PLUGIN_ROOT%"
rem OSB_PLUGIN_ROOT: the name a released version read, when the current one is unset.
if not defined O2B_PLUGIN_ROOT if not exist "%O2B_ROOT%\hooks\%O2B_HOOK%.ts" if defined OSB_PLUGIN_ROOT set "O2B_ROOT=%OSB_PLUGIN_ROOT%"
if not exist "%O2B_ROOT%\hooks\%O2B_HOOK%.ts" (
  >&2 echo o2b-hook: could not locate hooks\%O2B_HOOK%.ts ^(plugin root unresolved^); skipping
  exit /b 0
)
set "O2B_BUN=bun"
where bun >nul 2>&1
if errorlevel 1 (
  if exist "%USERPROFILE%\.bun\bin\bun.exe" (
    set "O2B_BUN=%USERPROFILE%\.bun\bin\bun.exe"
  ) else (
    >&2 echo o2b-hook: bun not on PATH; skipping %O2B_HOOK%
    exit /b 0
  )
)
shift
set "O2B_ARGS="
:collect
rem Test the raw argument, quotes included: an empty "" argument is still an
rem argument, and the loop must not stop at it and drop the ones after it.
if [%1]==[] goto run
set O2B_ARGS=%O2B_ARGS% %1
shift
goto collect
:run
rem Bun would read .env, bunfig.toml, tsconfig.json and .npmrc from the folder
rem it starts in, the project an agent host opened. An empty file beside this
rem launcher stands in for each; _bun-precheck.sh says more.
set O2B_FLAGS=--no-install "--config=%O2B_NONE%" "--env-file=%O2B_NONE%" "--tsconfig-override=%O2B_NONE%"
rem A marketplace update can replace the checkout without its node_modules, and
rem Bun fetches no package on its own here. When the tree is missing, one
rem install that every hook of the session waits for, no longer than a host
rem gives a hook (src\core\maintenance\dependency-tree.ts). The hooks that load
rem no package never wait (PACKAGE_FREE_HOOKS there). A root inside a
rem node_modules folder is a package manager's own install.
for %%H in (post-write-reminder pretool-host-backup pulse-gate) do if "%O2B_HOOK%"=="%%H" goto hook
if defined O2B_SKIP_DEP_BOOTSTRAP goto hook
if exist "%O2B_ROOT%\node_modules\proper-lockfile\package.json" goto hook
if not "%O2B_ROOT:\node_modules\=%"=="%O2B_ROOT%" goto hook
if not exist "%O2B_ROOT%\src\cli\deps-bootstrap.ts" goto hook
call "%O2B_BUN%" run %O2B_FLAGS% "%O2B_ROOT%\src\cli\deps-bootstrap.ts" --wait-for-hook "%O2B_HOOK%" <nul 1>&2
if errorlevel 1 >&2 echo o2b-hook: the packages of this checkout are not installed yet
:hook
"%O2B_BUN%" run %O2B_FLAGS% "%O2B_ROOT%\hooks\%O2B_HOOK%.ts"%O2B_ARGS%
rem Not "if errorlevel 1": that is false for a negative code such as a crash.
if not "%ERRORLEVEL%"=="0" >&2 echo o2b-hook: hook %O2B_HOOK% exited %ERRORLEVEL%; suppressed to keep the runtime unblocked
exit /b 0
