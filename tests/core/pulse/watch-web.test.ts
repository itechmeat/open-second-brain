/**
 * The watch service serves the live web page from the real board (design
 * D13, D10.1; spec `pulse-web` "The watch service serves the live web
 * page", "The page follows the board by revision"; spec `pulse-watch`
 * "A local board write wakes the service", "A watch command keeps the
 * page current with no session"; scenarios A16, A17, A19, A20).
 *
 * The service runs in this process on a clock the test moves; its
 * listener binds a free loopback port the test remembers as the page's
 * port beforehand, never the product's default. Everything is read over
 * HTTP, from the page file, and from what `watch status` reports.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { PULSE_STREAM } from "../../../src/core/pulse/constants.ts";
import type { PulseCaller } from "../../../src/core/pulse/handler.ts";
import {
  pulseWatchFiles,
  pulseWatchStatus,
  readPulseWatchState,
  startPulseWatch,
  type PulseWatchService,
} from "../../../src/core/pages/pulse/watch.ts";
import type { PulseWebBoard } from "../../../src/core/pages/pulse/web-page.ts";
import { pulseWakePath } from "../../../src/core/pages/pulse/web-wake.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { pulsePageLocation } from "../../../src/core/view/pulse-page.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import {
  deliver,
  machines,
  raiseOn,
  recordsOn,
  writeOn,
  type Machine,
} from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import {
  enterMachine,
  rememberFreePort,
  setMachineKeys,
  TestClock,
  until,
  untilAsync,
  watchedMachine,
  type Watched,
} from "./fixtures/watch.ts";
import { readStream, revisionsOf, streamEnds } from "./fixtures/web-http.ts";
import { PULSE_PAGE_PORTS } from "../../helpers/view-ports.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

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

const caller: PulseCaller = {
  project: repoProject("open-second-brain"),
  agent: "agent-one",
  session: "watch-web-session",
  authority: "agent",
};

/** A machine whose service serves the page on a remembered free port. */
function webMachine(
  options: { readonly writer?: boolean; readonly keys?: Record<string, string> } = {},
): Watched {
  const w = watchedMachine(stores, mkTemp, "dev-a", {
    writer: options.writer ?? true,
    keys: options.keys ?? {},
  });
  rememberFreePort(w.store);
  return w;
}

/** Start the service on `w`, this process's machine from now on. */
async function start(w: Watched, clock = new TestClock()): Promise<PulseWatchService> {
  leave.push(enterMachine(w));
  const started = await startPulseWatch(w.store, {
    view: PULSE_VIEW_OPERATIONS,
    configPath: w.config,
    clock,
  });
  if (started.kind !== "started") throw new Error(`not started: ${JSON.stringify(started)}`);
  services.push(started.service);
  return started.service;
}

const boardOf = async (service: PulseWatchService): Promise<PulseWebBoard> => {
  const res = await fetch(`${service.web.address}board.json`);
  expect(res.status).toBe(200);
  return (await res.json()) as PulseWebBoard;
};

const summaries = (board: PulseWebBoard): string[] =>
  board.groups.flatMap((g) => g.items.map((i) => i.summary));

/** The page's groups: each heading with the tokens of its item lines. */
function pageTokens(page: string): string[][] {
  const out: string[][] = [];
  for (const line of page.split("\n")) {
    if (line.startsWith("## ")) out.push([]);
    const token = /^=([a-z0-9.@]+) /.exec(line)?.[1];
    if (token !== undefined) out.at(-1)!.push(token);
  }
  return out;
}

describe("the page of the real board (A16)", () => {
  test("the address serves the same groups, order, tokens and counts as the Markdown page", async () => {
    const w = webMachine();
    raiseOn(w.machine, caller, "Item on the board");
    raiseOn(w.machine, { ...caller, project: "outside" }, "Item outside");
    const service = await start(w);
    expect(service.web.state).toBe("running");
    const board = await boardOf(service);
    expect(board.revision).toBe(0);
    expect(board.groups.map((g) => g.items.map((i) => i.token))).toEqual(pageTokens(w.page()!));
    // Both items are notices: news, counted apart from what waits for the owner.
    expect(board.counts).toEqual({
      waiting_for_owner: 0,
      news: 2,
      blocking_work: 0,
      closed_recently: 0,
    });
    expect(board.markdown_page).toBe("pulse.md");
    const status = pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS);
    expect(status).toMatchObject({
      running: true,
      web: "running",
      web_address: service.web.address,
      snapshot: "complete",
      writer: true,
    });
  });

  test("a machine that does not write the Markdown page serves its own board all the same", async () => {
    const w = webMachine({ writer: false });
    raiseOn(w.machine, caller, "Served without the role");
    const service = await start(w);
    const board = await boardOf(service);
    expect(summaries(board)).toEqual(["Served without the role"]);
    expect(board.markdown_page).toBeNull();
    expect(w.page()).toBeNull();
  });
});

describe("the place of the Markdown page (D13.8)", () => {
  test("a view folder inside the vault is named by its place in the vault, never by a path of the machine", () => {
    const dir = mkTemp("o2b-pulse-watch-vault-");
    const vault = join(dir, "vault");
    mkdirSync(join(vault, "o2b-memory"), { recursive: true });
    const config = join(dir, "config.yaml");
    writeFileSync(config, `vault: '${vault}'\nview_target: '${join(vault, "o2b-memory")}'\n`);
    const m = machines(stores, "dev-a")[0] as Machine;
    const store = openStore({ root: m.root, device: m.device });
    expect(pulsePageLocation(store, PULSE_PAGE_PORTS, config)).toBe("o2b-memory/pulse.md");
  });
});

describe("the page follows the board by revision (A17)", () => {
  test("a rebuild that wrote a new snapshot raises the revision; the stream names it and the document holds the change", async () => {
    const w = webMachine();
    const b = machines(stores, "dev-b")[0] as Machine;
    raiseOn(w.machine, caller, "Item one");
    const service = await start(w);
    const events = await fetch(`${service.web.address}events`);
    const stream = readStream(events, (text) => revisionsOf(text).includes(1));
    raiseOn(b, { ...caller, project: repoProject("golden-fish") }, "Item from the other machine");
    deliver(b, w.machine);
    expect(revisionsOf(await stream)).toEqual([0, 1]);
    const board = await boardOf(service);
    expect(board.revision).toBe(1);
    expect(summaries(board)).toContain("Item from the other machine");
  });

  test("an order posted by the page is saved, announced on the stream and served in that order (pulse-project-order D3)", async () => {
    const w = webMachine();
    raiseOn(w.machine, caller, "Item one");
    raiseOn(w.machine, { ...caller, project: repoProject("golden-fish") }, "Item of the fish");
    raiseOn(w.machine, { ...caller, project: "outside" }, "Item outside");
    const service = await start(w);
    const before = await boardOf(service);
    expect(before.groups.map((g) => g.name)).toEqual([
      "open-second-brain",
      "golden-fish",
      "Outside projects",
    ]);
    const fish = before.groups.find((g) => g.name === "golden-fish")!.id;
    const events = await fetch(`${service.web.address}events`);
    const stream = readStream(events, (text) => revisionsOf(text).includes(1));
    const origin = (service.web.address ?? "").replace(/\/$/, "");
    const res = await fetch(`${service.web.address}order`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ order: ["outside", fish, "no-such-project"] }),
    });
    expect(res.status).toBe(204);
    expect(revisionsOf(await stream)).toEqual([0, 1]);
    const after = await boardOf(service);
    expect(after.groups.map((g) => g.name)).toEqual([
      "Outside projects",
      "golden-fish",
      "open-second-brain",
    ]);
    expect(pageTokens(w.page()!)).toEqual(after.groups.map((g) => g.items.map((i) => i.token)));
  });

  test("a mark posted by the page ends the notice in the store, the snapshot and the stream's next revision (change pulse-notices, D5)", async () => {
    const w = webMachine();
    raiseOn(w.machine, caller, "Merged: the import fix");
    const asked = writeOn(w.machine, caller, {
      changes: [
        {
          action: "raise",
          kind: "question",
          summary: "Which schema do we keep",
          waiting: "blocked",
          change_text: "A question for the owner was raised.",
        },
      ],
    });
    expect(asked.status).toBe("ok");
    const service = await start(w);
    const before = await boardOf(service);
    const shown = (board: PulseWebBoard, summary: string) =>
      board.groups.flatMap((g) => g.items).find((i) => i.summary === summary)!;
    const notice = shown(before, "Merged: the import fix");
    const question = shown(before, "Which schema do we keep");
    expect(notice).toMatchObject({ kind: "notice", state: "open" });
    const events = await fetch(`${service.web.address}events`);
    const stream = readStream(events, (text) => revisionsOf(text).includes(1));
    const origin = (service.web.address ?? "").replace(/\/$/, "");
    const mark = (body: unknown): Promise<Response> =>
      fetch(`${service.web.address}seen`, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const closes = () =>
      recordsOn(w.machine).filter(
        (r) => r.kind === "pulse-transition" && r.body["op"] === "closed",
      );

    // A mark that names an ask, an unknown item or an older change ends nothing.
    expect((await mark({ item: question.id, seen: question.last_change!.id })).status).toBe(422);
    expect((await mark({ item: question.last_change!.id, seen: null })).status).toBe(404);
    expect((await mark({ item: notice.id, seen: question.last_change!.id })).status).toBe(409);
    expect(closes()).toEqual([]);

    const res = await mark({ item: notice.id, seen: notice.last_change!.id });
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    // The stream announces the new board with no wait for the interval.
    expect(revisionsOf(await stream)).toEqual([0, 1]);
    const after = await boardOf(service);
    expect(shown(after, "Merged: the import fix")).toMatchObject({
      id: notice.id,
      state: "done",
      section: "closed",
      needs_owner: false,
      last_change: { op: "closed", text: "Marked as seen by the owner on the page." },
    });
    expect(shown(after, "Which schema do we keep")).toMatchObject({ state: "open" });
    // The store holds one close of the notice, with the owner's authority.
    expect(closes().map((r) => [r.body["item"], r.body["authority"], r.body["text"]])).toEqual([
      [notice.id, "human", "Marked as seen by the owner on the page."],
    ]);
    // The Markdown page follows from the same snapshot.
    expect(pageTokens(w.page()!)).toEqual(after.groups.map((g) => g.items.map((i) => i.token)));

    // A repeat, and a second tab that still holds the older change: nothing more is written.
    expect((await mark({ item: notice.id, seen: notice.last_change!.id })).status).toBe(204);
    expect((await mark({ item: notice.id, seen: null })).status).toBe(204);
    expect(closes()).toHaveLength(1);
  });

  test("a name the owner's command sets is announced and served (change pulse-project-names, D7)", async () => {
    const w = webMachine();
    raiseOn(w.machine, { ...caller, project: repoProject("my-app") }, "Item of my app");
    const service = await start(w);
    expect((await boardOf(service)).groups[0]?.display_name).toBeNull();
    const events = await fetch(`${service.web.address}events`);
    const stream = readStream(events, (text) => revisionsOf(text).includes(1));
    const named = await runCli(["brain", "pulse", "name", "my-app", "My App"]);
    expect({ code: named.returncode, stderr: named.stderr }).toEqual({ code: 0, stderr: "" });
    expect(revisionsOf(await stream)).toEqual([0, 1]);
    const board = await boardOf(service);
    expect(board.groups.map((g) => [g.name, g.display_name])[0]).toEqual(["my-app", "My App"]);
    expect(w.page()).toContain("## My App");
  });

  test("the first complete board after a time with none is announced, so an open tab fetches it", async () => {
    const w = webMachine();
    const b = machines(stores, "dev-b")[0] as Machine;
    raiseOn(b, caller, "From the other machine");
    deliver(b, w.machine);
    // The other device's shard is not there whole (a line in the middle is
    // no record), and no board was ever read whole here.
    const shard = listShards(partitionDir(w.machine.root, "shared"), {
      stream: PULSE_STREAM,
    }).find((s) => s.device === b.device)!;
    appendFileSync(shard.path, 'not a record\n{"x":1}\n');
    const service = await start(w);
    expect((await fetch(`${service.web.address}board.json`)).status).toBe(503);
    const events = await fetch(`${service.web.address}events`);
    const stream = readStream(events, (text) => revisionsOf(text).includes(1));
    // The syncer brings the shard whole.
    deliver(b, w.machine);
    expect(revisionsOf(await stream)).toEqual([0, 1]);
    expect(summaries(await boardOf(service))).toEqual(["From the other machine"]);
  });

  test("a check that finds nothing new raises nothing", async () => {
    const w = webMachine();
    raiseOn(w.machine, caller, "Item one");
    const clock = new TestClock();
    const service = await start(w, clock);
    expect(await until(() => clock.sleeps.length >= 30)).toBe(true);
    expect((await boardOf(service)).revision).toBe(0);
  });

  test.skipIf(process.platform === "win32")(
    "a write on this machine is in the document within one second of its answer, with an hour's interval",
    async () => {
      const w = webMachine({ keys: { pulse_watch_interval_s: "3600" } });
      const clock = new TestClock();
      const service = await start(w, clock);
      const events = await fetch(`${service.web.address}events`);
      const stream = readStream(events, (text) => revisionsOf(text).includes(1), 1000);
      const answered = Date.now();
      raiseOn(w.machine, caller, "Written here");
      expect(revisionsOf(await stream)).toEqual([0, 1]);
      expect(Date.now() - answered).toBeLessThan(1000);
      expect(summaries(await boardOf(service))).toEqual(["Written here"]);
      expect(clock.mono).toBeLessThan(3_600_000);
    },
  );
});

describe("a listener that fails (A20)", () => {
  test("a bind that is not loopback without a token refuses the listener; the loop and the page keep working", async () => {
    const w = webMachine({ keys: { pulse_web_bind: "192.0.2.10" } });
    const b = machines(stores, "dev-b")[0] as Machine;
    const service = await start(w);
    expect(service.web.state).toBe("listener-failed");
    expect(service.web.message).toContain("pulse_web_token");
    const status = pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS);
    expect(status).toMatchObject({ running: true, web: "listener-failed", web_address: null });
    expect(status.web_message).toContain("pulse_web_token");
    raiseOn(b, caller, "Still followed");
    deliver(b, w.machine);
    expect(await until(() => (w.page() ?? "").includes("Still followed"))).toBe(true);
  });

  test("with the page off the service runs with no listener", async () => {
    const w = webMachine({ keys: { pulse_web: "off" } });
    const service = await start(w);
    expect(service.web).toEqual({ state: "off", address: null, message: null });
    expect(pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS)).toMatchObject({
      running: true,
      web: "off",
    });
  });
});

describe("one service per store (A19)", () => {
  test("a second start starts no second loop or listener and reports the first", async () => {
    const w = webMachine();
    const service = await start(w);
    const second = await startPulseWatch(w.store, {
      view: PULSE_VIEW_OPERATIONS,
      configPath: w.config,
      clock: new TestClock(),
    });
    expect(second).toEqual({
      kind: "running",
      pid: process.pid,
      address: service.web.address,
    });
    // The first still serves.
    expect((await boardOf(service)).schema).toBe(1);
  });

  test.skipIf(process.platform === "win32")(
    "a start that finds no state file claims the store: it passes the former's port, and the former stops leaving the channel",
    async () => {
      const w = webMachine({ keys: { pulse_watch_interval_s: "3600" } });
      const former = await start(w);
      let formerEnded = false;
      void former.done.then(() => {
        formerEnded = true;
      });
      // The state file is lost: a start claims the store, whatever answers on the port.
      rmSync(pulseWatchFiles(w.store).state);
      const second = await startPulseWatch(w.store, {
        view: PULSE_VIEW_OPERATIONS,
        configPath: w.config,
        clock: new TestClock(),
      });
      expect(second.kind).toBe("started");
      if (second.kind !== "started") return;
      services.push(second.service);
      expect(second.service.web.state).toBe("running");
      expect(second.service.web.address).not.toBe(former.web.address);
      expect(w.log().some((line) => / is held by this store's former service/.test(line))).toBe(
        true,
      );
      // The former sees at its next check that the claim is not its own and stops.
      expect(await until(() => formerEnded, 10_000)).toBe(true);
      expect(readPulseWatchState(pulseWatchFiles(w.store).state)?.instance).not.toBeUndefined();
      expect(existsSync(pulseWakePath(w.store.deviceStateDir))).toBe(true);
      // A write on this machine still reaches the new service at once, with an hour's interval.
      const events = await fetch(`${second.service.web.address}events`);
      const stream = readStream(events, (text) => revisionsOf(text).includes(1), 1000);
      raiseOn(w.machine, caller, "Written after the former stopped");
      expect(revisionsOf(await stream)).toEqual([0, 1]);
    },
  );

  test("status tells a service that does not run from one that runs, and a stop leaves no state behind", async () => {
    const w = webMachine();
    const before = pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS);
    expect(before).toMatchObject({
      running: false,
      installed: false,
      interval_s: 60,
      web: "not-running",
      web_address: null,
      snapshot: null,
    });
    const service = await start(w);
    const during = pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS);
    expect(during.running).toBe(true);
    expect(during.pid).toBe(process.pid);
    expect(during.last_check_at).not.toBeNull();
    await service.stop();
    services.splice(services.indexOf(service), 1);
    const after = pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS);
    expect(after).toMatchObject({ running: false, web: "not-running" });
    expect(existsSync(pulseWatchFiles(w.store).state)).toBe(false);
    // The listener is gone with it.
    const gone = await fetch(`${service.web.address}health`).then(
      () => "answered",
      () => "refused",
    );
    expect(gone).toBe("refused");
  });
});

/** The status of a request for `path` of `service`'s page with `init`. */
const statusOf = async (service: PulseWatchService, path: string, init: RequestInit = {}) => {
  const res = await fetch(`${service.web.address}${path}`, init);
  await res.text();
  return res.status;
};

describe("the page's settings follow at every check (D13)", () => {
  const FIRST = "first-token-0123456789";
  const SECOND = "second-token-0123456789";

  test("a new access token: the former one is refused at the next check and its open streams end", async () => {
    const w = webMachine({ keys: { pulse_web_token: FIRST } });
    const service = await start(w);
    expect(await statusOf(service, `${FIRST}/board.json`)).toBe(200);
    const stream = await fetch(`${service.web.address}${FIRST}/events`);
    const ended = streamEnds(stream);
    setMachineKeys(w, { pulse_web_token: SECOND });
    expect(
      await untilAsync(async () => (await statusOf(service, `${FIRST}/board.json`)) === 401),
    ).toBe(true);
    expect(await ended).toBe(true);
    expect(await statusOf(service, `${SECOND}/board.json`)).toBe(200);
    expect(
      await statusOf(service, "board.json", { headers: { Authorization: `Bearer ${FIRST}` } }),
    ).toBe(401);
    expect(pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS)).toMatchObject({
      web: "running",
      web_address: service.web.address,
    });
  });

  test("a host name taken off the list is refused at the next check and its open streams end", async () => {
    const w = webMachine({ keys: { pulse_web_hosts: "pulse.example.org" } });
    const service = await start(w);
    const listed = { headers: { Host: "pulse.example.org" } };
    expect(await statusOf(service, "board.json", listed)).toBe(200);
    const ended = streamEnds(await fetch(`${service.web.address}events`));
    setMachineKeys(w, {});
    expect(
      await untilAsync(async () => (await statusOf(service, "board.json", listed)) === 403),
    ).toBe(true);
    expect(await ended).toBe(true);
    expect(await statusOf(service, "board.json")).toBe(200);
  });

  test("off closes the listener and its streams at the next check, and on opens it again", async () => {
    const w = webMachine();
    const service = await start(w);
    const address = service.web.address!;
    const ended = streamEnds(await fetch(`${address}events`));
    setMachineKeys(w, { pulse_web: "off" });
    expect(
      await until(() => pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS).web === "off"),
    ).toBe(true);
    expect(await ended).toBe(true);
    const refused = await fetch(`${address}health`).then(
      () => "answered",
      () => "refused",
    );
    expect(refused).toBe("refused");
    setMachineKeys(w, {});
    expect(
      await until(
        () => pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS).web === "running",
      ),
    ).toBe(true);
    expect(pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS).web_address).toBe(address);
    expect((await fetch(`${address}board.json`)).status).toBe(200);
  });

  test("a bind that was refused and is made loopback opens the listener at the next check", async () => {
    const w = webMachine({ keys: { pulse_web_bind: "192.0.2.10" } });
    const service = await start(w);
    expect(service.web.state).toBe("listener-failed");
    setMachineKeys(w, { pulse_web_bind: "127.0.0.1" });
    expect(
      await until(
        () => pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS).web === "running",
      ),
    ).toBe(true);
    const address = pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS).web_address!;
    expect(address).toStartWith("http://127.0.0.1:");
    expect((await fetch(`${address}board.json`)).status).toBe(200);
    // The writer machine's Markdown page names the address now.
    expect(await until(() => (w.page() ?? "").includes(address))).toBe(true);
  });

  test.skipIf(process.platform !== "linux")(
    "a changed bind closes the listener and opens it at the new address by the port rule",
    async () => {
      const w = webMachine();
      const service = await start(w);
      const before = service.web.address!;
      const ended = streamEnds(await fetch(`${before}events`));
      setMachineKeys(w, { pulse_web_bind: "127.0.0.2" });
      expect(
        await until(() =>
          (pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS).web_address ?? "").startsWith(
            "http://127.0.0.2:",
          ),
        ),
      ).toBe(true);
      expect(await ended).toBe(true);
      const after = pulseWatchStatus(w.store, w.config, PULSE_VIEW_OPERATIONS).web_address!;
      expect((await fetch(`${after}board.json`)).status).toBe(200);
      const old = await fetch(`${before}health`).then(
        () => "answered",
        () => "refused",
      );
      expect(old).toBe("refused");
    },
  );
});
