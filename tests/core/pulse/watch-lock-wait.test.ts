import { defaultConfigPath } from "../../../src/core/config.ts";
/** The listener refuses busy writes promptly while tools keep their lock wait. */
import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { LOCK_WAIT_BUDGET_ENV } from "../../../src/core/brain/sync-lockfile.ts";
import { PULSE_STATE_DIR, PULSE_WRITE_LOCK } from "../../../src/core/pulse/constants.ts";
import { pulseWrite, type PulseCaller } from "../../../src/core/pulse/handler.ts";
import { startPulseWatch, type PulseWatchService } from "../../../src/core/pages/pulse/watch.ts";
import { PULSE_WEB_PORT_FILE } from "../../../src/core/pages/pulse/web-port.ts";
import type { PulseWebBoard } from "../../../src/core/pages/pulse/web-page.ts";
import { clockFilePath } from "../../../src/core/store/clock-store.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { raiseOn, recordsOn } from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import { enterMachine, watchedMachine } from "./fixtures/watch.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";

const mkTemp = tempDirs();
const stores: TestStore[] = [];
let service: PulseWatchService | undefined;
let leave: (() => void) | undefined;
const savedWait = process.env[LOCK_WAIT_BUDGET_ENV];
afterEach(async () => {
  await service?.stop();
  service = undefined;
  leave?.();
  leave = undefined;
  for (const s of stores.splice(0).toReversed()) s.cleanup();
  if (savedWait === undefined) delete process.env[LOCK_WAIT_BUDGET_ENV];
  else process.env[LOCK_WAIT_BUDGET_ENV] = savedWait;
});
const caller: PulseCaller = {
  project: repoProject("alpha"),
  agent: "agent",
  session: "lock-test",
  authority: "agent",
};
const hold = (path: string) => {
  mkdirSync(dirname(path), { recursive: true });
  return acquireDirLock(path, {
    staleMs: STORE_LOCK_STALE_MS,
    budgetMs: 0,
    label: "test holder",
    remedy: "release in test",
  });
};
/** The lock wait a tool write keeps while the listener answers. */
const TOOL_WAIT_MS = 250;
/**
 * What "promptly" allows: under {@link TOOL_WAIT_MS}, so a listener that
 * waited the tools' budget still fails, with room for a busy parallel CI
 * runner (where a prompt answer once took 80 ms).
 */
const PROMPT_MS = 200;

test.each(["seen", "order"] as const)(
  "a busy /%s write and a concurrent board read finish promptly",
  async (route) => {
    process.env[LOCK_WAIT_BUDGET_ENV] = String(TOOL_WAIT_MS);
    const w = watchedMachine(stores, mkTemp, "dev-a");
    raiseOn(w.machine, caller, "A notice");
    // Double only the TCP bind; run the real listener's fetch handler and writers.
    const port = 24891;
    const dir = join(w.store.deviceStateDir, PULSE_STATE_DIR);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, PULSE_WEB_PORT_FILE), `${port}\n`);
    let handle: (req: Request) => Response | Promise<Response>;
    const bind = spyOn(Bun, "serve").mockImplementation((options) => {
      handle = (options as { fetch: typeof handle }).fetch;
      return { port, stop: async () => {} } as ReturnType<typeof Bun.serve>;
    });
    const fetchPage = (url: string, init: RequestInit = {}): Promise<Response> =>
      Promise.resolve().then(() =>
        handle(
          new Request(url, {
            ...init,
            headers: { Host: `127.0.0.1:${port}`, ...init.headers },
          }),
        ),
      );

    leave = enterMachine(w);
    let started;
    try {
      started = await startPulseWatch(w.store, {
        view: PULSE_VIEW_OPERATIONS,
        configPath: w.config,
      });
    } finally {
      bind.mockRestore();
    }
    if (started.kind !== "started") throw new Error(JSON.stringify(started));
    service = started.service;
    const address = service.web.address!;
    const before = (await (await fetchPage(`${address}board.json`)).json()) as PulseWebBoard;
    const notice = before.groups[0]!.items[0]!;
    const records = recordsOn(w.machine);
    const settings = readStreamRecords(w.machine.root, "shared", { stream: "settings" }).records;
    const release = hold(
      route === "seen"
        ? join(w.store.deviceStateDir, PULSE_STATE_DIR, PULSE_WRITE_LOCK)
        : clockFilePath(w.store.deviceStateDir, w.store.device),
    );
    try {
      const start = performance.now();
      const post = fetchPage(`${address}${route}`, {
        method: "POST",
        headers: { Origin: address.replace(/\/$/, ""), "Content-Type": "application/json" },
        body: JSON.stringify(
          route === "seen"
            ? { item: notice.id, seen: notice.last_change!.id }
            : { order: [before.groups[0]!.id] },
        ),
      }).then((res) => ({ res, elapsed: performance.now() - start }));
      const read = Bun.sleep(5)
        .then(() => fetchPage(`${address}board.json`))
        .then((res) => ({ res, elapsed: performance.now() - start }));
      const [written, served] = await Promise.all([post, read]);
      expect(written.res.status).toBe(503);
      expect(written.res.headers.get("Retry-After")).toBe("1");
      expect(written.elapsed).toBeLessThan(PROMPT_MS);
      expect(served.res.status).toBe(200);
      expect(served.elapsed).toBeLessThan(PROMPT_MS);
      expect(await served.res.json()).toEqual(before);
      expect(recordsOn(w.machine)).toEqual(records);
      expect(readStreamRecords(w.machine.root, "shared", { stream: "settings" }).records).toEqual(
        settings,
      );
    } finally {
      release();
    }
  },
);

test("a tool write still waits for the configured board lock budget", () => {
  process.env[LOCK_WAIT_BUDGET_ENV] = "100";
  const w = watchedMachine(stores, mkTemp, "dev-a");
  leave = enterMachine(w);
  const release = hold(join(w.store.deviceStateDir, PULSE_STATE_DIR, PULSE_WRITE_LOCK));
  try {
    const start = performance.now();
    const answer = pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
      {},
    );
    expect(performance.now() - start).toBeGreaterThanOrEqual(95);
    expect(answer).toMatchObject({ status: "refused", reason: "busy" });
    expect(recordsOn(w.machine)).toEqual([]);
  } finally {
    release();
  }
});
