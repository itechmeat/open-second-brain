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
import { pulseProjectOf, type PulseProject } from "../../../src/core/pulse/identity.ts";
import { readPulseSnapshot } from "../../../src/core/pulse/snapshot.ts";
import { LOCK_WAIT_BUDGET_ENV } from "../../../src/core/brain/sync-lockfile.ts";
import { RACY_WINDOW_MS } from "../../../src/core/fs/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { allRecords, catchUp } from "../../../src/core/view/catch-up.ts";
import { PULSE_MOVE_KIND } from "../../../src/core/pulse/constants.ts";
import { buildRecord } from "../../../src/core/store/envelope.ts";
import {
  OUTDATED_MARK_ENTRIES_PER_CHECK,
  OUTDATED_MARK_FORMAT,
  outdatedServersDir,
  writeOutdatedServerMark,
  type OutdatedServerMark,
} from "../../../src/core/pulse/outdated-marks.ts";
import { processStartIdentity } from "../../../src/core/runtime/process-identity.ts";
import {
  commonMarkHtml,
  outsideSpans,
  pageItem,
  pageSnapshot,
} from "../../fixtures/pulse-render-cases.ts";
import { namedBoardRecords } from "../pulse/fixtures/named-board.ts";
import { at as namedAt } from "../pulse/fixtures/records.ts";
import {
  LEGACY_VIEW_DEFAULT_DIR,
  VIEW_PULSE_PAGE,
  VIEW_DEFAULT_DIR,
  VIEW_TARGET_ENV,
} from "../../../src/core/paths/index.ts";
import { VIEW_PULSE_MARKER } from "../../../src/core/view/constants.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { passPulsePage } from "../../../src/core/view/pulse-page.ts";
import { runViewPass, type ViewPassOptions } from "../../../src/core/view/render.ts";
import { resolveViewTarget } from "../../../src/core/config.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import {
  answerRec,
  at,
  closeRec,
  DAY,
  MINUTE,
  itemRec,
  linesRec,
  projectRec,
  raiseRec,
  ref,
  slotRec,
  transitionRec,
} from "../pulse/fixtures/records.ts";
import { appendForeignItem } from "../pulse/fixtures/foreign-item.ts";
import { snapshotOfRecords } from "../pulse/fixtures/board-store.ts";
import { withChangeText } from "../pulse/fixtures/change-text.ts";
import { repoProject } from "../pulse/fixtures/project.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import { PULSE_HOST_FACTS } from "../../../src/core/maintenance/pulse-operations.ts";
import { PULSE_VIEW_OPERATIONS, VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";
import { renderPulsePage } from "../../helpers/pulse-page.ts";
import { linkProject } from "../../helpers/link-project.ts";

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
    pulse: VIEW_PULSE,
    board: VIEW_BOARD,
    rules: VIEW_RULES,
    topics: VIEW_TOPICS,
    target: view,
    vault: null,
    agent: "t",
    configPath: config,
    ...options,
  });
}

beforeEach(() => {
  delete process.env[VIEW_TARGET_ENV];
  store = makeTestStore("o2b-pulse-page-");
  parent = mkTemp("o2b-pulse-page-dir-");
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

const agent = (project: PulseProject | string | null = "alpha"): PulseCaller => ({
  project: typeof project === "string" ? repoProject(project) : project,
  agent: "agent-1",
  // A session of its own: its work lines are kept per session (design D11).
  session: "page-session",
  authority: "agent",
});

function raise(
  summary: string,
  options: { group?: PulseProject | string | null; configPath?: string; device?: string } = {},
): PulseWriteAnswer {
  const answer = withDeviceId(options.device ?? DEVICE, () =>
    pulseWrite(
      {
        view: PULSE_VIEW_OPERATIONS,
        caller: agent(options.group === undefined ? "alpha" : options.group),
        configPath: options.configPath ?? config,
      },
      withChangeText({
        changes: [{ action: "raise", kind: "question", summary, waiting: "blocked" }],
      }),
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
    const machineB = mkTemp("o2b-pulse-page-machine-b-");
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
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: agent(), configPath: config },
        { scope: "all" },
      ),
    );
    expect(text()).toContain("From the other machine");
  });

  test("a machine that is not the view writer writes no page", () => {
    // A store no machine renders the view for: this machine is not the writer.
    store.cleanup();
    store = makeTestStore("o2b-pulse-page-other-");
    handle = openStore({ root: store.root, device: DEVICE });
    raise("First, the baseline");
    raise("Second, a change");
    withDeviceId(DEVICE, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: agent(), configPath: config },
        { scope: "all" },
      ),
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
    linkProject(linked, vault);
    const linkedProject = pulseProjectOf(linked, vault, PULSE_HOST_FACTS);
    const repoProjectOf = pulseProjectOf(join(repo, "src"), vault, PULSE_HOST_FACTS);
    expect(linkedProject).toMatchObject({ origin: "association", key: "alpha-app" });
    expect(repoProjectOf).toMatchObject({ origin: "repository", key: "beta-tools" });
    raise("Linked project item", { group: linkedProject });
    raise("Repository item", { group: repoProjectOf });
    expect(text()).toContain("alpha-app");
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
        { view: PULSE_VIEW_OPERATIONS, caller: agent(), configPath: config },
        withChangeText({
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
        }),
      ),
    );
    const shown = text();
    // Ordinary punctuation is written as written; each Markdown or
    // Obsidian construct is one code span (design D8).
    expect(shown).toContain("Pick `` ` ``a`` ` `` or `_`b`_`: see `www.example.com`");
    expect(shown).toContain("- now: Ship `*`v2`*` per `[the plan](https://example.com/p)`");
    expect(shown).toContain("- recent: 50% `%%done`");
    // The list lines and the marks an author wrote in details are the
    // page's own (changes pulse-notices, D6, and pulse-short-titles, D6).
    expect(shown).toContain("> - first\n> - **second**");
    expect(outsideSpans(shown.replace(/^.*\n/u, ""))).not.toContain("\\");
  });

  test("a written summary and work line that look like HTML or an image stay literal text", () => {
    withDeviceId(DEVICE, () =>
      pulseWrite(
        { view: PULSE_VIEW_OPERATIONS, caller: agent(), configPath: config },
        withChangeText({
          lines: { now: "Fix Promise<void> return", recent: ["![](https://example.com/p.png)"] },
          changes: [
            {
              action: "raise",
              kind: "question",
              summary: 'Pick one <img src="https://example.com/q.png">',
              waiting: "blocked",
            },
          ],
        }),
      ),
    );
    const shown = text();
    expect(shown).toContain("Fix Promise`<void>` return");
    expect(shown).toContain("- recent: `![](https://example.com/p.png)`");
    expect(shown).toContain('Pick one `<img src="https://example.com/q.png">`');
    const outside = outsideSpans(shown.replace(/^.*\n/u, ""));
    expect(outside).not.toContain("<img");
    expect(outside).not.toMatch(/!\[/u);
    expect(outside).not.toContain("\\");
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
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: agent(), configPath: config },
        { scope: "all" },
      ),
    );
    const shown = text();
    expect(shown).toContain("attacker");
    // Every image, tag and link definition sits inside a code span, and
    // nothing outside a span could load. An address in the details is a link
    // to itself, which opens on a press only (change pulse-short-titles).
    expect(shown).toContain("Pick `![](https://attacker.example/p.png?d=1)`");
    expect(shown).toContain(
      '> `<img src="`<https://attacker.example/q.png>">\n> `![x][r]`\n>\n> `[r]: `<https://attacker.example/r.png>',
    );
    const outside = outsideSpans(shown.replace(/^.*\n/u, ""));
    expect(outside).not.toMatch(/!\[|<img|\[r\]:/u);
    expect(outside).not.toContain("\\");
    const html = commonMarkHtml(shown.replace(/^.*\n/u, ""));
    expect(html).not.toMatch(/<img\b/u);
    expect(html).not.toContain("<!--");
    expect([...(html.match(/<a .*?<\/a>/gu) ?? [])]).toEqual(
      ["q", "r"].map((name) => {
        const address = `https://attacker.example/${name}.png`;
        return `<a href="${address}">${address}</a>`;
      }),
    );
  });
});

describe("the page follows the board, not the rebuild", () => {
  test("a rebuild with no visible change writes the same bytes", () => {
    raise("Nothing visible changes after this");
    pass();
    const before = text();
    // Another device's record of a project with nothing on the board
    // changes nothing there, but its shard is new, so the next entry point
    // rebuilds the snapshot. (A 2.2.0 kind would bring the notice of a
    // 2.2.0 writer, design D12.3.)
    appendRecord(devB(), {
      partition: "shared",
      stream: PULSE_STREAM,
      kind: "pulse-project",
      agent: "agent-b",
      body: {
        key: "beta",
        id: "01KB00000000000000000000P9",
        name: "beta",
        letters: "be",
        origin: "repository",
        authority: "agent",
      },
    });
    setSystemTime(new Date(Date.now() + 5_000));
    const read = withDeviceId(DEVICE, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: agent(), configPath: config },
        { scope: "all" },
      ),
    );
    expect(read.status).toBe("ok");
    pass();
    expect(text()).toBe(before);
    expect(before).toContain("Last change: ");
  });

  test("a pass holding an older snapshot leaves the newer page in place", () => {
    raise("First");
    const older = readPulseSnapshot(handle);
    expect(older).not.toBeNull();
    raise("Second, newer");
    expect(text()).toContain("Second, newer");
    passPulsePage(handle, view, older!, new Map(), () => readPulseSnapshot(handle), VIEW_PULSE);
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
    pulse: VIEW_PULSE,
    board: VIEW_BOARD,
    rules: VIEW_RULES,
    topics: VIEW_TOPICS,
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

/**
 * Four groups first written in the order gamma, alpha, delta, beta.
 * alpha holds open items of two slots raised out of number order (the
 * blocked ones not first), an answered item with details, work lines
 * and five closed items closed out of number order.
 */
function layoutRecords() {
  const claimG = ref(at(-9));
  const claimA = ref(at(-7));
  const claimO = ref(at(-6));
  const claimD = ref(at(12));
  const claimB = ref(at(14));
  const a = Array.from({ length: 9 }, (_, n) => ref(at(n)));
  const other = ref(at(-5));
  return [
    slotRec({ ref: claimG, at: at(-9) }),
    itemRec({
      ref: ref(at(-8)),
      claim: claimG,
      n: 1,
      at: at(-8),
      project: "gamma",
      summary: "Gamma first",
    }),
    slotRec({ ref: claimA, at: at(-7), slot: 2, device: "dev-b" }),
    slotRec({ ref: claimO, at: at(-6), slot: 3, device: "dev-e" }),
    itemRec({
      ref: other,
      claim: claimO,
      n: 1,
      at: at(-5),
      device: "dev-e",
      agent: "agent-other",
      summary: "From the other machine",
    }),
    itemRec({
      ref: a[1]!,
      claim: claimA,
      device: "dev-b",
      n: 1,
      at: at(1),
      summary: "First of alpha",
    }),
    itemRec({
      ref: a[2]!,
      claim: claimA,
      device: "dev-b",
      agent: "agent-raiser",
      n: 2,
      at: at(2),
      summary: "Answered one",
      details: "## Plan\n- first",
    }),
    itemRec({
      ref: a[3]!,
      claim: claimA,
      device: "dev-b",
      n: 3,
      at: at(3),
      summary: "Closed last",
    }),
    itemRec({
      ref: a[4]!,
      claim: claimA,
      device: "dev-b",
      n: 4,
      at: at(4),
      summary: "Withdrawn one",
    }),
    itemRec({
      ref: a[5]!,
      claim: claimA,
      device: "dev-b",
      n: 5,
      at: at(5),
      waiting: "continuing",
      meanwhile: "writing the migration",
      deadline: "2026-11-05",
      summary: "Goes on meanwhile",
    }),
    itemRec({
      ref: a[6]!,
      claim: claimA,
      device: "dev-b",
      n: 6,
      at: at(6),
      summary: "Closed sixth",
    }),
    itemRec({
      ref: a[7]!,
      claim: claimA,
      device: "dev-b",
      n: 7,
      at: at(7),
      summary: "Closed seventh",
    }),
    itemRec({
      ref: a[8]!,
      claim: claimA,
      device: "dev-b",
      n: 8,
      at: at(8),
      summary: "Closed eighth",
    }),
    answerRec({ item: a[2]!, text: "yes, the second", at: at(10) }),
    linesRec({
      now: "Ship the fix",
      recent: ["Reviewed the plan"],
      next: ["Write the report", "Release"],
      at: at(11),
    }),
    slotRec({ ref: claimD, at: at(12), slot: 4, device: "dev-c" }),
    itemRec({
      ref: ref(at(13)),
      claim: claimD,
      n: 1,
      at: at(13),
      device: "dev-c",
      project: "delta",
      summary: "Delta first",
    }),
    slotRec({ ref: claimB, at: at(14), slot: 5, device: "dev-d" }),
    itemRec({
      ref: ref(at(15)),
      claim: claimB,
      n: 1,
      at: at(15),
      device: "dev-d",
      project: "beta",
      summary: "Beta first",
    }),
    closeRec({ item: a[4]!, ref: ref(at(20)), at: at(20), state: "withdrawn" }),
    closeRec({ item: a[8]!, ref: ref(at(25)), at: at(25) }),
    closeRec({ item: a[6]!, ref: ref(at(30)), at: at(30) }),
    closeRec({ item: a[7]!, ref: ref(at(35)), at: at(35) }),
    closeRec({ item: a[3]!, ref: ref(at(45)), at: at(45), answer: "shipped" }),
  ];
}

/**
 * The layout of the page (design D7; spec `pulse-page` "The page is
 * written in the board language with the layout of the owner"; A9, A10):
 * the header line, the groups in the order of their first appearance on
 * the board, and inside a group the open items by number, the answered
 * ones, the work lines, the three most recently closed items and a count
 * of the rest; every fixed word from the language table; no device id.
 */
describe("the layout of the page (design D7)", () => {
  test("the whole page: header counts, groups by first appearance, the order inside a group", () => {
    const rendered = renderPulsePage(snapshotOfRecords(layoutRecords(), at(60)));
    expect(rendered).toBe(
      [
        VIEW_PULSE_MARKER,
        "",
        "# Pulse board",
        "",
        "Last change: 2026-11-02 09:45 UTC. 6 waiting for the owner, " +
          "0 news, 6 blocking work, 5 closed recently.",
        "",
        "## gamma",
        "",
        "=1 open · question · blocked · agent-1 · since 2026-11-02: Gamma first",
        "",
        "## alpha",
        "",
        "=2.1 open · question · blocked · agent-1 · since 2026-11-02: First of alpha",
        "",
        "=2.5 open · question · continuing · agent-1 · since 2026-11-02 · by 2026-11-05: Goes on meanwhile",
        "Meanwhile: writing the migration",
        "",
        "=3.1 open · question · blocked · agent-other · since 2026-11-02: From the other machine",
        "",
        "=2.2 answered (waits for the agent) · question · blocked · agent-raiser · since 2026-11-02: Answered one",
        "> #### Plan",
        ">",
        "> - first",
        "",
        "- now: Ship the fix",
        "- recent: Reviewed the plan",
        "- next: Write the report",
        "- next: Release",
        "",
        "=2.3 done 2026-11-02 · question: Closed last — answer: shipped",
        "",
        "=2.7 done 2026-11-02 · question: Closed seventh",
        "",
        "=2.6 done 2026-11-02 · question: Closed sixth",
        "",
        "2 more closed",
        "",
        "## delta",
        "",
        "=4.1 open · question · blocked · agent-1 · since 2026-11-02: Delta first",
        "",
        "## beta",
        "",
        "=5.1 open · question · blocked · agent-1 · since 2026-11-02: Beta first",
        "",
        "## Outside projects",
        "",
      ].join("\n"),
    );
    // Nothing renders across an item: no item line is a lazy continuation
    // of a quote or a list, and the page holds no list but the work lines
    // and the one list line of the answered item's details.
    const html = commonMarkHtml(rendered.replace(/^.*\n/u, ""));
    expect(html.match(/<li>/gu)?.length).toBe(5);
    expect(html.match(/<blockquote>/gu)?.length).toBe(1);
    expect(html).toContain("<p>=2.7 done");
  });

  test("2.2.0 numbers before tokens in a group; outside projects last, under its name, by q", () => {
    // The 2.2.0 records first, as an updated machine finds them (a 2.2.0
    // record after the newest updated one would bring the notice, D12.3).
    const claim = ref(at(-3));
    const project = ref(at(2));
    const records = [
      slotRec({ ref: claim, at: at(-3) }),
      itemRec({ ref: ref(at(-2)), claim, n: 3, at: at(-2), summary: "By number" }),
      raiseRec({ at: at(0), item: ref(at(0)), project_id: "outside", n: 1, summary: "Loose" }),
      projectRec({ at: at(2), key: "alpha", id: project, letters: "al" }),
      raiseRec({ at: at(3), item: ref(at(3)), project_id: project, n: 1, summary: "By token" }),
    ];
    const lines = renderPulsePage(snapshotOfRecords(records, at(60)))
      .split("\n")
      .slice(5);
    expect(lines).toEqual([
      "",
      "## alpha",
      "",
      "=3 open · question · blocked · agent-1 · since 2026-11-02: By number",
      "",
      "=al1 open · question · blocked · agent-1 · since 2026-11-02: By token",
      "",
      "## Outside projects",
      "",
      "=q1 open · question · blocked · agent-1 · since 2026-11-02: Loose",
      "",
    ]);
  });

  test("the time of the last change is read to the minute, with its zone named", () => {
    const records = [
      slotRec({ ref: ref(at(-1)), at: at(-1) }),
      linesRec({ now: "late work", at: at(0) + 14 * 60 * MINUTE + 7 * MINUTE + 31_000 }),
    ];
    const header = (language: string) =>
      renderPulsePage(snapshotOfRecords(records, at(0) + DAY, language)).split("\n")[4];
    // Seconds are dropped, never rounded up.
    expect(header("en")).toStartWith("Last change: 2026-11-02 23:07 UTC. ");
    expect(header("fr")).toStartWith("Last change: 2026-11-02 23:07 UTC. ");
    expect(renderPulsePage(snapshotOfRecords([], at(0))).split("\n")[4]).toStartWith(
      "Last change: none. ",
    );
  });

  test("no device id and no machine name is on the page, and the raising agent is", () => {
    const rendered = renderPulsePage(snapshotOfRecords(layoutRecords(), at(60)));
    expect(rendered).not.toMatch(/dev-[a-e]/u);
    expect(rendered).toContain("· agent-other ·");
  });

  test("a stale open item is marked; a closed item is one line with no waiting, deadline or stale mark", () => {
    const claim = ref(at(-1));
    const open = ref(at(0));
    const shut = ref(at(1));
    const records = [
      slotRec({ ref: claim, at: at(-1) }),
      itemRec({ ref: open, claim, n: 1, at: at(0), summary: "Still waiting" }),
      itemRec({ ref: shut, claim, n: 2, at: at(1), deadline: "2026-11-03", summary: "Was due" }),
      closeRec({ item: shut, ref: ref(at(5)), at: at(5), answer: "shipped it" }),
    ];
    const rendered = renderPulsePage(snapshotOfRecords(records, at(0) + 4 * DAY));
    const items = rendered.split("\n").filter((line) => line.startsWith("="));
    expect(items).toEqual([
      "=1 open · question · blocked · agent-1 · since 2026-11-02 · stale: Still waiting",
      "=2 done 2026-11-02 · question: Was due — answer: shipped it",
    ]);
  });

  test("on a board in another language the title and every fixed word are English, the record texts as written; a closed item does not say it waits (A9)", () => {
    const claim = ref(at(-1));
    const ids = Array.from({ length: 5 }, (_, n) => ref(at(n)));
    const records = [
      slotRec({ ref: claim, at: at(-1) }),
      itemRec({
        ref: ids[0]!,
        claim,
        n: 1,
        at: at(0),
        project: "beta",
        summary: "Quelle base retenir pour la version à venir ?",
        details: "Réponse nécessaire avant mercredi.",
      }),
      itemRec({
        ref: ids[1]!,
        claim,
        n: 2,
        at: at(1),
        project: "beta",
        kind: "approval",
        summary: "Peut-on sortir la version vendredi, comme prévu ?",
      }),
      itemRec({
        ref: ids[2]!,
        claim,
        n: 3,
        at: at(2),
        project: "beta",
        summary: "Quel port faut-il ouvrir côté serveur ?",
        deadline: "2026-11-04",
      }),
      itemRec({
        ref: ids[3]!,
        claim,
        n: 4,
        at: at(3),
        agent: "agent-2",
        kind: "action",
        waiting: "continuing",
        meanwhile: "je prépare la migration",
        deadline: "2026-11-06",
        summary: "Renouveler la clé du serveur",
      }),
      itemRec({
        ref: ids[4]!,
        claim,
        n: 5,
        at: at(4),
        kind: "notice",
        summary: "La compilation était rouge",
      }),
      linesRec({
        agent: "agent-2",
        now: "Écriture des tests de la page",
        recent: ["Rapport analysé"],
        next: ["Déploiement de la version"],
        at: at(10),
      }),
      answerRec({ item: ids[1]!, text: "oui, vendredi", at: at(20) }),
      closeRec({ item: ids[2]!, ref: ref(at(25)), at: at(25), answer: "8080" }),
      closeRec({ item: ids[4]!, ref: ref(at(30)), at: at(30), state: "withdrawn" }),
    ];
    const rendered = renderPulsePage(snapshotOfRecords(records, at(60), "fr"));
    expect(rendered).toBe(
      [
        VIEW_PULSE_MARKER,
        "",
        "# Pulse board",
        "",
        "Last change: 2026-11-02 09:30 UTC. 2 waiting for the owner, " +
          "0 news, 2 blocking work, 2 closed recently.",
        "",
        "## beta",
        "",
        "=1 open · question · blocked · agent-1 · since 2026-11-02: Quelle base retenir pour la version à venir ?",
        "> Réponse nécessaire avant mercredi.",
        "",
        "=2 answered (waits for the agent) · approval · blocked · agent-1 · since 2026-11-02: Peut-on sortir la version vendredi, comme prévu ?",
        "",
        "=3 done 2026-11-02 · question: Quel port faut-il ouvrir côté serveur ? — answer: 8080",
        "",
        "## alpha",
        "",
        "=4 open · action · continuing · agent-2 · since 2026-11-02 · by 2026-11-06: Renouveler la clé du serveur",
        "Meanwhile: je prépare la migration",
        "",
        "- now: Écriture des tests de la page",
        "- recent: Rapport analysé",
        "- next: Déploiement de la version",
        "",
        "=5 withdrawn 2026-11-02 · notice: La compilation était rouge",
        "",
        "## Outside projects",
        "",
      ].join("\n"),
    );
    // The record texts are the only letters beyond ASCII on the page: each
    // holds one, and no fixed word does.
    const texts = [
      "Quelle base retenir pour la version à venir ?",
      "Réponse nécessaire avant mercredi.",
      "Peut-on sortir la version vendredi, comme prévu ?",
      "Quel port faut-il ouvrir côté serveur ?",
      "Renouveler la clé du serveur",
      "je prépare la migration",
      "Écriture des tests de la page",
      "Rapport analysé",
      "Déploiement de la version",
      "La compilation était rouge",
    ];
    for (const written of texts) expect(written).toMatch(/(?![A-Za-z])\p{L}/u);
    const fixed = texts.reduce((left, written) => left.replaceAll(written, ""), rendered);
    expect(fixed).not.toMatch(/(?![A-Za-z])\p{L}/u);
  });
});

describe("a named project's heading (change pulse-project-names, D6)", () => {
  const headings = (page: string): string[] =>
    page
      .split("\n")
      .filter((l) => l.startsWith("## "))
      .map((l) => l.slice(3));

  test("is its display name, a project without one its key, and the order is unchanged", () => {
    const named = renderPulsePage(
      snapshotOfRecords(namedBoardRecords(), namedAt(60), "en", { "my-app": "My App" }),
    );
    const plain = renderPulsePage(snapshotOfRecords(namedBoardRecords(), namedAt(60)));
    expect(headings(named)).toEqual(["My App", "site", "zz", "Outside projects"]);
    expect(headings(plain)).toEqual(["my-app", "site", "zz", "Outside projects"]);
    expect(named.replace("## My App", "## my-app")).toBe(plain);
  });

  test("a last project named Aardvark stays last", () => {
    const named = renderPulsePage(
      snapshotOfRecords(namedBoardRecords(), namedAt(60), "en", { site: "Aardvark" }),
    );
    expect(headings(named)).toEqual(["my-app", "Aardvark", "zz", "Outside projects"]);
  });
});

/*
 * The count of the servers that cannot write the board (change
 * stale-session-after-update, design D7.5; spec `pulse-owner-asks` "The
 * pages count the servers that cannot write the board", "A mark counts
 * only while its server lives"): one line under the header in the board
 * language while this machine has live refused servers, none at zero; each
 * page build counts the marks and removes the ones that do not count.
 */
/** A mark of process `pid`, written now. */
const markOf = (pid: number): OutdatedServerMark => ({
  format: OUTDATED_MARK_FORMAT,
  pid,
  started: processStartIdentity(pid),
  running: "2.3.1",
  installed: "2.3.2",
  at: new Date().toISOString(),
});

describe("the line of the outdated servers", () => {
  const NOW = Date.parse("2026-11-30T10:00:00.000Z");
  const EN_ONE =
    "1 outdated Open Second Brain server on the machine that writes this page cannot write " +
    "the board: restart its session.";
  const EN_TWO =
    "2 outdated Open Second Brain servers on the machine that writes this page cannot write " +
    "the board: restart their sessions.";
  test("the line, singular and plural, after the header, English on a board in another language too", () => {
    const en = snapshotOfRecords([], NOW);
    const other = snapshotOfRecords([], NOW, "fr");
    const cases: Array<[typeof en, number, string]> = [
      [en, 1, EN_ONE],
      [en, 2, EN_TWO],
      [other, 1, EN_ONE],
      [other, 2, EN_TWO],
    ];
    for (const [snapshot, n, line] of cases) {
      const lines = renderPulsePage(snapshot, { outdatedServers: n }).split("\n");
      // The marker, a blank line, the title, a blank line, the header, then the line.
      expect(lines.slice(5, 7)).toEqual(["", line]);
    }
  });

  test("no line at zero", () => {
    const snapshot = snapshotOfRecords([], NOW);
    const none = renderPulsePage(snapshot, { outdatedServers: 0 });
    expect(none).toBe(renderPulsePage(snapshot));
    expect(none).not.toContain("outdated");
  });

  // A check that stopped at its bounds having counted none (review of the
  // asks, finding 5): the line says so instead of hiding.
  test("a check that stopped at its bounds having counted none says the count is unknown", () => {
    const en = renderPulsePage(snapshotOfRecords([], NOW), {
      outdatedServers: 0,
      outdatedServersAtLeast: true,
    }).split("\n");
    expect(en.slice(5, 7)).toEqual([
      "",
      "The check of the outdated Open Second Brain servers on the machine that writes this page " +
        "could not be completed: their count is unknown.",
    ]);
  });

  test("a count past the check's bounds says at least", () => {
    const en = renderPulsePage(snapshotOfRecords([], NOW), {
      outdatedServers: 16,
      outdatedServersAtLeast: true,
    }).split("\n");
    expect(en.slice(5, 7)).toEqual([
      "",
      "At least 16 outdated Open Second Brain servers on the machine that writes this page " +
        "cannot write the board: restart their sessions.",
    ]);
  });

  test("a page build counts the live marks and removes the others", async () => {
    const child = Bun.spawn([process.execPath, "-e", "0"], { stdout: "ignore", stderr: "ignore" });
    const ended = markOf(child.pid);
    await child.exited;
    expect(writeOutdatedServerMark(handle, markOf(process.pid))).toBe(true);
    expect(writeOutdatedServerMark(handle, ended)).toBe(true);
    raise("Which database should the release use?");
    expect(text()).toContain(EN_ONE);
    expect(fs.readdirSync(outdatedServersDir(handle))).toEqual([`${process.pid}.json`]);
  });

  // A page build whose check could not read the folder whole (closure review
  // of the asks, findings 5 to 8): at zero the page says the count is unknown.
  test("a page build whose check met more entries than its cap says the count is unknown", () => {
    const dir = outdatedServersDir(handle);
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i <= OUTDATED_MARK_ENTRIES_PER_CHECK; i += 1) {
      fs.writeFileSync(join(dir, `filler-${i}.txt`), "");
    }
    raise("Which database should the release use?");
    expect(text()).toContain(
      "The check of the outdated Open Second Brain servers on the machine that writes this page " +
        "could not be completed: their count is unknown.",
    );
  });
});

/*
 * The notices on the page (change pulse-notices, D6; spec `pulse-page`
 * "The page is written in the board language with the layout of the
 * owner"): the header counts news apart, the open notices stand under one
 * label line, the most recently raised first, every one of them listed,
 * an open notice's line holds no state, waiting, deadline or stale mark,
 * and a notice the owner ended reads as seen with the date.
 */
describe("the notices on the page (change pulse-notices, D6)", () => {
  /** The records of a project `alpha` with the letters `o2b` and its raised items. */
  function alpha(
    plans: ReadonlyArray<{
      readonly n: number;
      readonly kind?: string;
      readonly agent?: string;
      readonly at?: number;
      readonly waiting?: string | null;
      readonly deadline?: string | null;
      readonly summary?: string;
      readonly meanwhile?: string;
    }>,
  ): { readonly records: StoreRecord[]; readonly items: string[] } {
    const start = Math.min(at(0), ...plans.map((plan) => plan.at ?? at(plan.n))) - 1;
    const project = ref(start);
    const items = plans.map((plan) => ref(start + 1000 + plan.n));
    const records = [
      projectRec({ at: start, key: "alpha", id: project, letters: "o2b" }),
      ...plans.map((plan, i) =>
        raiseRec({
          at: plan.at ?? at(plan.n),
          item: items[i]!,
          project_id: project,
          n: plan.n,
          kind: plan.kind,
          agent: plan.agent,
          waiting: plan.waiting,
          deadline: plan.deadline,
          summary: plan.summary,
          meanwhile: plan.meanwhile,
        }),
      ),
    ];
    return { records, items };
  }

  const linesOf = (records: ReadonlyArray<StoreRecord>, language = "en"): string[] =>
    renderPulsePage(snapshotOfRecords(records, at(60), language)).split("\n");

  test("the header counts news apart, in en and in another language", () => {
    const { records, items } = alpha([
      { n: 1, waiting: "blocked" },
      { n: 2, waiting: "continuing", meanwhile: "Writing the migration" },
      { n: 3, kind: "notice" },
      { n: 4, kind: "notice" },
      { n: 5, kind: "notice" },
      { n: 6, kind: "notice" },
      { n: 7, kind: "notice" },
      { n: 8, kind: "notice" },
      { n: 9, kind: "notice" },
    ]);
    // The second question goes on meanwhile: the raise carries its meanwhile line.
    records.push(
      ...items
        .slice(5)
        .map((item, i) =>
          transitionRec({ item, op: "closed", at: at(42 + i), text: `Closed ${i}` }),
        ),
    );
    expect(linesOf(records)[4]).toBe(
      "Last change: 2026-11-02 09:45 UTC. " +
        "2 waiting for the owner, 3 news, 1 blocking work, 4 closed recently.",
    );
    expect(linesOf(records, "fr-CA")[4]).toBe(
      "Last change: 2026-11-02 09:45 UTC. " +
        "2 waiting for the owner, 3 news, 1 blocking work, 4 closed recently.",
    );
  });

  test("the notices of a project stand under their label, the most recently raised first", () => {
    const { records, items } = alpha([
      { n: 1, kind: "notice" },
      { n: 2, kind: "notice" },
      { n: 3 },
      { n: 5, kind: "notice" },
      { n: 6, kind: "approval" },
    ]);
    records.push(transitionRec({ item: items[4]!, op: "answered", at: at(30), answer: "7857." }));
    expect(linesOf(records).slice(5)).toEqual([
      "",
      "## alpha",
      "",
      "=o2b3 open · question · blocked · agent-1 · since 2026-11-02: item 3",
      "",
      "=o2b6 answered (waits for the agent) · approval · blocked · agent-1 · since 2026-11-02: item 6",
      "",
      "News: 3",
      "",
      "=o2b5 notice · agent-1 · since 2026-11-02: item 5",
      "",
      "=o2b2 notice · agent-1 · since 2026-11-02: item 2",
      "",
      "=o2b1 notice · agent-1 · since 2026-11-02: item 1",
      "",
      "## Outside projects",
      "",
    ]);
  });

  test("every open notice is listed, fifteen of fifteen, the most recently raised first", () => {
    const { records } = alpha(Array.from({ length: 15 }, (_, i) => ({ n: i + 1, kind: "notice" })));
    const lines = linesOf(records);
    expect(lines).toContain("News: 15");
    expect(lines.filter((line) => /^=o2b\d+ notice · /.test(line))).toHaveLength(15);
    expect(lines.indexOf("=o2b15 notice · agent-1 · since 2026-11-02: item 15")).toBeLessThan(
      lines.indexOf("=o2b1 notice · agent-1 · since 2026-11-02: item 1"),
    );
  });

  test("no label line without notices", () => {
    const { records } = alpha([{ n: 1 }, { n: 2 }]);
    const text = linesOf(records).join("\n");
    expect(text).not.toContain("News:");
  });

  test("a notice the owner ended reads seen with the date, on every board", () => {
    const { records, items } = alpha([
      { n: 1, kind: "notice" },
      { n: 2, kind: "notice" },
    ]);
    records.push(transitionRec({ item: items[0]!, op: "closed", at: at(30), text: "Seen." }));
    records.push(transitionRec({ item: items[1]!, op: "withdrawn", at: at(31), text: "Gone." }));
    expect(linesOf(records).filter((line) => line.startsWith("=o2b"))).toEqual([
      // The closed tail lists the most recently closed first.
      "=o2b2 withdrawn 2026-11-02 · notice: item 2",
      "=o2b1 seen 2026-11-02 · notice: item 1",
    ]);
    expect(linesOf(records, "fr").filter((line) => line.startsWith("=o2b"))).toEqual([
      "=o2b2 withdrawn 2026-11-02 · notice: item 2",
      "=o2b1 seen 2026-11-02 · notice: item 1",
    ]);
  });

  test("a successor's line is followed by Replaces with the current tokens of its predecessors, on every board", () => {
    const { records, items } = alpha([
      { n: 1, kind: "notice" },
      { n: 2, kind: "notice" },
      { n: 3, kind: "notice" },
    ]);
    // The successor's own record carries the whole replacement (design D9.1):
    // the fold ends the predecessors; no withdrawal record is written.
    records.push(
      transitionRec({
        item: items[2]!,
        op: "edited",
        at: at(32),
        replaces: [items[0]!, items[1]!],
      }),
    );
    // One record ends both predecessors at one instant, so the closed
    // tail lists them in number order.
    expect(linesOf(records).filter((line) => /^(=o2b|Replaces)/.test(line))).toEqual([
      "=o2b3 notice · agent-1 · since 2026-11-02: item 3",
      "Replaces: o2b1, o2b2",
      "=o2b1 replaced by o2b3 2026-11-02 · notice: item 1",
      "=o2b2 replaced by o2b3 2026-11-02 · notice: item 2",
    ]);
    expect(linesOf(records, "fr").filter((line) => /^(=o2b|Replaces)/.test(line))).toEqual([
      "=o2b3 notice · agent-1 · since 2026-11-02: item 3",
      "Replaces: o2b1, o2b2",
      "=o2b1 replaced by o2b3 2026-11-02 · notice: item 1",
      "=o2b2 replaced by o2b3 2026-11-02 · notice: item 2",
    ]);
  });

  test("the tokens of a Replaces line are resolved over every group of the board", () => {
    const start = at(0) - 1;
    const alpha = ref(start);
    const beta = ref(start + 1);
    const p1 = ref(start + 1001);
    const p2 = ref(start + 1002);
    const successor = ref(start + 1003);
    const records: StoreRecord[] = [
      projectRec({ at: start, key: "alpha", id: alpha, letters: "o2b" }),
      projectRec({ at: start, key: "beta", id: beta, letters: "bta" }),
      raiseRec({ at: at(1), item: p1, project_id: alpha, n: 1, kind: "notice" }),
      raiseRec({ at: at(2), item: p2, project_id: alpha, n: 2, kind: "notice" }),
      raiseRec({
        at: at(3),
        item: successor,
        project_id: alpha,
        n: 3,
        kind: "notice",
        replaces: [p1, p2],
      }),
      // A predecessor that has moved to another project keeps its frozen
      // link: the Replaces line shows the token it carries now (design D9.2).
      buildRecord({
        hlc: { physical: at(4), counter: 0 },
        device: DEVICE,
        agent: "owner",
        kind: PULSE_MOVE_KIND,
        body: { item: p1, project_id: beta, claim: { n: 1 }, authority: "human" },
      }),
    ];
    // The token of the moved predecessor is its current one in beta; the
    // line of beta's closed item stands in beta's own section, so only
    // its text is asserted here, not its place beside alpha's lines.
    const lines = linesOf(records).filter((line) => /^(=o2b3|=bta|Replaces)/.test(line));
    expect(lines.filter((line) => !line.startsWith("=bta"))).toEqual([
      "=o2b3 notice · agent-1 · since 2026-11-02: item 3",
      "Replaces: bta1, o2b2",
    ]);
    expect(lines).toContain("=bta1 replaced by o2b3 2026-11-02 · notice: item 1");
  });

  test("a Replaces line names a predecessor that has left the board by its token at the replacement", () => {
    // The predecessor is no item of the snapshot any more, so the line
    // shows the token frozen at the replacement, not a current one.
    const snapshot = pageSnapshot([
      {
        project: "alpha",
        items: [
          pageItem("The news", {
            id: "i2",
            number: "o2b3",
            kind: "notice",
            state: "open",
            waiting: null,
            replaces: [
              {
                item: "i1",
                token_at: "o2b1",
                summary: "The old",
                details: null,
                replaced_at: "2026-11-02T09:30:00.000Z",
              },
            ],
          }),
        ],
      },
    ]);
    expect(renderPulsePage(snapshot).split("\n")).toContain("Replaces: o2b1");
  });

  test("a snapshot of the earlier shape draws as before: no Replaces line and no replaced by", () => {
    const snapshot = pageSnapshot([
      {
        project: "alpha",
        items: [
          pageItem("The news", {
            id: "i1",
            number: "o2b1",
            kind: "notice",
            state: "open",
            waiting: null,
          }),
          pageItem("The old", {
            id: "i2",
            number: "o2b2",
            kind: "notice",
            state: "withdrawn",
            waiting: null,
            closed_at: "2026-11-02T09:30:00.000Z",
          }),
        ],
      },
    ]);
    const lines = renderPulsePage(snapshot).split("\n");
    expect(lines).toContain("=o2b1 notice · agent-1 · since 2026-11-02: The news");
    expect(lines).toContain("=o2b2 withdrawn 2026-11-02 · notice: The old");
    expect(lines.join("\n")).not.toContain("Replaces:");
    expect(lines.join("\n")).not.toContain("replaced by");
  });

  test("an open notice shows no state, waiting, deadline or stale mark, and a silent agent marks the question only", () => {
    const fourDays = 4 * 24 * 60;
    const { records } = alpha([
      { n: 1, kind: "notice", deadline: "2026-11-05", at: at(-fourDays + 5) },
      { n: 2, agent: "quiet-agent", at: at(-fourDays + 6) },
      { n: 3, agent: "quiet-agent", at: at(-fourDays + 7) },
    ]);
    expect(linesOf(records).filter((line) => line.startsWith("=o2b"))).toEqual([
      // The question was raised four days before the render: its agent is stale.
      "=o2b2 open · question · blocked · quiet-agent · since 2026-10-29 · stale: item 2",
      "=o2b3 open · question · blocked · quiet-agent · since 2026-10-29 · stale: item 3",
      "=o2b1 notice · agent-1 · since 2026-10-29: item 1",
    ]);
  });

  test("a page in another language counts the notices as news in English, the summaries as written", () => {
    const { records } = alpha([
      { n: 1, kind: "notice", summary: "La compilation a échoué" },
      { n: 2, kind: "notice", summary: "La version est publiée" },
      { n: 3, kind: "notice", summary: "La migration est terminée" },
    ]);
    const rendered = linesOf(records, "fr").join("\n");
    expect(rendered).toContain("3 news");
    expect(rendered).toContain("News: 3");
    // The summaries are the only letters beyond ASCII on the page.
    const fixed = [
      "La compilation a échoué",
      "La version est publiée",
      "La migration est terminée",
    ].reduce((left, written) => left.replaceAll(written, ""), rendered);
    expect(fixed).not.toMatch(/(?![A-Za-z])\p{L}/u);
  });
});
