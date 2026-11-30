/**
 * The pulse board's page in the human view (design D6; spec
 * `pulse-page` "The view writer renders one page of the board", "The
 * page shows every group", "The page is protected", "A hand edit is
 * overwritten and never read"): `pulse.md` at the root of the view
 * folder, written by the view writer only, read-only after every render,
 * rewritten by every render pass when its bytes differ, never read back
 * as data.
 */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import * as fs from "node:fs";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
  PULSE_PAGE_LOCK,
  PULSE_REFRESH_LOCK,
  PULSE_STATE_DIR,
  PULSE_STREAM,
  SESSION_ROLE_ENV,
} from "../../../src/core/pulse/constants.ts";
import {
  pulseRead,
  pulseWrite,
  type PulseCaller,
  type PulseWriteAnswer,
} from "../../../src/core/pulse/handler.ts";
import { pulseGroupOf } from "../../../src/core/pulse/identity.ts";
import { readPulseSnapshot } from "../../../src/core/pulse/snapshot.ts";
import { LOCK_WAIT_BUDGET_ENV } from "../../../src/core/brain/sync-lockfile.ts";
import { RACY_WINDOW_MS } from "../../../src/core/fs-stamp.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { openStore, type StoreHandle } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store/store-paths.ts";
import { allRecords, catchUp } from "../../../src/core/view/catch-up.ts";
import {
  LEGACY_VIEW_DEFAULT_DIR,
  VIEW_PULSE_MARKER,
  VIEW_PULSE_PAGE,
  VIEW_DEFAULT_DIR,
  VIEW_TARGET_ENV,
} from "../../../src/core/view/constants.ts";
import { passPulsePage } from "../../../src/core/view/pulse-page.ts";
import { runViewPass, type ViewPassOptions } from "../../../src/core/view/render.ts";
import { resolveViewTarget } from "../../../src/core/view/target.ts";
import { claimViewWriter } from "../../../src/core/view/writer.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { appendForeignItem } from "../pulse/fixtures/foreign-item.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const DEVICE = "dev-a";
const IS_WINDOWS = process.platform === "win32";
const mkTemp = tempDirs();

let store: TestStore;
let handle: StoreHandle;
let parent: string;
let view: string;
let config: string;
const savedTarget = process.env[VIEW_TARGET_ENV];

/** A machine config naming `lines` (`view_target` and the like) in the test's folder. */
function machineConfig(name: string, lines: string): string {
  const path = join(parent, name);
  writeFileSync(path, lines);
  return path;
}

/** One render pass on this machine. */
function pass(options: Partial<ViewPassOptions> = {}): ReturnType<typeof runViewPass> {
  return runViewPass(handle, {
    target: view,
    vault: null,
    agent: "t",
    configPath: config,
    ...options,
  });
}

beforeEach(() => {
  delete process.env[VIEW_TARGET_ENV];
  store = makeTestStore("osb-pulse-page-");
  parent = mkTemp("osb-pulse-page-dir-");
  view = join(parent, "view");
  config = machineConfig("config.yaml", `view_target: ${view}\n`);
  // A board write puts the page only into a view folder that exists; a
  // render pass made it on a machine that writes the view.
  mkdirSync(view, { recursive: true });
  handle = openStore({ root: store.root, device: DEVICE });
  claimViewWriter(handle, { agent: "t", now: Date.now });
  // The claim settles over two passes in a folder of its own; the board's
  // first snapshot is built there too, so the first raise is a change.
  pass({ target: join(parent, "settle") });
  pass({ target: join(parent, "settle") });
});

afterEach(() => {
  setSystemTime();
  store.cleanup();
  delete process.env[SESSION_ROLE_ENV];
  if (savedTarget === undefined) delete process.env[VIEW_TARGET_ENV];
  else process.env[VIEW_TARGET_ENV] = savedTarget;
});

const agent = (group: string | null = "alpha"): PulseCaller => ({
  group,
  agent: "agent-1",
  session: null,
  authority: "agent",
});

function raise(
  summary: string,
  options: { group?: string | null; configPath?: string; device?: string } = {},
): PulseWriteAnswer {
  const answer = withDeviceId(options.device ?? DEVICE, () =>
    pulseWrite(
      {
        caller: agent(options.group === undefined ? "alpha" : options.group),
        configPath: options.configPath ?? config,
      },
      { changes: [{ action: "raise", kind: "question", summary, waiting: "blocked" }] },
    ),
  );
  expect(answer.status).toBe("ok");
  return answer;
}

const page = (dir = view) => join(dir, VIEW_PULSE_PAGE);
const text = (dir = view) => readFileSync(page(dir), "utf8");
const writable = (path: string) => (statSync(path).mode & 0o222) !== 0;

/** The view records a hand edit of a page would have produced. */
function editRecords(): string[] {
  return allRecords(catchUp(handle, Date.now))
    .map((r) => r.kind)
    .filter((k) => k === "view-correction" || k === "view-addition" || k === "view-replaced");
}

describe("the view writer writes the page", () => {
  test("a raise writes pulse.md before the call returns, starting with the marker", () => {
    raise("Which database should the release use?");
    expect(existsSync(page())).toBe(true);
    const lines = text().split("\n");
    expect(lines[0]).toBe(VIEW_PULSE_MARKER);
    expect(text()).toContain("Which database should the release use?");
    expect(text()).toContain("alpha");
  });

  test("a raise writes the page also when a shard of events cannot be read", () => {
    appendRecord(handle, {
      partition: "shared",
      stream: "events",
      kind: "note",
      agent: "a",
      body: { text: "A note of the day." },
    });
    const [shard] = listShards(partitionDir(store.root, "shared"), { stream: "events" });
    rmSync(shard!.path);
    mkdirSync(shard!.path);
    raise("Despite the events shard");
    expect(text()).toContain("Despite the events shard");
  });

  test("a synced item appears after the next board entry point", () => {
    raise("From this machine");
    const machineB = mkTemp("osb-pulse-page-machine-b-");
    const saved = { xdg: process.env["XDG_STATE_HOME"], local: process.env["LOCALAPPDATA"] };
    process.env["XDG_STATE_HOME"] = machineB;
    process.env["LOCALAPPDATA"] = machineB;
    try {
      raise("From the other machine", { device: "dev-b" });
    } finally {
      for (const [key, value] of [
        ["XDG_STATE_HOME", saved.xdg],
        ["LOCALAPPDATA", saved.local],
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    // The other machine is not the view writer: it wrote no page.
    expect(text()).not.toContain("From the other machine");
    withDeviceId(DEVICE, () =>
      pulseRead({ caller: agent(), configPath: config }, { scope: "all" }),
    );
    expect(text()).toContain("From the other machine");
  });

  test("a machine that is not the view writer writes no page", () => {
    // A store no machine renders the view for: this machine is not the writer.
    store.cleanup();
    store = makeTestStore("osb-pulse-page-other-");
    handle = openStore({ root: store.root, device: DEVICE });
    raise("First, the baseline");
    raise("Second, a change");
    withDeviceId(DEVICE, () =>
      pulseRead({ caller: agent(), configPath: config }, { scope: "all" }),
    );
    expect(existsSync(page())).toBe(false);
  });

  test("a machine with no view folder writes no page", () => {
    const none = machineConfig("no-view.yaml", "view_target: none\n");
    raise("Nowhere to go", { configPath: none });
    expect(existsSync(page())).toBe(false);
  });

  test("groups of a linked project and of an unlinked repository both appear", () => {
    const vault = join(parent, "vault");
    const linked = join(parent, "work", "alpha-app");
    const repo = join(parent, "work", "beta-tools");
    mkdirSync(join(vault, "Brain"), { recursive: true });
    mkdirSync(linked, { recursive: true });
    mkdirSync(join(repo, ".git"), { recursive: true });
    writeFileSync(join(linked, ".o2b-vault.json"), JSON.stringify({ vault }));
    const linkedGroup = pulseGroupOf(linked, vault);
    const repoGroup = pulseGroupOf(join(repo, "src"), vault);
    expect(linkedGroup).not.toBeNull();
    expect(repoGroup).toBe("beta-tools");
    raise("Linked project item", { group: linkedGroup });
    raise("Repository item", { group: repoGroup });
    expect(text()).toContain(`${linkedGroup}`);
    expect(text()).toContain("beta-tools");
    expect(text()).toContain("Linked project item");
    expect(text()).toContain("Repository item");
  });
});

/** Another device's handle on the test store, as a sync tool would deliver its records. */
const devB = (): StoreHandle => openStore({ root: store.root, device: "dev-b" });

describe("agent text on the page", () => {
  test("a summary, work lines and details are written as literal text", () => {
    withDeviceId(DEVICE, () =>
      pulseWrite(
        { caller: agent(), configPath: config },
        {
          lines: { now: "Ship *v2* per [the plan](https://example.com/p)", recent: ["50% %%done"] },
          changes: [
            {
              action: "raise",
              kind: "question",
              summary: "Pick `a` or _b_: see www.example.com",
              waiting: "blocked",
              details: "- first\n- **second**",
            },
          ],
        },
      ),
    );
    const shown = text();
    expect(shown).toContain("Pick \\`a\\` or \\_b\\_\\: see www\\.example\\.com");
    expect(shown).toContain(
      "- now: Ship \\*v2\\* per \\[the plan\\]\\(https\\://example\\.com/p\\)",
    );
    expect(shown).toContain("- recent: 50\\% \\%\\%done");
    expect(shown).toContain("> \\- first\n> \\- \\*\\*second\\*\\*");
  });

  test("a written summary and work line that look like HTML or an image stay literal text", () => {
    withDeviceId(DEVICE, () =>
      pulseWrite(
        { caller: agent(), configPath: config },
        {
          lines: { now: "Fix Promise<void> return", recent: ["![](https://example.com/p.png)"] },
          changes: [
            {
              action: "raise",
              kind: "question",
              summary: 'Pick one <img src="https://example.com/q.png">',
              waiting: "blocked",
            },
          ],
        },
      ),
    );
    const shown = text();
    expect(shown).toContain("Fix Promise\\<void\\> return");
    expect(shown).toContain("\\!\\[\\]\\(https\\://example\\.com/p\\.png\\)");
    expect(shown).toContain("Pick one \\<img src");
    expect(shown).not.toMatch(/(?<!\\)<img/);
    expect(shown).not.toMatch(/(?<!\\)!(?:\\)?\[/);
  });

  test("a record that never passed the write check can load no remote resource", () => {
    raise("The board's own item");
    appendForeignItem(devB(), {
      project: "alpha",
      summary: "Pick ![](https://attacker.example/p.png?d=1)",
      details:
        '<img src="https://attacker.example/q.png">\n![x][r]\n\n[r]: https://attacker.example/r.png',
    });
    withDeviceId(DEVICE, () =>
      pulseRead({ caller: agent(), configPath: config }, { scope: "all" }),
    );
    const shown = text();
    expect(shown).toContain("attacker");
    // Every image opener, tag and link definition stands behind a backslash.
    expect(shown).not.toMatch(/(?<!\\)!(?:\\)?\[/);
    expect(shown).not.toMatch(/(?<!\\)<img/);
    expect(shown).not.toMatch(/^>? ?\[r\]:/m);
    expect(shown).toContain("\\!\\[\\]\\(https\\://attacker");
    expect(shown).toContain("> \\<img src");
  });
});

describe("the page follows the board, not the rebuild", () => {
  test("a rebuild with no visible change writes the same bytes", () => {
    raise("Nothing visible changes after this");
    pass();
    const before = text();
    // Another device's slot claim changes nothing on the board, but its
    // shard is new, so the next entry point rebuilds the snapshot.
    appendRecord(devB(), {
      partition: "shared",
      stream: PULSE_STREAM,
      kind: "pulse-slot",
      agent: "agent-b",
      body: { ref: "01KB00000000000000000000C9", slot: 1, replaces: null, authority: "agent" },
    });
    setSystemTime(new Date(Date.now() + 5_000));
    const read = withDeviceId(DEVICE, () =>
      pulseRead({ caller: agent(), configPath: config }, { scope: "all" }),
    );
    expect(read.status).toBe("ok");
    pass();
    expect(text()).toBe(before);
    expect(before).toContain("Last change ");
  });

  test("a pass holding an older snapshot leaves the newer page in place", () => {
    raise("First");
    const older = readPulseSnapshot(handle);
    expect(older).not.toBeNull();
    raise("Second, newer");
    expect(text()).toContain("Second, newer");
    passPulsePage(handle, view, older!, new Map(), () => readPulseSnapshot(handle));
    expect(text()).toContain("Second, newer");
  });
});

describe("the page within a pass's budget", () => {
  test("a pass already told to stop writes no page", () => {
    const none = machineConfig("no-view.yaml", "view_target: none\n");
    raise("Not yet rendered", { configPath: none });
    rmSync(view, { recursive: true, force: true });
    pass({ shouldStop: () => true });
    expect(existsSync(page())).toBe(false);
    pass();
    expect(text()).toContain("Not yet rendered");
  });

  test("a pass with a deadline waits for a busy board lock only until it", () => {
    raise("Before the busy lock");
    appendForeignItem(devB(), { project: "alpha", summary: "Arrives during the busy lock" });
    const release = acquireDirLock(
      join(handle.deviceStateDir, PULSE_STATE_DIR, PULSE_REFRESH_LOCK),
      { staleMs: STORE_LOCK_STALE_MS, budgetMs: 0, label: "store lock", remedy: "-" },
    );
    const savedWait = process.env[LOCK_WAIT_BUDGET_ENV];
    process.env[LOCK_WAIT_BUDGET_ENV] = "20000";
    try {
      const started = Date.now();
      pass({ deadlineMs: Date.now() + 100 });
      expect(Date.now() - started).toBeLessThan(10_000);
    } finally {
      if (savedWait === undefined) delete process.env[LOCK_WAIT_BUDGET_ENV];
      else process.env[LOCK_WAIT_BUDGET_ENV] = savedWait;
      release();
    }
    // The snapshot on disk was rendered: the item that arrived waits for the next pass.
    expect(text()).not.toContain("Arrives during the busy lock");
    pass();
    expect(text()).toContain("Arrives during the busy lock");
  });
});

describe("the page within a pass's budget", () => {
  test("a pass with a deadline waits for a busy page lock only until it; the next pass writes the page", () => {
    const BUDGET_MS = 100;
    raise("Before the busy page lock");
    appendForeignItem(devB(), { project: "alpha", summary: "Arrives during the busy page lock" });
    const release = acquireDirLock(join(handle.deviceStateDir, PULSE_STATE_DIR, PULSE_PAGE_LOCK), {
      staleMs: STORE_LOCK_STALE_MS,
      budgetMs: 0,
      label: "store lock",
      remedy: "-",
    });
    const savedWait = process.env[LOCK_WAIT_BUDGET_ENV];
    process.env[LOCK_WAIT_BUDGET_ENV] = "1200";
    try {
      const started = Date.now();
      pass({ deadlineMs: started + BUDGET_MS });
      expect(Date.now() - started).toBeLessThan(BUDGET_MS + 300);
    } finally {
      if (savedWait === undefined) delete process.env[LOCK_WAIT_BUDGET_ENV];
      else process.env[LOCK_WAIT_BUDGET_ENV] = savedWait;
      release();
    }
    // The snapshot on disk was rendered; the page stayed as it was.
    expect(text()).not.toContain("Arrives during the busy page lock");
    pass();
    expect(text()).toContain("Arrives during the busy page lock");
  });
});

describe("the page is protected", () => {
  test("after a render the page carries no write bit", () => {
    raise("Read-only please");
    expect(statSync(page()).mode & 0o222).toBe(0);
  });

  test("a change while the page is read-only replaces it and leaves it read-only", () => {
    raise("First item");
    expect(writable(page())).toBe(false);
    raise("Second item");
    expect(text()).toContain("Second item");
    expect(writable(page())).toBe(false);
  });

  test("a hand edit is overwritten by the next pass and stored nowhere", () => {
    raise("The board's own words");
    const before = text();
    chmodSync(page(), 0o644);
    writeFileSync(page(), before.replace("The board's own words", "The owner's edit"));
    const report = pass();
    expect(report.status).toBe("rendered");
    expect(text()).toBe(before);
    expect(writable(page())).toBe(false);
    expect(editRecords()).toEqual([]);
    expect(
      report.status === "rendered" && report.pages.some((p) => p.page === VIEW_PULSE_PAGE),
    ).toBe(false);
  });

  test("o2b view render --config restores the page in the folder that file names", async () => {
    raise("Restored by the command");
    const before = text();
    chmodSync(page(), 0o644);
    writeFileSync(page(), `${VIEW_PULSE_MARKER}\nedited by hand\n`);
    const unrelated = machineConfig("unrelated.yaml", "view_target: none\n");
    const run = await runCli(["view", "render", "--config", config], {
      env: {
        OPEN_SECOND_BRAIN_STORE_ROOT: store.root,
        O2B_DEVICE_ID: DEVICE,
        HOME: join(parent, "home"),
        XDG_STATE_HOME: process.env["XDG_STATE_HOME"] ?? join(parent, "state"),
        LOCALAPPDATA: process.env["LOCALAPPDATA"] ?? join(parent, "state"),
        OPEN_SECOND_BRAIN_CONFIG: unrelated,
      },
    });
    expect(run.returncode).toBe(0);
    expect(text()).toBe(before);
  });

  test("an idle pass reads no page file; the pass after a hand edit reads and restores it", () => {
    raise("Idle board");
    pass();
    // The page's stat is kept once the clock has moved past the racy window.
    setSystemTime(new Date(Date.now() + RACY_WINDOW_MS + 1_000));
    pass();
    const rendered = text();
    const read = spyOn(fs, "readFileSync");
    const opened = spyOn(fs, "openSync");
    try {
      pass();
      const touched = () => [...read.mock.calls, ...opened.mock.calls].map((c) => String(c[0]));
      expect(touched().filter((p) => p === page())).toEqual([]);
      chmodSync(page(), 0o644);
      fs.writeFileSync(page(), `${VIEW_PULSE_MARKER}\nedited by hand\n`);
      read.mockClear();
      opened.mockClear();
      pass();
      expect(touched()).toContain(page());
    } finally {
      read.mockRestore();
      opened.mockRestore();
    }
    expect(text()).toBe(rendered);
  });

  test("a conflict copy beside the page is left untouched", () => {
    raise("With a copy beside it");
    const copy = join(view, "pulse (conflicted copy 2026-01-02).md");
    writeFileSync(copy, "a copy a sync tool made\n");
    raise("Another change");
    pass();
    expect(readFileSync(copy, "utf8")).toBe("a copy a sync tool made\n");
    expect(editRecords()).toEqual([]);
  });

  test.skipIf(IS_WINDOWS)("the page path through a link is refused", () => {
    raise("Before the link");
    const elsewhere = join(parent, "elsewhere.md");
    writeFileSync(elsewhere, "not the view's\n");
    chmodSync(page(), 0o644);
    rmSync(page());
    symlinkSync(elsewhere, page());
    raise("Through the link");
    pass();
    expect(readFileSync(elsewhere, "utf8")).toBe("not the view's\n");
    expect(lstatSync(page()).isSymbolicLink()).toBe(true);
  });
});

/** The pass's report line for the pulse board's page, if it has one. */
function pageReport(report: ReturnType<typeof runViewPass>) {
  return report.status === "rendered"
    ? report.pages.find((p) => p.page === VIEW_PULSE_PAGE)
    : undefined;
}

describe("a note of the owner's own at the page path", () => {
  const NOTE = "# What needs my attention\n\n- call the bank\n";

  /**
   * The owner's note at `pulse.md`, created read-only so a writer that
   * made it writable would show. No access is meant to fail on it, so it
   * holds for root and on Windows (the read-only attribute) alike.
   */
  function ownNote(dir = view): void {
    writeFileSync(page(dir), NOTE, { mode: 0o444 });
  }

  test("survives a board write and a render pass byte for byte, and the pass says so", () => {
    ownNote();
    raise("Written while the note is there");
    expect(readFileSync(page())).toEqual(Buffer.from(NOTE));
    const report = pass();
    expect(readFileSync(page())).toEqual(Buffer.from(NOTE));
    expect(writable(page())).toBe(false);
    expect(pageReport(report)).toMatchObject({ page: VIEW_PULSE_PAGE, status: "refused" });
    expect(pageReport(report)?.detail).toContain("note of your own");
    // A second pass checks again: nothing was kept as rendered.
    expect(pageReport(pass())?.status).toBe("refused");
    expect(readFileSync(page())).toEqual(Buffer.from(NOTE));
    expect(editRecords()).toEqual([]);
  });

  test("the page appears once the note is moved away", () => {
    ownNote();
    raise("Waiting behind the note");
    expect(pageReport(pass())?.status).toBe("refused");
    fs.renameSync(page(), join(parent, "my-pulse.md"));
    const report = pass();
    expect(text().split("\n")[0]).toBe(VIEW_PULSE_MARKER);
    expect(text()).toContain("Waiting behind the note");
    expect(pageReport(report)).toBeUndefined();
    expect(readFileSync(join(parent, "my-pulse.md"), "utf8")).toBe(NOTE);
  });

  test("o2b view render names the note in its result", async () => {
    ownNote();
    raise("Behind the note, by the command");
    const env = {
      OPEN_SECOND_BRAIN_STORE_ROOT: store.root,
      O2B_DEVICE_ID: DEVICE,
      HOME: join(parent, "home"),
      XDG_STATE_HOME: process.env["XDG_STATE_HOME"] ?? join(parent, "state"),
      LOCALAPPDATA: process.env["LOCALAPPDATA"] ?? join(parent, "state"),
    };
    const run = await runCli(["view", "render", "--config", config], { env });
    expect(run.returncode).toBe(0);
    expect(run.stdout).toContain(`${VIEW_PULSE_PAGE}: refused (`);
    expect(run.stdout).toContain("note of your own");
    const json = await runCli(["view", "render", "--config", config, "--json"], { env });
    expect(json.returncode).toBe(0);
    const pages = (JSON.parse(json.stdout) as { pages: Array<{ page: string; status: string }> })
      .pages;
    expect(pages.find((p) => p.page === VIEW_PULSE_PAGE)?.status).toBe("refused");
    expect(readFileSync(page())).toEqual(Buffer.from(NOTE));
  });

  test("the move of the default folder never removes it from the legacy folder", () => {
    const vault = join(parent, "vault");
    mkdirSync(vault, { recursive: true });
    const vaultConfig = machineConfig("vault.yaml", `vault: ${vault}\n`);
    raise("Moves without the note", { configPath: vaultConfig });
    expect(defaultPass(vault, vaultConfig).status).toBe("rendered");
    const current = join(vault, VIEW_DEFAULT_DIR);
    const legacy = join(vault, LEGACY_VIEW_DEFAULT_DIR);
    // A sync tool delivers the old folder back, its page replaced by a note.
    cpSync(current, legacy, { recursive: true });
    chmodSync(page(legacy), 0o644);
    rmSync(page(legacy));
    ownNote(legacy);
    expect(defaultPass(vault, vaultConfig).status).toBe("rendered");
    expect(readFileSync(page(legacy))).toEqual(Buffer.from(NOTE));
    expect(writable(page(legacy))).toBe(false);
    expect(text(current)).toContain("Moves without the note");
  });
});

/** One render pass into the default folder of `vault`. */
function defaultPass(vault: string, vaultConfig: string): ReturnType<typeof runViewPass> {
  const target = resolveViewTarget(handle.root, vaultConfig, vault);
  return runViewPass(handle, {
    target: target?.dir ?? null,
    ...(target !== null ? { targetOrigin: target.origin } : {}),
    vault,
    agent: "t",
    configPath: vaultConfig,
  });
}

describe("the default folder move", () => {
  test("a pass into the legacy folder, then a default pass, leaves the page in o2b-memory/ only", () => {
    const vault = join(parent, "vault");
    mkdirSync(vault, { recursive: true });
    const vaultConfig = machineConfig("vault.yaml", `vault: ${vault}\n`);
    raise("Moves with the folder");
    const legacy = join(vault, LEGACY_VIEW_DEFAULT_DIR);
    pass({ target: legacy, targetOrigin: "default", vault, configPath: vaultConfig });
    expect(existsSync(page(legacy))).toBe(true);
    expect(defaultPass(vault, vaultConfig).status).toBe("rendered");
    expect(existsSync(legacy)).toBe(false);
    expect(text(join(vault, VIEW_DEFAULT_DIR))).toContain("Moves with the folder");
  });

  test("a board write before the first default pass creates no folder, so the pass still moves the legacy one", () => {
    const vault = join(parent, "vault");
    mkdirSync(vault, { recursive: true });
    const vaultConfig = machineConfig("vault.yaml", `vault: ${vault}\n`);
    const legacy = join(vault, LEGACY_VIEW_DEFAULT_DIR);
    pass({ target: legacy, targetOrigin: "default", vault, configPath: vaultConfig });
    expect(existsSync(legacy)).toBe(true);
    raise("Written before the move", { configPath: vaultConfig });
    expect(existsSync(join(vault, VIEW_DEFAULT_DIR))).toBe(false);
    expect(defaultPass(vault, vaultConfig).status).toBe("rendered");
    expect(existsSync(legacy)).toBe(false);
    expect(text(join(vault, VIEW_DEFAULT_DIR))).toContain("Written before the move");
  });

  test("a read-only page in the legacy folder does not keep it once the new folder holds every page", () => {
    const vault = join(parent, "vault");
    mkdirSync(vault, { recursive: true });
    const vaultConfig = machineConfig("vault.yaml", `vault: ${vault}\n`);
    raise("Read-only in the old folder", { configPath: vaultConfig });
    expect(defaultPass(vault, vaultConfig).status).toBe("rendered");
    const current = join(vault, VIEW_DEFAULT_DIR);
    const legacy = join(vault, LEGACY_VIEW_DEFAULT_DIR);
    // A sync tool delivers the old folder back beside the new one; the copy
    // of the page keeps its read-only mode.
    cpSync(current, legacy, { recursive: true });
    expect(writable(page(legacy))).toBe(false);
    expect(defaultPass(vault, vaultConfig).status).toBe("rendered");
    expect(existsSync(legacy)).toBe(false);
    expect(existsSync(page(current))).toBe(true);
  });
});
