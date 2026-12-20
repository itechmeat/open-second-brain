/**
 * The notice strip of the pulse web page: the lines above the project
 * chips that tell the owner about this machine and the page itself (the
 * outdated servers, a cut connection, the order of the projects, a machine
 * still on 2.2.0). Each is one line. A notice with details is a
 * disclosure: closed it is that one line, opened it lists the details; the
 * outdated servers are listed one row per server, by host, project,
 * folder, process id, versions and start, so the owner can tell which
 * session to restart. The open state survives the page's live refreshes.
 * Every fixed word is English, like every fixed word of the page.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import {
  PULSE_WEB_SHELL_PATH,
  type PulseWebOutdatedServer,
} from "../../../src/core/pages/pulse/web-page.ts";
import { sampleBoard } from "./fixtures/web-boards.ts";
import { elementsOf, fire, runShell, type Browser, type FakeElement } from "./fixtures/web-dom.ts";

const html = (): string => readFileSync(PULSE_WEB_SHELL_PATH, "utf8");

async function open(board: unknown): Promise<Browser> {
  const browser = runShell(html(), { board });
  await browser.flush();
  browser.sources.at(-1)?.fakeOpen();
  return browser;
}

async function update(browser: Browser, board: unknown, revision = 2): Promise<void> {
  browser.board = board;
  browser.sources.at(-1)?.fakeEmit(revision);
  await browser.flush();
}

const byId = (b: Browser, id: string): FakeElement => {
  const el = b.document.fakeById.get(id);
  if (el === undefined) throw new Error(`no #${id}`);
  return el;
};

const classes = (e: FakeElement): string[] => (e.fakeAttributes.get("class") ?? "").split(" ");

const withClass = (root: FakeElement, name: string): FakeElement[] =>
  elementsOf(root).filter((e) => classes(e).includes(name));

const tagged = (root: FakeElement, tag: string): FakeElement[] =>
  elementsOf(root).filter((e) => e.tagName === tag);

function server(i: number, over: Partial<PulseWebOutdatedServer> = {}): PulseWebOutdatedServer {
  return {
    pid: 1000 + i,
    host: "Claude Code",
    project: `project-${i}`,
    folder: `project-${i}`,
    running: "2.6.1",
    installed: "2.6.2",
    started: "2026-12-01T09:30:00.000Z",
    refused_at: "2026-12-01T11:00:00.000Z",
    ...over,
  };
}

const FOUR = [
  server(1, { project: "open-second-brain", folder: "osb-wt-banner" }),
  server(2, { host: "Codex", project: "agentic-playbooks", folder: "agentic-playbooks" }),
  server(3, { host: null, project: null, folder: "~", started: null }),
  server(4, { project: null, folder: null }),
];

const LINE_FOUR =
  "4 outdated Open Second Brain servers on this machine cannot write the board: restart their sessions.";

const withServers = (list: ReadonlyArray<PulseWebOutdatedServer>, count = list.length) => ({
  ...sampleBoard(),
  language: "fr",
  outdated_servers: count,
  outdated_server_list: list,
});

describe("a notice with details is a disclosure", () => {
  test("closed it is the one line; its body lists one row per outdated server", async () => {
    const b = await open(withServers(FOUR));
    const strip = byId(b, "outdated");
    expect(strip.hidden).toBe(false);
    const boxes = tagged(strip, "details");
    expect(boxes).toHaveLength(1);
    const box = boxes[0] as FakeElement;
    expect(box.open).toBe(false);
    const summary = tagged(box, "summary")[0] as FakeElement;
    expect(classes(summary)).toContain("notice-line");
    expect((withClass(summary, "notice-text")[0] as FakeElement).textContent).toBe(LINE_FOUR);
    const rows = withClass(box, "notice-row");
    expect(rows.map((r) => r.tagName)).toEqual(["li", "li", "li", "li"]);
    // Each row: where the server works, then its facts, ending in a time element.
    const parts = (r: FakeElement) => [
      (withClass(r, "notice-place")[0] as FakeElement).textContent,
      (withClass(r, "notice-facts")[0] as FakeElement).textContent.replace(
        r.querySelector("time")?.textContent ?? "",
        "",
      ),
    ];
    expect(rows.map(parts)).toEqual([
      [
        "open-second-brain osb-wt-banner",
        "Claude Code · process 1001 · runs 2.6.1, installed 2.6.2 · running since ",
      ],
      ["agentic-playbooks", "Codex · process 1002 · runs 2.6.1, installed 2.6.2 · running since "],
      ["home folder", "unknown host · process 1003 · runs 2.6.1, installed 2.6.2 · refused since "],
      [
        "unknown folder",
        "Claude Code · process 1004 · runs 2.6.1, installed 2.6.2 · running since ",
      ],
    ]);
    // A start is a time element with its instant; a server with none shows its first refusal.
    const times = rows.map((r) => r.querySelector("time")?.getAttribute("datetime"));
    expect(times).toEqual([
      "2026-12-01T09:30:00.000Z",
      "2026-12-01T09:30:00.000Z",
      "2026-12-01T11:00:00.000Z",
      "2026-12-01T09:30:00.000Z",
    ]);
  });

  test("what an agent's server named is shown as text in its own direction, never as markup", async () => {
    const hostile = server(1, {
      host: "<img src=x onerror=alert(1)>",
      project: "<b>p</b>",
      folder: "‮evil",
    });
    const b = await open(withServers([hostile]));
    const row = withClass(byId(b, "outdated"), "notice-row")[0] as FakeElement;
    expect(row.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(row.textContent).toContain("<b>p</b>");
    expect(tagged(row, "img")).toHaveLength(0);
    const place = withClass(row, "notice-place")[0] as FakeElement;
    for (const part of place.children as FakeElement[]) {
      expect(part.getAttribute("dir")).toBe("auto");
    }
  });

  test("a server outside every project is headed by its folder; a folder beside a project is its second part", async () => {
    const b = await open(
      withServers([
        server(1, { project: null, folder: "scratch" }),
        server(2, { project: "open-second-brain", folder: "osb-wt-banner" }),
        server(3, { project: "open-second-brain", folder: "~" }),
      ]),
    );
    const places = withClass(byId(b, "outdated"), "notice-place").map((p) =>
      (p.children as FakeElement[]).map((c) => [classes(c)[0], c.textContent]),
    );
    expect(places).toEqual([
      [["notice-project", "scratch"]],
      [
        ["notice-project", "open-second-brain"],
        ["notice-folder", "osb-wt-banner"],
      ],
      [
        ["notice-project", "open-second-brain"],
        ["notice-folder", "~"],
      ],
    ]);
  });

  test("a count past the servers listed says how many more there are", async () => {
    const list = Array.from({ length: 50 }, (_, i) => server(i));
    const b = await open(withServers(list, 60));
    const strip = byId(b, "outdated");
    expect(withClass(strip, "notice-row")).toHaveLength(50);
    expect((withClass(strip, "notice-tail")[0] as FakeElement).textContent).toBe(
      "and 10 more not listed",
    );
  });

  test("a count that is only a lower bound says the rest is at least that many", async () => {
    const list = Array.from({ length: 50 }, (_, i) => server(i));
    const b = await open({ ...withServers(list, 60), outdated_servers_at_least: true });
    const strip = byId(b, "outdated");
    expect((withClass(strip, "notice-tail")[0] as FakeElement).textContent).toBe(
      "and at least 10 more not listed",
    );
  });
});

describe("a notice without details is one line, not a disclosure", () => {
  test("a count without servers named, and a check that could not finish", async () => {
    const b = await open({ ...sampleBoard(), outdated_servers: 3 });
    const strip = byId(b, "outdated");
    expect(tagged(strip, "details")).toHaveLength(0);
    const lines = withClass(strip, "notice-line");
    expect(lines.map((l) => l.tagName)).toEqual(["p"]);
    expect(strip.textContent).toBe(
      "3 outdated Open Second Brain servers on this machine cannot write the board: restart their sessions.",
    );
    await update(b, { ...sampleBoard(), outdated_servers: 0, outdated_servers_at_least: true });
    expect(tagged(byId(b, "outdated"), "details")).toHaveLength(0);
    expect(byId(b, "outdated").textContent).toBe(
      "The check of the outdated Open Second Brain servers on this machine could not be " +
        "completed: their count is unknown.",
    );
  });

  test("the other notices of the strip share its look and stay one line", async () => {
    const b = await open(withServers(FOUR));
    for (const id of ["outdated", "connection", "order-note", "order-limit", "notice"]) {
      expect({ id, notice: classes(byId(b, id)).includes("notice") }).toEqual({ id, notice: true });
    }
    for (const id of ["connection", "order-note", "order-limit", "notice"]) {
      expect({ id, tag: byId(b, id).tagName }).toEqual({ id, tag: "p" });
    }
    // Their weight: what asks for an action is a warning; what only informs is not.
    expect(classes(byId(b, "outdated"))).toContain("is-warn");
    expect(classes(byId(b, "connection"))).toContain("is-warn");
    expect(classes(byId(b, "notice"))).toContain("is-warn");
    expect(classes(byId(b, "order-limit"))).toContain("is-info");
  });
});

describe("the open state across the page's live refreshes", () => {
  test("an opened strip stays open, and a closed one closed, through every refresh", async () => {
    const b = await open(withServers(FOUR));
    const first = tagged(byId(b, "outdated"), "details")[0] as FakeElement;
    first.open = true;
    fire(first, "toggle");
    await update(b, withServers(FOUR), 2);
    const second = tagged(byId(b, "outdated"), "details")[0] as FakeElement;
    expect(second).not.toBe(first);
    expect(second.open).toBe(true);
    // A refresh that changes the servers keeps it open too.
    await update(b, withServers(FOUR.slice(0, 2)), 3);
    const third = tagged(byId(b, "outdated"), "details")[0] as FakeElement;
    expect(third.open).toBe(true);
    expect(withClass(third, "notice-row")).toHaveLength(2);
    third.open = false;
    fire(third, "toggle");
    await update(b, withServers(FOUR), 4);
    expect((tagged(byId(b, "outdated"), "details")[0] as FakeElement).open).toBe(false);
  });

  test("a refresh between a click and its toggle event keeps what the owner did", async () => {
    // A toggle event comes a task after the click that opened the
    // disclosure: a refresh in between must read the disclosure itself.
    const b = await open(withServers(FOUR));
    const first = tagged(byId(b, "outdated"), "details")[0] as FakeElement;
    const item = withClass(byId(b, "board"), "item-more")[0] as FakeElement;
    first.open = true;
    item.open = true;
    await update(b, withServers(FOUR), 2);
    const second = tagged(byId(b, "outdated"), "details")[0] as FakeElement;
    const itemAgain = withClass(byId(b, "board"), "item-more")[0] as FakeElement;
    expect([second.open, itemAgain.open]).toEqual([true, true]);
    second.open = false;
    itemAgain.open = false;
    await update(b, withServers(FOUR), 3);
    expect([
      (tagged(byId(b, "outdated"), "details")[0] as FakeElement).open,
      (withClass(byId(b, "board"), "item-more")[0] as FakeElement).open,
    ]).toEqual([false, false]);
  });

  test("the keyboard focus on the strip's line stays on it through a refresh", async () => {
    const b = await open(withServers(FOUR));
    const summary = tagged(byId(b, "outdated"), "summary")[0] as FakeElement;
    summary.focus();
    await update(b, withServers(FOUR), 2);
    const again = tagged(byId(b, "outdated"), "summary")[0] as FakeElement;
    expect(again).not.toBe(summary);
    expect(b.document.activeElement).toBe(again);
  });

  test("a strip that went away comes back closed", async () => {
    const b = await open(withServers(FOUR));
    const box = tagged(byId(b, "outdated"), "details")[0] as FakeElement;
    box.open = true;
    fire(box, "toggle");
    await update(b, { ...sampleBoard(), outdated_servers: 0 }, 2);
    expect(byId(b, "outdated").hidden).toBe(true);
    await update(b, withServers(FOUR), 3);
    expect((tagged(byId(b, "outdated"), "details")[0] as FakeElement).open).toBe(false);
  });
});
