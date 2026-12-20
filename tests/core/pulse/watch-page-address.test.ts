/**
 * The bound address of the web page on the Markdown page and in the
 * session block (design D13, "Port rule"; spec `pulse-web` "The port moves
 * when taken, and the product proves itself"; scenario A16): the page of
 * the machine that writes it names, in its header, the address a browser
 * on this machine opens while a service of this machine serves the page,
 * and drops the line when none runs, when its page is off and when its
 * listener failed; with an access token set the page, a synced file, never
 * holds the token. The session block names the address within its budget
 * and leaves it out when it does not fit.
 *
 * The service runs in this process on a clock the test moves; its
 * listener binds a free loopback port the test remembers beforehand.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { PULSE_BLOCK_CHARS } from "../../../src/core/pulse/constants.ts";
import type { PulseCaller } from "../../../src/core/pulse/handler.ts";
import { pulseSessionBlock } from "../../../src/core/pulse/session-block.ts";
import { refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { startPulseWatch, type PulseWatchService } from "../../../src/core/pages/pulse/watch.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { raiseOn } from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import {
  enterMachine,
  rememberFreePort,
  TestClock,
  watchedMachine,
  type Watched,
} from "./fixtures/watch.ts";
import { pageToken } from "./fixtures/web-token.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";

const mkTemp = tempDirs();
const stores: TestStore[] = [];
const services: PulseWatchService[] = [];
const leave: Array<() => void> = [];
afterEach(async () => {
  // oxlint-disable-next-line no-await-in-loop -- each service stops before its store goes
  for (const s of services.splice(0)) await s.stop();
  for (const restore of leave.splice(0).toReversed()) restore();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const PROJECT = "open-second-brain";

const caller: PulseCaller = {
  project: repoProject(PROJECT),
  agent: "agent-one",
  session: "page-address-session",
  authority: "agent",
};

/** The writer machine with an item on the board and a remembered free port; its port. */
function writerMachine(keys: Record<string, string> = {}): { w: Watched; port: number } {
  const w = watchedMachine(stores, mkTemp, "dev-a", { writer: true, keys });
  const port = rememberFreePort(w.store);
  leave.push(enterMachine(w));
  raiseOn(w.machine, caller, "Item on the board");
  return { w, port };
}

async function start(w: Watched): Promise<PulseWatchService> {
  const started = await startPulseWatch(w.store, {
    view: PULSE_VIEW_OPERATIONS,
    configPath: w.config,
    clock: new TestClock(),
  });
  if (started.kind !== "started") throw new Error(`not started: ${JSON.stringify(started)}`);
  services.push(started.service);
  return started.service;
}

/** The header of the page: every line before the first group heading. */
const header = (page: string | null): string => (page ?? "").split("\n## ")[0]!;

describe("the Markdown page names the bound address", () => {
  test("while the service serves the page, and no longer once it stopped", async () => {
    const { w, port } = writerMachine();
    const service = await start(w);
    const address = `http://127.0.0.1:${port}/`;
    expect(service.web.address).toBe(address);
    expect(header(w.page())).toContain(`\nWeb page: ${address}\n`);
    // A refresh by another caller renders the same page: the line stays.
    raiseOn(w.machine, caller, "A later item");
    refreshPulse(w.store, { view: PULSE_VIEW_OPERATIONS, now: Date.now, configPath: w.config });
    expect(w.page()).toContain("A later item");
    expect(header(w.page())).toContain(`\nWeb page: ${address}\n`);
    await service.stop();
    services.splice(0);
    expect(w.page()).not.toContain("Web page:");
  });

  test("no line when the listener failed", async () => {
    const { w } = writerMachine({ pulse_web_bind: "192.0.2.10" });
    const service = await start(w);
    expect(service.web.state).toBe("listener-failed");
    expect(w.page()).toContain("Item on the board");
    expect(w.page()).not.toContain("Web page:");
  });

  test("no line when the page is off", async () => {
    const { w } = writerMachine({ pulse_web: "off" });
    const service = await start(w);
    expect(service.web.state).toBe("off");
    expect(w.page()).not.toContain("Web page:");
  });

  test("with an access token, the address without the token", async () => {
    const token = pageToken("page");
    const { w, port } = writerMachine({ pulse_web_token: token });
    await start(w);
    expect(header(w.page())).toContain(`\nWeb page: http://127.0.0.1:${port}/\n`);
    expect(w.page()).not.toContain(token);
  });
});

/** A repository folder of the project, the working directory of a session. */
function workspace(): string {
  const dir = join(mkTemp("o2b-pulse-block-address-"), PROJECT);
  mkdirSync(join(dir, ".git"), { recursive: true });
  return dir;
}

/** The block without its untrusted fence. */
const inner = (fenced: string): string => fenced.split("\n").slice(1, -1).join("\n");

describe("the session block names the bound address", () => {
  test("within its budget while the service serves the page", async () => {
    const { w, port } = writerMachine();
    const dir = workspace();
    const before = inner(
      pulseSessionBlock({
        view: PULSE_VIEW_OPERATIONS,
        webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
        vault: null,
        workspaceDir: dir,
        configPath: w.config,
      }),
    );
    expect(before).toContain("Item on the board");
    expect(before).not.toContain("Web page:");
    await start(w);
    const block = inner(
      pulseSessionBlock({
        view: PULSE_VIEW_OPERATIONS,
        webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
        vault: null,
        workspaceDir: dir,
        configPath: w.config,
      }),
    );
    expect(block).toBe(`${before}\nWeb page: http://127.0.0.1:${port}/`);
    expect(block.length).toBeLessThanOrEqual(PULSE_BLOCK_CHARS);
  });

  test("left out when it does not fit, the items kept", async () => {
    const { w } = writerMachine();
    const dir = workspace();
    const before = inner(
      pulseSessionBlock({
        view: PULSE_VIEW_OPERATIONS,
        webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
        vault: null,
        workspaceDir: dir,
        configPath: w.config,
      }),
    );
    await start(w);
    const block = inner(
      pulseSessionBlock({
        view: PULSE_VIEW_OPERATIONS,
        webAddress: PULSE_VIEW_OPERATIONS.servedAddress,
        vault: null,
        workspaceDir: dir,
        configPath: w.config,
        maxChars: before.length,
      }),
    );
    expect(block).toBe(before);
  });
});
