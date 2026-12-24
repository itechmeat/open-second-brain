import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The render pass without a manual command: the end of a dream pass and
 * the session-start hook run it on the view writer, at most hourly from
 * the hook, inside a time budget, fail-open, and a machine that is not the
 * writer reads nothing but the writer records.
 */
import { loadedBoardPageStep } from "../../helpers/board-page-step.ts";
import { boardPageStep } from "../../../src/core/maintenance/pulse-operations.ts";
import { boardHtmlPath } from "../../../src/core/pages/load-pages.ts";
import { dirname } from "node:path";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { join } from "node:path";

import { dream } from "../../helpers/dream.ts";
import { RACY_WINDOW_MS } from "../../../src/core/fs/index.ts";
import { clockFilePath } from "../../../src/core/store/clock-store.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { autoViewAudit, runAutoViewPass } from "../../../src/core/view/auto-render.ts";
import { VIEW_TARGET_ENV } from "../../../src/core/paths/index.ts";
import { openView } from "../../../src/core/view/index.ts";
import { runViewPass } from "../../../src/core/view/render.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import {
  AUTO_NOW as NOW,
  makeAutoViewEnv,
  makeLegacyDreamVault,
  seedWriterStore,
  type AutoViewEnv,
} from "./fixtures/auto-env.ts";
import { VIEW_PORTS } from "../../helpers/view-ports.ts";

const HOUR = 3_600_000;

let env: AutoViewEnv;
let parent: string;
let root: string;
let view: string;

beforeEach(() => {
  env = makeAutoViewEnv("o2b-view-auto-");
  ({ parent, root, view } = env);
});

afterEach(() => {
  setSystemTime();
  env.cleanup();
});

function writerStore(): StoreHandle {
  return seedWriterStore(root);
}

describe("automatic view render", () => {
  test("no store, or no device id: nothing runs", () => {
    expect(runAutoViewPass({ ...VIEW_PORTS, trigger: "dream", boardPage: null })).toBeNull();
    initStore({ root });
    process.env["O2B_DEVICE_ID"] = "";
    expect(runAutoViewPass({ ...VIEW_PORTS, trigger: "session-start" })).toBeNull();
  });

  test("a session start owes a pass at most once an hour; a pass asks nothing again", async () => {
    writerStore();
    const { claimStartPass } = await openView().start();
    let clock = NOW;
    const now = () => clock;
    const owed = (): boolean => claimStartPass({ host: VIEW_PORTS.host, now });
    const pass = () => runAutoViewPass({ ...VIEW_PORTS, trigger: "session-start", now })?.status;
    expect(owed()).toBe(true);
    expect(pass()).toBe("waiting-for-claim");
    clock += HOUR - 1;
    expect(owed()).toBe(false);
    clock += 2;
    expect(owed()).toBe(true);
    expect(pass()).toBe("rendered");
    expect(fs.readFileSync(join(view, "about-me.md"), "utf8")).toContain("- Rule A.");
    // The dream trigger does not ask for the hour.
    expect(runAutoViewPass({ ...VIEW_PORTS, trigger: "dream", boardPage: null, now })?.status).toBe(
      "rendered",
    );
  });

  test("without a store or a device id no start owes a pass, and none is recorded", async () => {
    const { claimStartPass } = await openView().start();
    expect(claimStartPass({ host: VIEW_PORTS.host })).toBe(false);
    const store = writerStore();
    process.env["O2B_DEVICE_ID"] = "";
    expect(claimStartPass({ host: VIEW_PORTS.host })).toBe(false);
    expect(fs.existsSync(join(store.deviceStateDir, "view", "last-auto-pass.json"))).toBe(false);
  });

  test("over a damaged clock a pass answers with the damage and the command that ends it, and writes no page", () => {
    const store = writerStore();
    const clock = clockFilePath(store.deviceStateDir, store.device);
    const saved = fs.readFileSync(clock, "utf8");
    fs.writeFileSync(clock, "half a clo");
    const pass = () =>
      runAutoViewPass({ ...VIEW_PORTS, trigger: "worker", boardPage: null, now: () => NOW });
    const result = pass();
    expect(result).toMatchObject({
      status: "error",
      error: expect.stringContaining("o2b store clock restore"),
    });
    expect(autoViewAudit(result!)[0]).toBe(false);
    expect(fs.existsSync(view)).toBe(false);
    fs.writeFileSync(clock, saved);
    expect([pass()?.status, pass()?.status]).toEqual(["waiting-for-claim", "rendered"]);
  });

  test("a session start inside the hour, with a refused folder, resolves nothing past the question", async () => {
    writerStore();
    const now = () => NOW;
    const { claimStartPass } = await openView().start();
    expect(claimStartPass({ host: VIEW_PORTS.host, now })).toBe(true);
    // A folder inside the store is refused by the resolver, and only when the pass asks it.
    process.env[VIEW_TARGET_ENV] = join(root, "shared", "view");
    const calls: string[] = [];
    const told = <A extends unknown[], R>(name: string, run: (...args: A) => R) => {
      return (...args: A): R => {
        calls.push(name);
        return run(...args);
      };
    };
    const { host, steps } = VIEW_PORTS;
    const ports = {
      ...VIEW_PORTS,
      host: {
        ...host,
        deviceId: told("deviceId", host.deviceId),
        vault: told("vault", host.vault),
        agent: told("agent", host.agent),
        viewTarget: told("viewTarget", host.viewTarget),
      },
      steps: {
        importLateWrites: told("importLateWrites", steps.importLateWrites),
        collectGarbage: told("collectGarbage", steps.collectGarbage),
      },
    };
    expect(claimStartPass({ host: ports.host, now })).toBe(false);
    expect(calls).toEqual(["vault", "deviceId"]);
    calls.length = 0;
    // The pass asks for each value in turn and reports the refused folder itself.
    const late = runAutoViewPass({ ...ports, trigger: "session-start", now: () => NOW + 2 * HOUR });
    expect(late?.status).toBe("error");
    expect(calls).toEqual([
      "vault",
      "deviceId",
      "vault",
      "agent",
      "importLateWrites",
      "collectGarbage",
      "viewTarget",
    ]);
  });

  test("every step reads the configuration the pass was given, not the environment's", () => {
    writerStore();
    const configPath = join(parent, "given.yaml");
    fs.writeFileSync(configPath, "agent_name: given\n");
    const read: string[] = [];
    const note = () => void read.push(defaultConfigPath());
    const steps = { importLateWrites: note, collectGarbage: note };
    const pass = { ...VIEW_PORTS, steps, trigger: "worker", boardPage: null, configPath } as const;
    expect(runAutoViewPass(pass)?.status).toBe("waiting-for-claim");
    expect(read).toEqual([configPath, configPath]);
    expect(defaultConfigPath()).not.toBe(configPath);
  });

  test("a spent time budget defers the remaining pages to the next pass", () => {
    writerStore();
    runAutoViewPass({ ...VIEW_PORTS, trigger: "dream", boardPage: null });
    const result = runAutoViewPass({
      ...VIEW_PORTS,
      trigger: "dream",
      boardPage: loadedBoardPageStep(),
      budgetMs: -1,
    });
    expect(result?.status).toBe("rendered");
    expect(
      result?.status === "rendered" &&
        result.pages.length > 0 &&
        result.pages.every((p) => p.status === "deferred"),
    ).toBe(true);
  });

  test("a pass past its ceiling ends while it reads the store, writes nothing and leaves the lock and the pages to the next one", () => {
    writerStore();
    runAutoViewPass({ ...VIEW_PORTS, trigger: "dream", boardPage: null });
    const pass = { ...VIEW_PORTS, trigger: "session-start" } as const;
    const late = runAutoViewPass({ ...pass, ceilingMs: -1 });
    expect(late).toEqual({
      status: "error",
      error: "the pass ran out of its time while it read the store",
    });
    expect(fs.existsSync(view)).toBe(false);
    const started = Date.now();
    const next = runAutoViewPass({ ...pass, ceilingMs: 50_000 });
    expect(next?.status === "rendered" && next.pages.some((p) => p.status === "written")).toBe(
      true,
    );
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  test("a dream or worker pass handed no board page step is refused before anything runs; a session start needs none", () => {
    expect(() => runAutoViewPass({ ...VIEW_PORTS, trigger: "dream" } as never)).toThrow(
      /board page step/u,
    );
    expect(() =>
      runAutoViewPass({ ...VIEW_PORTS, trigger: "worker", budgetMs: 1 } as never),
    ).toThrow(/board page step/u);
    writerStore();
    // `null` is the step of an entry that found no page: the pass runs and skips the step.
    expect(runAutoViewPass({ ...VIEW_PORTS, trigger: "dream", boardPage: null })?.status).not.toBe(
      "error",
    );
  });

  test("the pass returns its plain synchronous result only after the board page is written, with no thenable", async () => {
    const store = writerStore();
    const page = boardHtmlPath(store);
    fs.mkdirSync(dirname(page), { recursive: true });
    fs.writeFileSync(page, "<html></html>");
    const events: string[] = [];
    const step = boardPageStep(() => {
      events.push("refresh-start");
      fs.writeFileSync(page, "<html>written by the step</html>");
      events.push("refresh-end");
      return { answer: {}, wrote: true, stamp: null };
    });
    const result = runAutoViewPass({
      ...VIEW_PORTS,
      trigger: "dream",
      boardPage: step,
    });
    events.push("returned");
    expect(events).toEqual(["refresh-start", "refresh-end", "returned"]);
    expect(fs.readFileSync(page, "utf8")).toBe("<html>written by the step</html>");
    if (result === null) throw new Error("expected a rendered result");
    expect(result).not.toHaveProperty("then");
    expect(Object.getOwnPropertyDescriptor(result, "then")).toBeUndefined();
    expect(await Promise.resolve(result)).toEqual(result);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });

  test("a step whose publisher fails reports the error through the pass, as a failing load did", () => {
    const store = writerStore();
    const step = boardPageStep(() => {
      throw new Error("the publisher could not be loaded");
    });
    // The step runs only while the page exists.
    expect(runAutoViewPass({ ...VIEW_PORTS, trigger: "dream", boardPage: step })?.status).not.toBe(
      "error",
    );
    fs.mkdirSync(dirname(boardHtmlPath(store)), { recursive: true });
    fs.writeFileSync(boardHtmlPath(store), "<html></html>");
    expect(runAutoViewPass({ ...VIEW_PORTS, trigger: "dream", boardPage: step })).toEqual({
      status: "error",
      error: "the publisher could not be loaded",
    });
  });

  test("a failure is returned, never thrown", () => {
    writerStore();
    process.env[VIEW_TARGET_ENV] = join(root, "shared", "view");
    const result = runAutoViewPass({
      ...VIEW_PORTS,
      trigger: "dream",
      boardPage: null,
    });
    expect(result?.status).toBe("error");
    expect(result?.status === "error" && result.error).toContain("inside the brain store");
  });

  test("an idle pass reads no page file, and a machine that is not the writer reads only the writer records", () => {
    const a = writerStore();
    const opts = { target: view, vault: null, agent: "t", ...VIEW_PORTS } as const;
    runViewPass(a, opts);
    // A page's stat is kept for the next pass only once the clock has
    // moved past the racy window (`fs-stamp.ts`): a same-size edit in the
    // tick of the render would keep it. This pass reads the pages and
    // keeps their stats.
    setSystemTime(new Date(Date.now() + RACY_WINDOW_MS + 1_000));
    runViewPass(a, opts);
    const read = spyOn(fs, "readFileSync");
    const opened = spyOn(fs, "openSync");
    try {
      const idle = runViewPass(a, opts);
      expect(
        idle.status === "rendered" &&
          idle.pages.length > 0 &&
          idle.pages.every((p) => p.status === "unchanged"),
      ).toBe(true);
      const touched = [...read.mock.calls, ...opened.mock.calls].map((c) => String(c[0]));
      expect(touched.filter((p) => p.startsWith(view))).toEqual([]);
      // A page touched since the writer left it is read again.
      const page = join(view, "about-me.md");
      fs.utimesSync(page, new Date(NOW), new Date(NOW));
      read.mockClear();
      opened.mockClear();
      runViewPass(a, opts);
      // A page is opened, then read through its descriptor.
      expect([...read.mock.calls, ...opened.mock.calls].map((c) => String(c[0]))).toContain(page);

      read.mockClear();
      opened.mockClear();
      const b = openStore({
        root,
        device: "dev-b",
        dirs: {
          platform: process.platform,
          home: join(parent, "home-b"),
          env: { XDG_STATE_HOME: join(parent, "state-b"), LOCALAPPDATA: join(parent, "state-b") },
        },
      });
      expect(runViewPass(b, { ...opts, target: join(parent, "view-b") })).toEqual({
        status: "not-writer",
        writer: "dev-a",
      });
      const paths = [...read.mock.calls, ...opened.mock.calls].map((c) => String(c[0]));
      const shards = paths.filter((p) => p.endsWith(".jsonl"));
      expect(shards.length).toBeGreaterThan(0);
      expect(shards.every((p) => p.includes(join("shared", "settings")))).toBe(true);
    } finally {
      read.mockRestore();
      opened.mockRestore();
    }
  });

  test("a dream pass on a machine that is not the writer names the writer in its summary", () => {
    initStore({ root });
    const b = openStore({ root, device: "dev-b" });
    claimViewWriter(b, { agent: "t" });
    const vault = makeLegacyDreamVault(parent);
    const summary = dream(vault, {
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    expect(summary.view).toEqual({
      status: "not-writer",
      summary: "this machine writes no view page; the view writer is dev-b",
      writer: "dev-b",
    });
    expect(
      dream(vault, {
        platformDirsEnv: processDirsEnv(),
        dryRun: true,
        configPath: defaultConfigPath(),
      }).view,
    ).toBeUndefined();
  });
});

describe("autoViewAudit", () => {
  test("a pass that rendered nothing, or left a page refused or busy, is not ok, and names why", () => {
    const [incompleteOk, incomplete] = autoViewAudit({
      status: "incomplete-read",
      shards: ["shared/events/dev-b.jsonl"],
    });
    expect(incompleteOk).toBe(false);
    expect(incomplete["shards"]).toEqual(["shared/events/dev-b.jsonl"]);
    const [refusedOk, refused] = autoViewAudit({
      status: "rendered",
      pages: [
        { page: "about-me.md", status: "written", ingested: 0 },
        { page: "decisions.md", status: "refused", ingested: 0, detail: "a folder is in the way" },
      ],
    });
    expect(refusedOk).toBe(false);
    expect(refused["pages"]).toEqual([
      { page: "decisions.md", status: "refused", detail: "a folder is in the way" },
    ]);
    const [deferredOk] = autoViewAudit({
      status: "rendered",
      pages: [{ page: "about-me.md", status: "deferred", ingested: 0 }],
    });
    expect(deferredOk).toBe(true);
  });
});
