/**
 * Global bun:test preload (registered in bunfig.toml).
 *
 * Makes the whole suite hermetic: no test reads or writes the developer's
 * real config, vault, store or per-user directories, and no test sees what
 * an earlier file left behind in process-wide state.
 *
 * What every test process gets (design D14 items 1 and 16, task 2.10):
 *
 *  - **No vault.** The default config (`OPEN_SECOND_BRAIN_CONFIG`) is an
 *    empty throwaway file, as on a machine with no vault configured, and
 *    an exported `VAULT_DIR` (or `OPEN_SECOND_BRAIN_VAULT`) is dropped. A test
 *    that needs a vault makes one with `makeTestVault()`
 *    (`tests/helpers/test-vault.ts`) or points the variable at its own
 *    config. A vault without `Brain/` is store-only (D14.1); a test of the
 *    legacy layout creates `Brain/` in its vault.
 *  - **Content repairs off.** `O2B_REPAIRS_OFF` is `all` (the repairs'
 *    own kill switch), so no start a test drives spawns a repair worker.
 *  - **A device id.** `O2B_DEVICE_ID` is `test-device`, so every brain
 *    store write has a device to name its shards by, and the legacy
 *    per-device ledgers are sharded the way a real machine shards them. A
 *    test that needs "no device id" (or the un-sharded legacy file names)
 *    sets `O2B_DEVICE_ID=""` itself (`tests/helpers/device-id.ts`).
 *  - **No store, at a root of this run.** `OPEN_SECOND_BRAIN_STORE_ROOT`
 *    names a directory of this run that does not exist. The preload does
 *    NOT create a store: one store shared by every file of the process
 *    would carry one test's records into the next test's reads, and a
 *    store found at the root also moves the search index into the store's
 *    device-local state for every search test. A test whose writes go to
 *    the store makes a store of its own with `makeTestStore()`
 *    (`tests/helpers/test-store.ts`): one `o2b store init` at a temp root,
 *    a few milliseconds, paid only by the tests that need it. A test that
 *    needs "no store" needs nothing.
 *  - **Sandboxed per-user directories.** `XDG_STATE_HOME`, `XDG_DATA_HOME`
 *    (POSIX) and `LOCALAPPDATA`/`APPDATA` (Windows) are roots of this run,
 *    so device-local state (store identity, the store-only marker, the
 *    machine state of a bare vault) never reaches `~/.local/state`,
 *    `~/.local/share` or `%LOCALAPPDATA%`.
 *  - **Per-test resets** of process-wide memos: the origin channel and
 *    the machine-state cache, and of the two device-local fail-open
 *    counters of store writes (`store-write.json` and `dual-write.json`),
 *    which every test of the process would otherwise share (a write that
 *    did not land in one test is a doctor finding in the next).
 *
 *  - **A guard on the real per-user directories.** Open Second Brain's own
 *    config, data, state and cache directories and the host agents' homes
 *    (`~/.claude`, `~/.codex` and the rest), resolved from the environment
 *    the process started with, are compared after every test (new entries,
 *    and content changes of the few control files the product edits in
 *    place). A change that names a temp root of this run fails the test;
 *    one that does not fails it on CI and is listed at the end of the run
 *    elsewhere, since a live process may have made it
 *    (`tests/helpers/real-home-guard.ts`).
 *  - **A guard on shell runs.** A command run in a real shell through
 *    `runShellCase` (`tests/helpers/shell-case.ts`) that is still alive
 *    when its test ends is killed with its process group, and the test
 *    fails. Only the groups that helper started are looked at.
 *
 * Every override reaches this process and children spawned with an
 * explicit `env: { ...process.env }`. A test that needs another value sets
 * the variable itself. The roots that hold user data (the config file, the
 * device-local state and data dirs, the Windows app-data roots and the
 * dedup cache) are replaced even when the run exports them: an exported
 * `XDG_STATE_HOME` on a developer machine names the real one, and the
 * suite must never write there. Other variables a run exports are kept.
 */
import { afterAll, afterEach, beforeEach } from "bun:test";
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { clearOriginChannel } from "../src/core/origin-channel.ts";
import { forgetMachineStateCache } from "../src/core/state/machine-state.ts";
import { dualWriteStatusPath } from "../src/core/store/store-paths.ts";
import { storeWriteStatusPath } from "../src/core/store/store-write.ts";
import { TEST_PRELOAD_ENV } from "../src/core/store/test-isolation.ts";
import { removeCompileCache } from "./helpers/compile-cache-removal.ts";
import { installInflightRecorder } from "./helpers/inflight-recorder.ts";
import { envLeak, guardedEnv } from "./helpers/env-leak-guard.ts";
import { handOff } from "./helpers/preload-handoff.ts";
import { installRealHomeGuard } from "./helpers/real-home-guard.ts";
import { endShellCaseLeftovers } from "./helpers/shell-case.ts";

// Names this preload needs from modules whose import graphs every test
// file would otherwise pay for at start, spelled out as in the preload
// pattern below (the snapshot timeout, the store migration switch). Each
// is pinned to its defining module by `tests/helpers/setup-constants.test.ts`.
/** `MARKDOWN_NEUTRALIZE_MODE_ENV` of `src/core/brain/text/neutralize-markdown.ts`. */
const MARKDOWN_NEUTRALIZE_MODE_ENV = "OPEN_SECOND_BRAIN_MARKDOWN_NEUTRALIZE_MODE";
/** `DEFAULT_STORE_ROOT_ENV` of `tests/helpers/test-store.ts`. */
const DEFAULT_STORE_ROOT_ENV = "O2B_TEST_DEFAULT_STORE_ROOT";
/** `TEST_DEVICE_ID` of `tests/helpers/test-vault.ts`. */
const TEST_DEVICE_ID = "test-device";

// Before any override below: the guard resolves the developer's real
// per-user directories from the environment the process started with (a
// child spawned with `Bun.spawn` without an `env` resolves every default
// from that same environment, not from the sandbox set up below). Every
// temp root made below is handed to `attributeTo`: a change there that
// names one was written by this process tree and fails the test; any other
// change fails it only on CI and is otherwise listed at the end of the run.
const realHomeGuard = installRealHomeGuard({ ...process.env });

// The mark of this preload: a store write from a test runner without it is
// refused before anything is written (`src/core/store/test-isolation.ts`),
// so a test file run from another directory never reaches the real store.
// Children spawned with this environment carry it too.
process.env[TEST_PRELOAD_ENV] = "1";

// The origin channel (`src/core/origin-channel.ts`) is process-scoped by
// design: an entry point claims it once and every record written under
// that process carries it. Bun runs many test files in ONE process, so a
// file that invokes `main()` leaves `cli` claimed for every file that
// runs after it - and a byte-identity golden over a log line, a signal or
// a continuity record would then pass or fail on file ORDER.
//
// Unclaiming before each test makes the default deterministic (`unset`,
// the explicit literal for "no entry point claimed this process") without
// pinning a real channel that would hide the difference. A test that
// wants a channel claims it, exactly as the entry point does. Registered
// here rather than in each suite for the same reason `O2B_DEVICE_ID` is
// pinned below: a hermeticity rule every file needs is not a rule every
// file should have to remember.
//
// The machine-state module caches store ids and the state it adopted or
// restored (`state/machine-state.ts`), keyed by paths a test removes in
// its teardown, so a memo outliving its test can only answer for a store
// that no longer exists; forgetting it per test keeps a file's answer
// independent of the files before it. The store-only predicate's memo of
// seen switches needs no reset: it only remembers positives, keyed by a
// store root no later test reuses, and a test of what a new process
// answers asks one (`tests/helpers/fresh-process.ts`).
beforeEach(() => {
  clearOriginChannel();
  forgetMachineStateCache();
  rmSync(storeWriteStatusPath(), { force: true });
  // The dual-write counter is the same kind of leftover as the one above:
  // a refusal a test counted in the state root this preload gives the
  // process, which the next doctor run of the process reports.
  rmSync(dualWriteStatusPath(), { force: true });
});

// A command a test runs in a real shell goes through `runShellCase`
// (`tests/helpers/shell-case.ts`), which starts it in a process group of
// its own, under a hard deadline, and ends the group when the shell exits.
// A run its test did not await is still alive when the test ends; it is
// ended here, with its whole group, and the test fails naming it. The
// guard looks only at the groups that helper started, never at the
// process table, so nothing another test or the developer runs can trip
// it. A `tee /dev/stdin` that one probe of the pulse gate's cases left
// running burned a core for nine days; the census in
// `tests/helpers/shell-case-census.test.ts` keeps every test that runs a
// shell script it did not write out literally on this path.
afterEach(() => {
  const left = endShellCaseLeftovers();
  if (left.length === 0) return;
  throw new Error(
    `${left.length} shell run(s) outlived the test that started them and were killed ` +
      `with their process group: ${left.join(", ")}. Await runShellCase.`,
  );
});

/**
 * Recursive removal that rides out a transient Windows refusal (EBUSY,
 * EPERM, ENOTEMPTY while a handle is still closing) instead of failing on
 * the first attempt. The retries are a no-op where the first attempt works.
 */
const REMOVE_TREE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;

// The suite runs under a real device id (see the header): a store write
// needs one, and an empty id is the explicit "no device id" a test opts
// into.
if (process.env["O2B_DEVICE_ID"] === undefined) {
  process.env["O2B_DEVICE_ID"] = TEST_DEVICE_ID;
}

// The content repairs are off for the suite through their own kill switch
// (`src/core/repairs/kill-switch.ts`): a session start or a server start a
// test drives would otherwise start a detached repair worker that
// outlives the test and writes into its temp store. A test of the repairs
// turns them on for itself (`tests/core/repairs/helpers.ts`).
process.env["O2B_REPAIRS_OFF"] = "all";

// Under CI's test watchdog, every process writes down which file and test
// it is running, so a run that stops making progress names the test that
// held it (`tests/helpers/inflight-recorder.ts`). Off for a local run.
installInflightRecorder();

// A snapshot shells out to `tar` and `zstd` synchronously, and a child that
// never reports back blocks the whole test process: bun's per-test timeout
// cannot fire on a blocked thread, so the run went silent until the CI job
// timeout. The product bound is fifteen minutes (sized for a large vault);
// the suite's trees are tiny, so a minute here turns such a hang into a
// failure that names the tool. A test of the bound sets it itself. The name
// is spelled out rather than imported, so the preload every file pays for
// does not load the snapshot module's import graph; the snapshot tests pin
// it to `SNAPSHOT_TOOL_TIMEOUT_ENV`.
if (process.env["OPEN_SECOND_BRAIN_SNAPSHOT_TIMEOUT_MS"] === undefined) {
  process.env["OPEN_SECOND_BRAIN_SNAPSHOT_TIMEOUT_MS"] = "60000";
}

// Freshen-on-read starts a detached `o2b search index` whenever a search
// meets an index older than the interval. A test suite must never leave
// background indexers behind, so the default is off here; the tests of the
// feature own the variable while they run.
if (process.env["OPEN_SECOND_BRAIN_SEARCH_FRESHEN_INTERVAL_S"] === undefined) {
  process.env["OPEN_SECOND_BRAIN_SEARCH_FRESHEN_INTERVAL_S"] = "0";
}

// The automatic store migration (default on in the product) starts a
// detached `o2b brain migrate-store --auto` worker at every start on a
// vault with legacy data, which most fixtures are. A test suite must never
// leave background migrations behind, so the default is off here; the tests
// of the feature turn it on while they run. The name is spelled out for the
// reason given above (`AUTO_STORE_MIGRATION_ENV` in `src/core/config.ts`).
if (process.env["OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION"] === undefined) {
  process.env["OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION"] = "false";
}

// The dream session trigger (change `dream-session-trigger`) starts a
// detached `o2b dream run` worker at the first session of a day, at MCP
// `initialize` and at the first tool call of a day, on a brain whose
// dream owner is this device, which a fixture that creates a brain is. A
// test suite must never leave background passes behind, so the default is
// off here; the tests of the feature turn it on while they run. The name
// is spelled out for the reason given above (`DREAM_AUTO_ENV` in
// `src/core/dream/trigger/constants.ts`).
if (process.env["OPEN_SECOND_BRAIN_DREAM_AUTO"] === undefined) {
  process.env["OPEN_SECOND_BRAIN_DREAM_AUTO"] = "false";
}

// The pulse board's watch service (change pulse-repair, design D10.2)
// starts by itself at a session start on a machine on the brain store,
// and the installer sets up an operating-system unit for it. A test suite
// must never leave a background service behind or reach the real service
// manager, so the machine switch is off here; the tests of the feature
// turn it on while they run. The name is spelled out for the reason given
// above (`PULSE_WATCH_AUTO_ENV` in `src/core/pages/pulse/watch-unit.ts`).
if (process.env["OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO"] === undefined) {
  process.env["OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO"] = "false";
}

// The view-render hook (change session-start-context, design D10) starts
// the hourly render pass as a detached process at a session start on a
// machine on the brain store. A test suite must never leave a background
// pass behind, so it is off here; the tests of the feature turn it on
// while they run.
if (process.env["OPEN_SECOND_BRAIN_VIEW_WORKER"] === undefined) {
  process.env["OPEN_SECOND_BRAIN_VIEW_WORKER"] = "off";
}

// "Show the board" (change task-board, WP18) starts the platform's opener
// (a browser, Obsidian) or the configured `board_open_command` on a
// desktop session. A test suite must never start one, whatever a developer
// exports, so opening is off here for every test; the tests of the feature
// set the variable to a fake launcher while they run. The name is spelled
// out for the reason given above (`board_open_command`'s twin in
// `src/core/board/machine-settings.ts`).
process.env["OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND"] = "none";

{
  const root = mkdtempSync(join(tmpdir(), "o2b-test-default-"));
  realHomeGuard.attributeTo([root]);
  // A preload's afterAll runs once, after the last file: the throwaway
  // default must not outlive the run that minted it.
  afterAll(() => rmSync(root, REMOVE_TREE));
  // No vault (design D14 item 16): a test that needs one makes it.
  const configPath = join(root, "config.yaml");
  writeFileSync(configPath, "");
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = configPath;
  // The vault resolves from `VAULT_DIR` before the config
  // (`src/core/config.ts` `resolveVault`), and the host-backup hook also
  // reads `OPEN_SECOND_BRAIN_VAULT`: a developer shell that exports either
  // would hand every in-process call the real vault. A test that needs one
  // sets it itself.
  delete process.env["VAULT_DIR"];
  delete process.env["OPEN_SECOND_BRAIN_VAULT"];
}

// A suite started from a declared child session would hand every hook, server
// and CLI run the role of a child. A test of that role sets it itself.
delete process.env["OPEN_SECOND_BRAIN_SESSION_ROLE"];

// Claude Code's profile root and the operator's extra session roots
// (`src/core/runtime/host-facts.ts` `claudeCodeRoots`) decide which real
// transcript folders a session sweep walks. A developer shell that exports
// either (`CLAUDE_CONFIG_DIR`, `OPEN_SECOND_BRAIN_CLAUDE_SESSION_ROOTS`)
// would hand every test - and every child it spawns (a CLI run, a hook, the
// MCP server, a live dream pass) - the operator's real session logs to
// scan. A test that needs a root points the variable at its own directory.
delete process.env["CLAUDE_CONFIG_DIR"];
delete process.env["OPEN_SECOND_BRAIN_CLAUDE_SESSION_ROOTS"];

// The brain store root defaults to a per-user data directory, and a store
// found there moves the search index into the store's device-local state
// (`src/core/store/index-location.ts`). A developer machine that
// holds a real store, or exports OPEN_SECOND_BRAIN_STORE_ROOT to one (a
// documented user setting; an empty export falls back to the default
// root), would then change where every search test's index lives. So the
// suite always points the root at a directory that does not exist: no
// store is in use unless a test creates one and sets the variable itself.
{
  const storeParent = mkdtempSync(join(tmpdir(), "o2b-test-store-root-"));
  realHomeGuard.attributeTo([storeParent]);
  afterAll(() => rmSync(storeParent, REMOVE_TREE));
  process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = join(storeParent, "store");
  // `o2b init --vault` creates the store (design D14 item 1). The CLI
  // harness gives every run that still names this default root a store
  // root of its own (`tests/helpers/run-cli.ts`), so a store one test's
  // init creates is never seen by the next test.
  process.env[DEFAULT_STORE_ROOT_ENV] = join(storeParent, "store");
}

// The device-local state base (`src/core/runtime/platform-dirs.ts`) holds the
// brain store's per-store state, the store-only switch marker and the
// store-write counters. A test that writes the store without pointing
// XDG_STATE_HOME at a temp dir would otherwise put them in the developer's
// real `~/.local/state/open-second-brain/`, and a later doctor run (in a
// test or for real) would report another test's failures. Windows keeps
// that base under %LOCALAPPDATA%, redirected below.
//
// Always replaced, never kept from the run's environment (an exported
// value names the developer's real state).
{
  const stateRoot = mkdtempSync(join(tmpdir(), "o2b-test-state-"));
  realHomeGuard.attributeTo([stateRoot]);
  afterAll(() => rmSync(stateRoot, REMOVE_TREE));
  process.env["XDG_STATE_HOME"] = stateRoot;
}

// The per-user config base (`src/core/runtime/platform-dirs.ts`) holds the default
// config file and the host agents' configs some install adapters fall back
// to (`github-copilot/mcp.json`, `opencode/opencode.json`). The config FILE
// is pinned above, but a test that clears it (or a child that resolves the
// default) and a test that sandboxes only HOME would otherwise reach the
// developer's real `~/.config`: an exported XDG_CONFIG_HOME names it, and
// with none exported the base falls back to `os.homedir()`, which Bun fixes
// at process start, so an in-process `process.env.HOME` does not move it.
// Windows keeps the base under %LOCALAPPDATA%, redirected below, unless
// XDG_CONFIG_HOME is set, which this pin covers too.
//
// Always replaced, like the state root above. A test that sandboxes HOME
// and wants the base under it sets the variable itself (the CLI harness
// does that for a caller that passes HOME, `tests/helpers/run-cli.ts`).
{
  const configRoot = mkdtempSync(join(tmpdir(), "o2b-test-config-"));
  realHomeGuard.attributeTo([configRoot]);
  afterAll(() => rmSync(configRoot, REMOVE_TREE));
  process.env["XDG_CONFIG_HOME"] = configRoot;
}

// The per-user data base (`src/core/runtime/platform-dirs.ts`) is where the brain
// store root and the OpenCode session spool default to. The store root is
// pinned above, but a test that clears the variable (an empty export falls
// back to the default root) or a spool writer would otherwise reach the
// developer's real `~/.local/share/open-second-brain/`. Windows keeps it
// under %LOCALAPPDATA%, redirected below.
//
// Always replaced, like the state root above.
{
  const dataRoot = mkdtempSync(join(tmpdir(), "o2b-test-data-"));
  realHomeGuard.attributeTo([dataRoot]);
  afterAll(() => rmSync(dataRoot, REMOVE_TREE));
  process.env["XDG_DATA_HOME"] = dataRoot;
}

// Windows keeps the per-user config/state/cache roots under
// `%LOCALAPPDATA%` (and a few host-agent roots, e.g. Cursor's sessions,
// under `%APPDATA%`) - see `src/core/runtime/platform-dirs.ts`. Suites isolate
// themselves the POSIX way, by pointing HOME or XDG_* at a temp dir; on
// Windows a HOME-only redirect leaves `%LOCALAPPDATA%` naming the
// operator's REAL profile, and a test that mints a device id or an
// installation secret writes it into the real
// `%LOCALAPPDATA%\open-second-brain\config.yaml`. Redirecting both roots to
// a throwaway directory for the whole process gives Windows the same
// safe default the XDG layout gets from a temp HOME. A test that needs a
// specific root still sets the variable itself.
//
// Like every override in this file, it reaches only this process and
// children spawned with an explicit `env: { ...process.env }`: Bun hands a
// child without one the environment the process started with.
if (process.platform === "win32") {
  const appRoot = mkdtempSync(join(tmpdir(), "o2b-test-appdata-"));
  realHomeGuard.attributeTo([appRoot]);
  afterAll(() => rmSync(appRoot, REMOVE_TREE));
  for (const name of ["LOCALAPPDATA", "APPDATA"] as const) {
    const dir = join(appRoot, name);
    mkdirSync(dir, { recursive: true });
    process.env[name] = dir;
  }
}

// The signal dedup index keeps a machine-local cache under the user cache
// directory (`src/core/audit/dedup-index-cache.ts`). Every capture test
// would otherwise leave one file per throwaway vault in the developer's
// real cache, so the suite points it at a root of its own.
// Always replaced, like the state root above.
{
  const cacheRoot = mkdtempSync(join(tmpdir(), "o2b-test-dedup-cache-"));
  realHomeGuard.attributeTo([cacheRoot]);
  afterAll(() => rmSync(cacheRoot, REMOVE_TREE));
  process.env["OPEN_SECOND_BRAIN_DEDUP_CACHE_DIR"] = cacheRoot;
}

// The `install --check` handshake asks a host what it registered by running
// its real CLI (`codex mcp list`, `copilot mcp list`). The Copilot CLI ships
// a Node runtime of its own that enables the V8 compile cache, and with
// NODE_COMPILE_CACHE unset Node defaults that to `<tmpdir>/node-compile-cache`
// - under the inherited TMPDIR, which below is the guarded per-run root. On
// a machine with copilot installed (none on CI, where the probe skips as
// binary-missing) the run then failed blaming a temp entry no test minted.
// The foreign runtime honors Node's own variable, so the suite points the
// cache at a root of its own: the write lands where the leftover guard does
// not look, and the guard itself stays as strict as it was - every other
// leftover still fails the run.
//
// Bun honors the variable too and writes its cache while a process ends, so a
// detached child can write into this root after its test, during the removal.
// The removal waits for that a short time (`tests/helpers/compile-cache-removal.ts`).
// The roots above hold what the product writes: a late write there is a fault
// of the test that did not wait for it. It fails the run where `rmSync` reports
// a folder it left, as Bun 1.5 does and Bun 1.4 does not.
if (process.env["NODE_COMPILE_CACHE"] === undefined) {
  const nodeCacheRoot = mkdtempSync(join(tmpdir(), "o2b-test-node-compile-cache-"));
  realHomeGuard.attributeTo([nodeCacheRoot]);
  afterAll(async () => void (await removeCompileCache(nodeCacheRoot)));
  process.env["NODE_COMPILE_CACHE"] = nodeCacheRoot;
}

// The embedding settings resolve from `OPEN_SECOND_BRAIN_EMBEDDING_*`
// twins of the config keys (model, provider, key, price pair, cost gate).
// A developer who exports one for daily use would otherwise change what
// every config-resolving test means, so the suite starts without them. A
// run that wants them kept sets `O2B_TEST_KEEP_EMBEDDING_ENV=1`; a test
// that needs one sets it itself.
if (process.env["O2B_TEST_KEEP_EMBEDDING_ENV"] !== "1") {
  for (const name of Object.keys(process.env)) {
    if (name.startsWith("OPEN_SECOND_BRAIN_EMBEDDING_")) delete process.env[name];
  }
}

// The markdown neutralization gate resolves from an env twin of its
// config key (`neutralize-markdown.ts`), and the default posture of a
// dozen seam and doctor tests depends on it staying `off`. A developer
// who exports it for daily use would flip what those tests mean, so the
// suite starts without it - the same sweep the embedding twins get. A
// run that wants it kept sets `O2B_TEST_KEEP_NEUTRALIZE_MODE_ENV=1`; a
// test that needs a mode sets it itself.
if (
  process.env["O2B_TEST_KEEP_NEUTRALIZE_MODE_ENV"] !== "1" &&
  process.env[MARKDOWN_NEUTRALIZE_MODE_ENV] !== undefined
) {
  delete process.env[MARKDOWN_NEUTRALIZE_MODE_ENV];
}

// The shared mode of the MCP test area (`scripts/test-mcp-modes.ts`, one
// table of two modes over the same files) is installed by a preload of its
// own that only the shared row adds (`tests/helpers/shared-mode-preload.ts`),
// so no other run loads the MCP server at start. It runs after this one and
// attributes its temp roots to this guard, beside the per-run temp root
// below, like the other roots that own their teardown.
handOff({ attributeTo: (roots) => realHomeGuard.attributeTo(roots), outerTmpdir: tmpdir() });

// Every temp entry a test mints lands under ONE per-run root, and the run
// fails if any of them is still there after the last file (issue #194).
//
// `os.tmpdir()` reads TMPDIR (TEMP/TMP on Windows) on every call, so
// redirecting them here reaches every `mkdtempSync(join(tmpdir(), ...))` in
// the suite and every child spawned with `env: { ...process.env }`. Created
// after the roots above, which own their own teardown and live outside it.
//
// The root is removed whether or not the guard fires, so a leaking test
// fails the run instead of filling the temp directory run after run. On
// Windows the leftovers are reported but do not fail the run: a removal
// there can be refused while a just-exited child's handle or a virus scan
// still holds a file, which says nothing about the test's cleanup, and the
// POSIX jobs already enforce the rule for the shared suite.
{
  const runRoot = mkdtempSync(join(tmpdir(), "o2b-run-"));
  realHomeGuard.attributeTo([runRoot]);
  for (const name of ["TMPDIR", "TMP", "TEMP"] as const) process.env[name] = runRoot;
  afterAll(() => {
    let leftovers: string[] = [];
    try {
      leftovers = readdirSync(runRoot).toSorted();
    } catch {
      // Nothing listable is nothing to report; the removal below still runs.
    }
    try {
      rmSync(runRoot, REMOVE_TREE);
    } catch (err) {
      // Windows can refuse the removal while a just-exited child's handle
      // or a scanner still holds a file; that is reported, not fatal.
      if (process.platform !== "win32") throw err;
      console.warn(`warning: could not remove ${runRoot}: ${(err as Error).message}`);
    }
    if (leftovers.length === 0) return;
    const message =
      `${leftovers.length} temp entries outlived the test that made them: ` +
      `${leftovers.join(", ")}. Remove each in afterEach/afterAll ` +
      `(tests/helpers/temp-dir.ts).`;
    if (process.platform === "win32") console.warn(`warning: ${message}`);
    else throw new Error(message);
  });
}

// A test that leaves the store root, the config path, a vault variable or
// a per-user root other than it found them fails by itself, whatever
// files share its process (`tests/helpers/env-leak-guard.ts`). The
// preload's afterEach runs after the file's own, so a teardown that
// restores the value in time passes.
{
  let before = guardedEnv();
  beforeEach(() => {
    before = guardedEnv();
  });
  afterEach(() => {
    const leak = envLeak(before);
    if (leak !== null) throw new Error(leak);
  });
}
