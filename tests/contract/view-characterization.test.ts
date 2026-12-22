/**
 * The human view's characterization on the base (human-view-door, task
 * 1.1): the report, pages, device state and records of each trigger of
 * the automatic pass; the board page's refresh after a dream pass and its
 * silence at a session start; the hook audit directory; the pulse page's
 * header; the refused folder inside the store for the session start, the
 * dream, the pulse page and the doctor's board check; and a board page
 * first created during a dream pass.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  setSystemTime,
  test,
} from "bun:test";
import {
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { PULSE_VIEW_OPERATIONS } from "../../src/core/maintenance/pulse-operations.ts";
import { sha256Hex } from "../../src/core/integrity/index.ts";
import { vaultFile } from "../../src/core/store-migration/transition-watermark.ts";
import { card, writeSource } from "../core/board/fixtures/projection.ts";
import {
  open as openBoard,
  restoreShowEnv,
  showMachine,
  type ShowMachine,
} from "../core/board/fixtures/show.ts";
import { readPulseSnapshot } from "../../src/core/pulse/snapshot.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { readPartition } from "../../src/core/store/state-digest.ts";
import { openStore, type StoreHandle } from "../../src/core/store/store-open.ts";
import {
  autoViewAudit,
  runAutoViewPass,
  type AutoViewTrigger,
} from "../../src/core/view/auto-render.ts";
import { deviceHookAuditDir } from "../../hooks/lib/device-audit-dir.ts";
import { DEVICE_HOOK_AUDIT_DIR, VIEW_TARGET_ENV } from "../../src/core/view/constants.ts";
import {
  pulsePageFile,
  refreshPulsePage,
  renderPulsePage,
} from "../../src/core/view/pulse-page.ts";
import { runViewPass } from "../../src/core/view/render.ts";
import { boardCheck, boardNameTaken } from "../../src/core/brain/doctor/board-check.ts";
import { seedSetting } from "../core/view/fixtures/seed.ts";
import {
  AUTO_NOW,
  makeAutoViewEnv,
  makeLegacyDreamVault,
  seedWriterStore,
  type AutoViewEnv,
} from "../core/view/fixtures/auto-env.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { MIGRATION_HOST } from "../helpers/store-migration-operations.ts";

const mkTemp = tempDirs();
const TEMPLATE_DIR = mkTemp("o2b-view-char-template-");
const TEMPLATE_STORE = join(TEMPLATE_DIR, "store");

const saved = new Map<string, string | undefined>();
function remember(key: string): void {
  if (!saved.has(key)) saved.set(key, process.env[key]);
}
function rememberSet(key: string, value: string | undefined): void {
  remember(key);
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

let auto: AutoViewEnv | undefined;
let machine: ShowMachine | undefined;

afterEach(() => {
  setSystemTime();
  machine?.e.cleanup();
  restoreShowEnv();
  machine = undefined;
  // A test remembers a key after the fixture set it, so its saved value is
  // the fixture's: restore those first and let the fixture's own restore,
  // which holds the values from before the test, run last.
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  saved.clear();
  auto?.cleanup();
  auto = undefined;
});

beforeAll(() => {
  const env = makeAutoViewEnv("o2b-view-char-seed-");
  try {
    seedWriterStore(env.root);
    cpSync(env.root, TEMPLATE_STORE, { recursive: true });
  } finally {
    env.cleanup();
  }
});

afterAll(() => {
  if (existsSync(TEMPLATE_DIR)) rmSync(TEMPLATE_DIR, { recursive: true, force: true });
});

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((rel) => statSync(join(dir, rel)).isFile())
    .map((rel) => rel.split("\\").join("/"))
    .toSorted();
}

function snapshotTree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rel of files(dir)) out[rel] = readFileSync(join(dir, rel), "utf8");
  return out;
}

function records(root: string) {
  return (["shared", "private"] as const)
    .flatMap((partition) => readPartition(join(root, partition)))
    .flatMap((shard) => shard.records);
}

/** A fixture from the shared template store, with the process configuration naming `agent_name`. */
function templateFixture(prefix: string): { env: AutoViewEnv; store: StoreHandle; config: string } {
  auto = makeAutoViewEnv(prefix);
  cpSync(TEMPLATE_STORE, auto.root, { recursive: true });
  const config = join(auto.parent, "config.yaml");
  writeFileSync(config, "agent_name: view-agent\n");
  rememberSet("OPEN_SECOND_BRAIN_CONFIG", config);
  const store = openStore({ root: auto.root, device: "dev-a" });
  return { env: auto, store, config };
}

function settleClaim(store: StoreHandle): void {
  const result = runViewPass(store, {
    pulse: PULSE_VIEW_OPERATIONS,
    target: null,
    vault: null,
    agent: "t",
    now: () => AUTO_NOW + 900,
  });
  expect(result).toEqual({ status: "waiting-for-claim" });
}

describe("the automatic pass of each trigger", () => {
  const TRIGGERS: ReadonlyArray<AutoViewTrigger> = ["dream", "session-start", "worker"];

  test("each trigger gives its report, the same page bytes, device state and its own records", () => {
    let dreamPages: Record<string, string> | undefined;
    let dreamHashes: Record<string, string> | undefined;
    let dreamState: Record<string, unknown> | undefined;
    const states: Record<string, string[]> = {};
    for (const trigger of TRIGGERS) {
      const { env, store } = templateFixture(`o2b-view-char-${trigger}-`);
      try {
        settleClaim(store);
        const beforeIds = new Set(records(env.root).map((r) => r.id));
        const result = runAutoViewPass({
          ...(trigger === "session-start"
            ? { pulse: PULSE_VIEW_OPERATIONS, trigger, now: () => AUTO_NOW + 1000 }
            : {
                pulse: PULSE_VIEW_OPERATIONS,
                trigger,
                now: () => AUTO_NOW + 1000,
                boardPage: null,
              }),
          preferenceText: MIGRATION_HOST.preferenceText,
        });
        expect(result).toEqual({
          status: "rendered",
          pages: [
            { page: "about-me.md", status: "written", ingested: 0 },
            { page: "rules.md", status: "written", ingested: 0 },
            { page: "decisions.md", status: "written", ingested: 0 },
            { page: "history/2026-W45.md", status: "written", ingested: 0 },
          ],
        });
        const pageFiles = files(env.view);
        expect(pageFiles).toEqual([
          "about-me.md",
          "decisions.md",
          "history/2026-W45.md",
          "pulse.md",
          "rules.md",
        ]);
        const pages = snapshotTree(env.view);
        const hashes = Object.fromEntries(
          Object.entries(pages).map(([rel, text]) => [rel, sha256Hex(text)]),
        );
        if (dreamPages === undefined) {
          dreamPages = pages;
          dreamHashes = hashes;
        } else {
          expect(pages).toEqual(dreamPages!);
          expect(hashes).toEqual(dreamHashes!);
        }
        expect(pages["about-me.md"]).toContain("# About me");
        expect(pages["about-me.md"]).toContain("- Rule A.");
        expect(pages["rules.md"]).toContain("# Rules");
        expect(pages["decisions.md"]).toContain("# Decisions");
        expect(pages["history/2026-W45.md"]).toContain("2026-W45");
        expect(pages["pulse.md"]).toBe(renderPulsePage(readPulseSnapshot(store)!));
        const appended = records(env.root).filter((r) => !beforeIds.has(r.id));
        expect(
          appended.map((r) => ({ kind: r.kind, writer: r.agent, page: r.body["page"] })),
        ).toEqual([
          { kind: "view-render", writer: "view-agent", page: "about-me.md" },
          { kind: "view-render", writer: "view-agent", page: "rules.md" },
          { kind: "view-render", writer: "view-agent", page: "decisions.md" },
          { kind: "view-render", writer: "view-agent", page: "history/2026-W45.md" },
        ]);
        for (const r of appended) {
          expect(Object.keys(r.body).toSorted()).toEqual([
            "base",
            "bytes",
            "fixed_words",
            "page",
            "sum",
          ]);
          expect(r.body["fixed_words"]).toBe("en");
          expect(r.body["sum"]).toBe(sha256Hex(pages[r.body["page"] as string]!));
          expect(r.body["bytes"]).toBe(Buffer.byteLength(pages[r.body["page"] as string]!, "utf8"));
        }
        const stateFiles = files(store.deviceStateDir);
        states[trigger] = stateFiles;
        const state = snapshotTree(store.deviceStateDir);
        const normalized: Record<string, unknown> = {};
        for (const [rel, text] of Object.entries(state)) {
          if (rel === "view/page-stats.json") normalized[rel] = JSON.parse(text);
          else if (rel === "pulse/board.json") {
            const board = JSON.parse(text) as Record<string, unknown>;
            expect(board).toMatchObject({
              schema: 2,
              device: "dev-a",
              built_at: "2026-11-06T12:00:01.000Z",
              language: "en",
              last_change_at: null,
              counts: {
                groups: 0,
                open: 0,
                answered: 0,
                blocked: 0,
                stale: 0,
                closed: 0,
              },
              projects: [],
              groups: [],
            });
            normalized[rel] = { ...board, source: Object.keys(board["source"] as object) };
          } else if (rel.startsWith("seen-shards-"))
            normalized["seen-shards-<store>"] = JSON.parse(text);
          else normalized[rel] = text;
        }
        expect(normalized["view/claim-seen.json"]).toContain('"claim":');
        expect(normalized["view/page-stats.json"]).toEqual({});
        expect(normalized["pulse/spellings.json"]).toContain('"schema":1');
        expect(normalized["seen-shards-<store>"]).toBeTruthy();
        if (trigger === "session-start") {
          expect(stateFiles).toContain("view/last-auto-pass.json");
          expect(state["view/last-auto-pass.json"]).toBe(
            `${JSON.stringify({ at: AUTO_NOW + 1000 })}\n`,
          );
        } else {
          expect(stateFiles.some((rel) => rel.includes("last-auto-pass"))).toBe(false);
          if (dreamState === undefined) dreamState = normalized;
          else expect(normalized).toEqual(dreamState!);
        }
      } finally {
        auto?.cleanup();
        auto = undefined;
      }
    }
    expect(dreamState).toBeDefined();
    expect(states["dream"]).not.toContain("view/last-auto-pass.json");
    expect(states["worker"]).not.toContain("view/last-auto-pass.json");
    expect(states["session-start"]).toContain("view/last-auto-pass.json");
  });

  test("autoViewAudit names a rendered pass and an unfinished one", () => {
    expect(
      autoViewAudit({
        status: "rendered",
        pages: [{ page: "about-me.md", status: "written", ingested: 0 }],
      })[0],
    ).toBe(true);
    expect(autoViewAudit({ status: "error", error: "the view could not be rendered" })).toEqual([
      false,
      {
        status: "error",
        summary: "the view could not be rendered: the view could not be rendered",
        error: "the view could not be rendered",
      },
    ]);
  });
});

describe("the board page and the automatic pass", () => {
  test("a dream pass refreshes the existing board page and a session start never does", async () => {
    machine = showMachine("o2b-view-char-board-", {
      desktop: false,
      remote: true,
      command: "platform",
    });
    writeSource(machine.e.vault);
    card(machine.e.vault, "Card on the page");
    expect(openBoard(machine, { surface: "html" }).refusal).toBeNull();
    expect(existsSync(machine.paths.page)).toBe(true);
    card(machine.e.vault, "Card after the page");
    const before = readFileSync(machine.paths.page, "utf8");
    expect(before).not.toContain("Card after the page");
    const start = runAutoViewPass({
      preferenceText: MIGRATION_HOST.preferenceText,
      pulse: PULSE_VIEW_OPERATIONS,
      trigger: "session-start",
      configPath: machine.e.configPath,
    });
    expect(start?.status).not.toBe("error");
    expect(readFileSync(machine.paths.page, "utf8")).toBe(before);
    const dream = runAutoViewPass({
      preferenceText: MIGRATION_HOST.preferenceText,
      pulse: PULSE_VIEW_OPERATIONS,
      trigger: "dream",
      configPath: machine.e.configPath,
      // The step an entry loads before the pass, with the page present.
      boardPage: await PULSE_VIEW_OPERATIONS.boardPage.load(machine.e.configPath),
    });
    expect(dream).toEqual({ status: "no-writer" });
    expect(readFileSync(machine.paths.page, "utf8")).toContain("Card after the page");
  });

  test("a page first created during a dream pass is refreshed by the next publication", async () => {
    machine = showMachine("o2b-view-char-created-", {
      desktop: false,
      remote: true,
      command: "platform",
    });
    writeSource(machine.e.vault);
    expect(existsSync(machine.paths.page)).toBe(false);
    const m = machine;
    // An entry finds no page before the pass, so it hands in no step.
    const result = runAutoViewPass({
      preferenceText: MIGRATION_HOST.preferenceText,
      pulse: PULSE_VIEW_OPERATIONS,
      trigger: "dream",
      configPath: m.e.configPath,
      boardPage: await PULSE_VIEW_OPERATIONS.boardPage.load(m.e.configPath),
      onStart: () => {
        expect(openBoard(m, { surface: "html" }).refusal).toBeNull();
        card(m.e.vault, "Card created during the pass");
      },
    });
    expect(result).toEqual({ status: "no-writer" });
    expect(existsSync(m.paths.page)).toBe(true);
    expect(readFileSync(m.paths.page, "utf8")).not.toContain("Card created during the pass");
    // The next pass loads the step now that the page exists and shows the card.
    const next = runAutoViewPass({
      preferenceText: MIGRATION_HOST.preferenceText,
      pulse: PULSE_VIEW_OPERATIONS,
      trigger: "dream",
      configPath: m.e.configPath,
      boardPage: await PULSE_VIEW_OPERATIONS.boardPage.load(m.e.configPath),
    });
    expect(next).toEqual({ status: "no-writer" });
    expect(readFileSync(m.paths.page, "utf8")).toContain("Card created during the pass");
  });
});

describe("the hook audit directory", () => {
  test("is the store's device-local hook-audit folder", () => {
    const { store, config } = templateFixture("o2b-view-char-audit-");
    remember("OPEN_SECOND_BRAIN_CONFIG");
    expect(deviceHookAuditDir(config)).toBe(join(store.deviceStateDir, DEVICE_HOOK_AUDIT_DIR));
    expect(deviceHookAuditDir()).toBe(join(store.deviceStateDir, DEVICE_HOOK_AUDIT_DIR));
  });

  test("is null without a store", () => {
    auto = makeAutoViewEnv("o2b-view-char-nostore-");
    const config = join(auto.parent, "config.yaml");
    writeFileSync(config, "agent_name: view-agent\n");
    rememberSet("OPEN_SECOND_BRAIN_CONFIG", config);
    expect(deviceHookAuditDir(config)).toBeNull();
    expect(deviceHookAuditDir()).toBeNull();
  });
});

describe("the pulse page's header", () => {
  test("names the served address only when one is given", () => {
    const { env, store } = templateFixture("o2b-view-char-pulse-header-");
    settleClaim(store);
    expect(
      runAutoViewPass({
        preferenceText: MIGRATION_HOST.preferenceText,
        pulse: PULSE_VIEW_OPERATIONS,
        trigger: "dream",
        boardPage: null,
        now: () => AUTO_NOW + 1000,
      })?.status,
    ).toBe("rendered");
    const snapshot = readPulseSnapshot(store)!;
    expect(snapshot).not.toBeNull();
    const plain = renderPulsePage(snapshot);
    expect(plain).not.toContain("Web page:");
    const served = renderPulsePage(snapshot, { webAddress: "http://127.0.0.1:7857/" });
    expect(served).toContain("\nWeb page: http://127.0.0.1:7857/\n");
    expect(served.indexOf("Web page:")).toBeGreaterThan(served.indexOf("# Pulse board"));
    expect(served.replace("\nWeb page: http://127.0.0.1:7857/\n", "\n")).toContain("## ");
    expect(readFileSync(join(env.view, "pulse.md"), "utf8")).toBe(plain);
  });
});

describe("a configured folder inside the store", () => {
  test("(a) a session start inside the hour returns throttled and writes nothing", () => {
    auto = makeAutoViewEnv("o2b-view-char-inside-a-");
    seedWriterStore(auto.root);
    const store = openStore({ root: auto.root, device: "dev-a" });
    settleClaim(store);
    expect(
      runAutoViewPass({
        preferenceText: MIGRATION_HOST.preferenceText,
        pulse: PULSE_VIEW_OPERATIONS,
        trigger: "session-start",
        now: () => AUTO_NOW + 1000,
      })?.status,
    ).toBe("rendered");
    const beforeRoot = snapshotTree(auto.parent);
    const inside = join(auto.root, "shared", "view");
    rememberSet(VIEW_TARGET_ENV, inside);
    const result = runAutoViewPass({
      preferenceText: MIGRATION_HOST.preferenceText,
      pulse: PULSE_VIEW_OPERATIONS,
      trigger: "session-start",
      now: () => AUTO_NOW + 2000,
    });
    expect(result).toEqual({ status: "throttled" });
    expect(snapshotTree(auto.parent)).toEqual(beforeRoot);
    expect(existsSync(inside)).toBe(false);
  });

  test("(b) a dream pass returns the refused-folder error after the transition stamp was written", () => {
    const { env, store } = templateFixture("o2b-view-char-inside-b-");
    const vault = makeLegacyDreamVault(env.parent);
    const config = join(env.parent, "config.yaml");
    writeFileSync(
      config,
      `vault: ${vault}\nstore_root: ${env.root}\ndevice_id: dev-a\nagent_name: view-agent\n`,
    );
    rememberSet("OPEN_SECOND_BRAIN_CONFIG", config);
    switchDevice(env.root);
    settleClaim(store);
    rememberSet(VIEW_TARGET_ENV, join(env.root, "shared", "view"));
    const result = runAutoViewPass({
      preferenceText: MIGRATION_HOST.preferenceText,
      pulse: PULSE_VIEW_OPERATIONS,
      trigger: "dream",
      boardPage: null,
      configPath: config,
      now: () => AUTO_NOW + 1000,
    });
    expect(result?.status).toBe("error");
    const error = result?.status === "error" ? result.error : "";
    expect(error).toContain("is inside the brain store");
    expect(error).toContain(join(env.root, "shared", "view"));
    expect(
      readFileSync(
        join(store.deviceStateDir, "migration", vaultFile("transition-watermark", vault)),
        "utf8",
      ),
    ).toBe('{"files":{},"devices":[]}\n');
    expect(existsSync(join(store.deviceStateDir, "migration", "incremental-reads.json"))).toBe(
      true,
    );
  });

  test("(c) a pulse refresh off the writer writes nothing and on the writer fails with its audit line", () => {
    const { env, store, config } = templateFixture("o2b-view-char-inside-c-");
    rememberSet(VIEW_TARGET_ENV, join(env.root, "shared", "view"));
    const auditDir = join(store.deviceStateDir, DEVICE_HOOK_AUDIT_DIR);
    expect(
      refreshPulsePage(
        store,
        { viewWriter: false, current: () => null, configPath: config },
        PULSE_VIEW_OPERATIONS,
      ),
    ).toBe("nothing");
    expect(existsSync(auditDir)).toBe(false);
    expect(
      refreshPulsePage(
        store,
        { viewWriter: true, current: () => null, configPath: config },
        PULSE_VIEW_OPERATIONS,
      ),
    ).toBe("failed");
    const lines = files(auditDir).flatMap((rel) =>
      readFileSync(join(auditDir, rel), "utf8").trim().split("\n"),
    );
    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0]!) as {
      timestamp: string;
      actor: string;
      action: string;
      target: string;
      ok: boolean;
      details: { error: string };
    };
    expect(line).toMatchObject({
      actor: "pulse-board",
      action: "page-write",
      target: "pulse.md",
      ok: false,
    });
    expect(Number.isNaN(Date.parse(line.timestamp))).toBe(false);
    expect(line.details.error).toContain("is inside the brain store");
  });

  test("(d) pulsePageFile returns null and (e) the doctor's board check stays as on the base", () => {
    const { env, store, config } = templateFixture("o2b-view-char-inside-de-");
    rememberSet(VIEW_TARGET_ENV, join(env.root, "shared", "view"));
    expect(pulsePageFile(store, config)).toBeNull();
    expect(pulsePageFile(store)).toBeNull();
    seedSetting(store, AUTO_NOW, "board.vault_board", "on");
    const ctx = {
      configPath: config,
      vault: null,
      now: new Date(AUTO_NOW),
    } as never;
    expect(() => boardNameTaken(ctx)).toThrow(/is inside the brain store/);
    const out = { issues: [], uncertain: [] };
    expect(() => boardCheck.run(ctx, out)).not.toThrow();
    expect(out).toEqual({ issues: [], uncertain: [] });
  });
});

// The suite's process-spawn budget for any helper that spawns; no test here spawns.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
