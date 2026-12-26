@echo off
rem Open Second Brain CLI.
rem Windows twin of the bash launcher beside it (scripts/o2b); cmd.exe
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
rem The switch of the shared MCP process (docs\mcp.md "Shared server"). Its words
rem are those of onOffWord in src\core\text\shared-names.ts, with spaces and tabs around
rem them ignored; tests\scripts\shared-switch.test.ts holds every reader to
rem them. Delayed expansion, in this part only: the value may hold any character,
rem and a percent expansion would let it end the line. A check of the
rem connection joins and starts nothing. The machine setting is read by the
rem forwarder.
set "O2B_SHARED="
setlocal EnableDelayedExpansion
for /f "tokens=1,*" %%A in ("!OPEN_SECOND_BRAIN_SHARED_SERVER!") do if "%%B"=="" (
  for %%W in (on 1 true yes) do if /i "%%A"=="%%W" set "O2B_SHARED=on"
  for %%W in (off 0 false no) do if /i "%%A"=="%%W" set "O2B_SHARED=off"
)
rem An absent switch, and a value that is no word (MCP_SHARED_SERVER there).
if not defined O2B_SHARED set "O2B_SHARED=off"
if "!OPEN_SECOND_BRAIN_CONNECTION_CHECK!"=="1" set "O2B_SHARED=off"
endlocal & set "O2B_SHARED=%O2B_SHARED%"
if not "%O2B_SHARED%"=="on" goto own
rem One word at a time: a later word may be text with quotes in it, which an
rem "if" cannot hold.
if "%~1"=="mcp" goto mcp
if not "%~1"=="brain" goto own
if not "%~2"=="pulse" goto own
if not "%~3"=="watch" goto own
if not "%~4"=="" goto own
goto shared_process
:mcp
if not "%~2"=="shared" goto forward
if "%~3"=="serve" goto shared_process
goto own
rem The shared process itself: the runtime's repeating heap timer off
rem (SHARED_GC_TIMER_ENV in src\core\serving\shared-socket.ts). What belongs to one
rem session it takes out itself, once it serves.
:shared_process
set "BUN_GC_TIMER_DISABLE=1"
goto own
rem A stdio server: the native forwarder joins it to the shared process. It
rem decides itself whether the words are those of a session, and runs the
rem ordinary command when they are not. It starts Bun by its file, so a Bun
rem that is a command file keeps the ordinary line: the first "where" finds
rem counts, without the file of no extension a package manager puts beside its
rem command file, and never one of the current directory, the project an agent
rem host opened, which "where" searches before PATH (a drive's root ends in a
rem backslash already).
:forward
rem None is built for arm64 (sharedForwarderPath in src\core\text\shared-names.ts).
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" goto own
set "O2B_FORWARD=%O2B_ROOT%\native\forward\bin\win32-x64\o2b-forward.exe"
if not exist "%O2B_FORWARD%" goto own
set "O2B_PROGRAM="
if not "%O2B_BUN%"=="bun" set "O2B_PROGRAM=%O2B_BUN%"
if not defined O2B_PROGRAM for /f "delims=" %%B in ('where bun 2^>nul') do if not defined O2B_PROGRAM if not "%%~xB"=="" if /i not "%%~dpB"=="%CD%\" if /i not "%%~dpB"=="%CD%" set "O2B_PROGRAM=%%B"
if not defined O2B_PROGRAM goto own
if /i not "%O2B_PROGRAM:~-4%"==".exe" goto own
rem Without the command extensions: with them cmd.exe hands a program the system
rem refuses to the shell, which opens a window and waits for somebody to close it.
rem On one line: the words of the session are put in before the extensions go off.
setlocal DisableExtensions & "%O2B_FORWARD%" "%O2B_ROOT%" "%O2B_PROGRAM%" %*
endlocal
set "O2B_CODE=%ERRORLEVEL%"
if "%O2B_CODE%"=="0" exit /b 0
rem It failed. A program that a virus scanner took, that an update left half
rem written or that this machine cannot run never read a line of the session,
rem and shows that by failing at the smallest thing it can be asked too.
setlocal DisableExtensions
"%O2B_FORWARD%" --surroundings <nul >nul 2>nul
endlocal
if not "%ERRORLEVEL%"=="0" goto own
exit /b %O2B_CODE%
:own
"%O2B_BUN%" run %O2B_FLAGS% "%O2B_ROOT%\src\cli\main.ts" %*
exit /b %ERRORLEVEL%
