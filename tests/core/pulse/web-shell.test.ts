/**
 * The page shell of the pulse web page (design D13.3, D13.7, D14): one
 * packaged file whose script builds the page from the board document with
 * DOM methods and inserts every record-derived string as text only.
 *
 * No real browser runs here: the script runs in process against the fakes
 * of `fixtures/web-dom.ts`, which accept only the DOM calls the page is
 * allowed to make. The headless browser test is task 3.11.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

import { pulseNotifications } from "../../../src/core/pages/pulse/web-notify.ts";
import {
  PULSE_WEB_SHELL_PATH,
  cspHash,
  loadPulseWebShell,
  type PulseWebBoard,
  type PulseWebItem,
} from "../../../src/core/pages/pulse/web-page.ts";
import { PulseWebRevision, servePulseWeb } from "../../../src/core/pages/pulse/web-server.ts";
import {
  HOSTILE,
  change,
  hostileBoard,
  oneProject,
  recordStrings,
  sampleBoard,
  webBoard,
  webGroup,
  webItem,
} from "./fixtures/web-boards.ts";
import {
  ALLOWED_ATTRIBUTES,
  ALLOWED_TAGS,
  dirOf,
  langOf,
  elementsOf,
  fire,
  runShell,
  scriptOf,
  textsOf,
  type Browser,
  type BrowserOptions,
  type FakeElement,
} from "./fixtures/web-dom.ts";
import {
  NOTIFY_CASES,
  NEWS_NOTIFY_CASES,
  MOVED_NOTIFY_CASES,
} from "./fixtures/web-notify-cases.ts";
import { withoutIconData } from "./fixtures/web-head.ts";
import { Listeners } from "./fixtures/web-http.ts";
import { rightToLeftLetters } from "../../helpers/unicode-samples.ts";

const listeners = new Listeners();
afterEach(() => listeners.closeAll());

const html = (): string => readFileSync(PULSE_WEB_SHELL_PATH, "utf8");

/** Boot the page on `board`, answer its first fetch and open its stream. */
async function open(board: unknown, options: Partial<BrowserOptions> = {}): Promise<Browser> {
  const browser = runShell(html(), { board, ...options });
  await browser.flush();
  browser.sources.at(-1)?.fakeOpen();
  return browser;
}

/** A live update: the board changes and the stream announces a revision. */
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

const withClass = (root: FakeElement, name: string): FakeElement[] =>
  elementsOf(root).filter((e) => (e.fakeAttributes.get("class") ?? "").split(" ").includes(name));

const pageText = (b: Browser): string => b.document.body.textContent;

describe("the packaged file", () => {
  test("is one file beside its module with one inline style and one inline script", () => {
    expect(existsSync(PULSE_WEB_SHELL_PATH)).toBe(true);
    // Beside it only the icons of the installable page (web-app.test.ts).
    expect(readdirSync(dirname(PULSE_WEB_SHELL_PATH)).toSorted()).toEqual(["icons", "shell.html"]);
    // The tab icons are inline images, checked decoded in web-head.test.ts;
    // the manifest and the home screen icon are files beside the page.
    const text = withoutIconData(html());
    expect(text.match(/<script\b/g)).toHaveLength(1);
    expect(text.match(/<style\b/g)).toHaveLength(1);
    expect(text.match(/<link\b/g)).toHaveLength(4);
    expect(text.match(/\shref="data:image\/(?:svg\+xml|png);base64,…"/g)).toHaveLength(2);
    for (const external of [
      /\ssrc=/,
      /\shref="(?!data:image\/(?:svg\+xml|png);base64,…"|manifest\.webmanifest"|apple-touch-icon\.png")/,
      /<link\b(?![^>]*\srel="(?:icon|apple-touch-icon|manifest)")/,
      /@import/,
      /url\(/,
      /@font-face/,
      /\/\/[a-z]/,
    ]) {
      expect({ external: String(external), found: external.test(text) }).toEqual({
        external: String(external),
        found: false,
      });
    }
    expect(text).toContain('<html lang="en">');
    expect(loadPulseWebShell().html).toBe(html());
  });

  test("its noscript line names the Markdown page", () => {
    const noscript = /<noscript>([\s\S]*?)<\/noscript>/.exec(html())?.[1] ?? "";
    expect(noscript).toContain("Markdown page");
    expect(noscript).toContain("pulse.md");
  });

  test("the served policy names the hashes of its script and style elements", async () => {
    const listener = listeners.add(
      servePulseWeb({
        bind: "127.0.0.1",
        port: 0,
        hosts: [],
        token: null,
        storeId: "store-one",
        secret: new Uint8Array(32),
        shell: loadPulseWebShell(),
        board: () => oneProject([]),
        revision: new PulseWebRevision(),
      }),
    );
    const res = await fetch(`http://127.0.0.1:${listener.port}/`);
    const served = await res.text();
    const script = /<script>([\s\S]*?)<\/script>/i.exec(served)?.[1] ?? "";
    const style = /<style>([\s\S]*?)<\/style>/.exec(served)?.[1] ?? "";
    const policy = res.headers.get("content-security-policy") ?? "";
    expect(policy).toContain(`script-src 'sha256-${cspHash(script)}'`);
    expect(policy).toContain(`style-src 'sha256-${cspHash(style)}'`);
    expect(served).toBe(html());
  });

  test("the script holds no markup insertion, no code from text and no address built from data", () => {
    const script = scriptOf(html());
    for (const banned of [
      /innerHTML/,
      /outerHTML/,
      /insertAdjacentHTML/,
      /document\.write/,
      /\beval\(/,
      /new Function/,
      /\.src\b/,
      /\.href\b/,
      /\.style\b/,
      /setAttribute\(\s*["'](?:on|src|style|srcset|action)/i,
      /<\/script/i,
    ]) {
      expect({ banned: String(banned), found: banned.test(script) }).toEqual({
        banned: String(banned),
        found: false,
      });
    }
    const anchors = [...script.matchAll(/setAttribute\(\s*"(href|id)"\s*,\s*([^;]+);/g)];
    expect(anchors.length).toBeGreaterThanOrEqual(2);
    // The one address the page takes from a record: a link of the details,
    // which `detailsAddressOf` let through (change pulse-short-titles).
    const links = anchors.filter(([, name, value]) => name === "href" && value === "span.target)");
    expect(links).toHaveLength(1);
    for (const [, name, value] of anchors.filter((anchor) => !links.includes(anchor))) {
      expect({ name, value }).toEqual({
        name,
        value: expect.stringMatching(/^(?:"#" \+ )?groupAnchor\(index\)\)$/),
      });
    }
    expect(script.match(/new EventSource\(/g)).toHaveLength(1);
  });

  test("the page asks for the board and nothing else, and its one write is the order it posts", async () => {
    const b = await open(
      webBoard([
        webGroup({ id: "p-a", name: "alpha", items: [webItem({ id: "a1", token: "al1" })] }),
        webGroup({ id: "p-b", name: "beta", items: [webItem({ id: "b1", token: "be1" })] }),
      ]),
    );
    const beta = elementsOf(byId(b, "jump")).find(
      (e) => e.tagName === "a" && e.textContent.startsWith("beta"),
    )!;
    for (const key of [" ", "ArrowLeft", " "]) {
      fire(beta, "keydown", { key, preventDefault() {} });
    }
    await b.flush();
    expect(new Set(b.requests)).toEqual(new Set(["/board.json"]));
    expect(b.posts).toEqual([
      {
        url: "/order",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order: ["p-b", "p-a"] }),
      },
    ]);
  });

  test("every element the script looks up by id is in the markup", async () => {
    const b = await open(oneProject([webItem({ id: "i1", token: "o2b1" })]));
    expect(b.document.fakeRequestedIds.size).toBeGreaterThan(0);
    for (const id of b.document.fakeRequestedIds) expect(html()).toContain(`id="${id}"`);
  });
});

/** The checks of A18 on the page as it stands. */
function expectTextOnly(b: Browser, board: PulseWebBoard): void {
  const strings = recordStrings(board).filter((s) => /^[a-z_-]+: /.test(s));
  expect(strings.length).toBeGreaterThan(20);
  // The hostile texts hold good addresses, and in details each is a link that
  // shows it or carries it (change pulse-short-titles); everywhere else they
  // are text like the rest.
  const links = b.document.fakeCreated.filter((el) => el.fakeAttributes.get("target") === "_blank");
  for (const link of links) {
    expect(link.tagName).toBe("a");
    const target = link.fakeAttributes.get("href") ?? "";
    expect(target).toMatch(/^https:\/\/pulse\.example\.org\/(?:x\.png)?$/);
    expect(link.fakeAttributes.get("title")).toBe(target);
    // The words behind the text are for a screen reader (change pulse-short-titles, design D7).
    expect(["link", target].map((text) => `${text} (opens in a new tab)`)).toContain(
      link.textContent,
    );
    expect(link.fakeAttributes.get("rel")).toBe("noopener noreferrer");
    let holder: FakeElement | null = link;
    while (holder !== null && !holder.classList.contains("details")) holder = holder.parentNode;
    expect(holder === null).toBe(false);
  }
  for (const el of b.document.fakeCreated) {
    expect({ tag: el.tagName, allowed: ALLOWED_TAGS.has(el.tagName) }).toEqual({
      tag: el.tagName,
      allowed: true,
    });
    for (const [name, value] of el.fakeAttributes) {
      if (links.includes(el) && (name === "href" || name === "title")) continue;
      expect({ name, allowed: ALLOWED_ATTRIBUTES.has(name) }).toEqual({ name, allowed: true });
      for (const s of strings) expect(value.includes(s)).toBe(false);
      expect(/[<>]|javascript:|example\.org/.test(value)).toBe(false);
      if (name === "href") expect(value).toMatch(/^#g[1-9]\d*$/);
      if (name === "id") expect(value).toMatch(/^g[1-9]\d*$/);
      if (name === "value") expect(value).toMatch(/^\d{1,3}$/);
      // A record text's language is not known: never a value from the record.
      if (name === "lang") expect(value).toBe("");
    }
  }
  expect(b.document.fakeCreated.filter((e) => e.tagName === "time")).toEqual([]);
  expect(b.requests.every((r) => r === "/board.json")).toBe(true);
  expect(b.sources.every((s) => s.url === "/events")).toBe(true);
  expect((globalThis as Record<string, unknown>)["pwned"]).toBeUndefined();

  const texts = textsOf(b.document.body);
  const holder = (text: string) => texts.filter((t) => t.text === text);
  const group = board.groups[0];
  const item = group?.items[0] as PulseWebItem;
  for (const text of [
    item.summary,
    // The details are text around their marks: the bold word and the link.
    ...(item.details ?? "").split("**bold** [link](https://pulse.example.org/)"),
    item.meanwhile ?? "",
    item.answer ?? "",
    item.agent,
    group?.name ?? "",
    board.markdown_page ?? "",
    group?.sessions[0]?.label ?? "",
    group?.sessions[0]?.lines.now ?? "",
    ...(group?.sessions[0]?.lines.recent ?? []),
    ...(group?.sessions[0]?.lines.next ?? []),
  ]) {
    const found = holder(text);
    expect({ text, shown: found.length > 0 }).toEqual({ text, shown: true });
    for (const t of found) expect({ text, dir: dirOf(t.parent) }).toEqual({ text, dir: "auto" });
    // The board has no language: a record text is marked lang="" inside the
    // page's lang="en" (change pulse-writing-language).
    for (const t of found) expect({ text, lang: langOf(t.parent) }).toEqual({ text, lang: "" });
  }
  // The token reads `=<token>`: the reply sign and the number, two text nodes of one ltr button.
  const tokens = b.document.fakeCreated.filter(
    (e) => e.tagName === "button" && e.textContent === `=${item.token}`,
  );
  expect(tokens.length).toBeGreaterThan(0);
  for (const t of tokens) expect(dirOf(t)).toBe("ltr");
  for (const text of [item.deadline ?? "", item.raised_at, group?.sessions[0]?.tag ?? ""]) {
    const found = holder(text);
    expect({ text, shown: found.length > 0 }).toEqual({ text, shown: true });
    for (const t of found) expect({ text, dir: dirOf(t.parent) }).toEqual({ text, dir: "ltr" });
  }
  const page = pageText(b);
  for (const g of board.groups) {
    for (const i of g.items) expect(page.includes(i.last_change?.text ?? "\u0000")).toBe(false);
  }
}

describe("record text stays text (A18)", () => {
  test("markup, a script end tag, an address, Markdown and mixed direction text show as literal text", async () => {
    const board = hostileBoard();
    const b = await open(board);
    expect(b.requests.length).toBeGreaterThan(0);
    expectTextOnly(b, board);
    expect(pageText(b)).toContain(HOSTILE[0] ?? "");
  });

  test("the same after a live update", async () => {
    const board = hostileBoard();
    const b = await open(board);
    const before = b.requests.length;
    await update(b, hostileBoard(), 7);
    expect(b.requests.length).toBeGreaterThan(before);
    expectTextOnly(b, board);
  });

  test("the token button copies only its token, and nothing while the number is changing", async () => {
    const b = await open(
      oneProject([
        webItem({ id: "i1", token: "o2b1" }),
        webItem({ id: "i2", token: "o2b2", number_changing: true }),
      ]),
    );
    const [first, second] = withClass(byId(b, "board"), "token");
    if (first === undefined || second === undefined) throw new Error("two token buttons expected");
    expect(first.tagName).toBe("button");
    expect(first.textContent).toBe("=o2b1");
    expect(dirOf(first)).toBe("ltr");
    fire(first, "click");
    await b.flush();
    expect(b.clipboard).toEqual(["=o2b1"]);
    expect(second.disabled).toBe(true);
    fire(second, "click");
    await b.flush();
    expect(b.clipboard).toEqual(["=o2b1"]);
    expect(pageText(b)).toContain("number is changing");
  });
});

/*
 * The count of the outdated servers (change stale-session-after-update,
 * design D7.5; spec `pulse-owner-asks` "The pages count the servers that
 * cannot write the board"): the page words the line itself, in English
 * like every fixed word, from the number of the board document, puts it in
 * as text before the project chips and the cards, and shows none at zero.
 */
describe("the line of the outdated servers", () => {
  const TWO =
    "2 outdated Open Second Brain servers on this machine cannot write the board: restart their sessions.";
  const ONE =
    "1 outdated Open Second Brain server on this machine cannot write the board: restart its session.";

  test("the English line from the number, as text, before the chips and the cards", async () => {
    const board = { ...sampleBoard(), language: "fr", outdated_servers: 2 };
    const b = await open(board);
    const line = byId(b, "outdated");
    expect(line.hidden).toBe(false);
    expect(line.textContent).toBe(TWO);
    // One line of text: a paragraph whose one span holds the words as text only.
    const [para] = line.children;
    expect([line.children.length, para?.tagName]).toEqual([1, "p"]);
    expect(para?.children.every((c) => c.fakeNodes.every((n) => !("tagName" in n)))).toBe(true);
    const order = elementsOf(b.document.body);
    expect(order.indexOf(line)).toBeLessThan(order.indexOf(byId(b, "jump")));
    expect(order.indexOf(line)).toBeLessThan(order.indexOf(byId(b, "board")));
    expect(elementsOf(byId(b, "board")).includes(line)).toBe(false);
    await update(b, { ...sampleBoard(), outdated_servers: 1 });
    expect(byId(b, "outdated").textContent).toBe(ONE);
  });

  test("a count past the check's bounds reads at least", async () => {
    const b = await open({
      ...sampleBoard(),
      outdated_servers: 16,
      outdated_servers_at_least: true,
    });
    expect(byId(b, "outdated").textContent).toBe(
      "At least 16 outdated Open Second Brain servers on this machine cannot write the board: " +
        "restart their sessions.",
    );
    // A check that stopped at its bounds having counted none (review of the asks,
    // finding 5) says so instead of hiding the line.
    await update(b, { ...sampleBoard(), outdated_servers: 0, outdated_servers_at_least: true });
    expect(byId(b, "outdated").hidden).toBe(false);
    expect(byId(b, "outdated").textContent).toBe(
      "The check of the outdated Open Second Brain servers on this machine could not be " +
        "completed: their count is unknown.",
    );
    await update(b, { ...sampleBoard(), outdated_servers: 0, outdated_servers_at_least: false });
    expect(byId(b, "outdated").hidden).toBe(true);
  });

  test("no line at zero, nor for a document without the number", async () => {
    const b = await open({ ...sampleBoard(), outdated_servers: 3 });
    expect(byId(b, "outdated").hidden).toBe(false);
    await update(b, { ...sampleBoard(), outdated_servers: 0 });
    expect(byId(b, "outdated").hidden).toBe(true);
    expect(byId(b, "outdated").textContent).toBe("");
    const { outdated_servers: _left, ...older } = sampleBoard();
    const c = await open(older);
    expect(byId(c, "outdated").hidden).toBe(true);
    expect(pageText(c)).not.toContain("outdated Open Second Brain");
  });
});

describe("words, layout and connection", () => {
  test("fixed words are English with board language fr, and summaries are as stored", async () => {
    // Words of right-to-left letters, built from Unicode properties.
    const rtl = rightToLeftLetters(24);
    const [w0, w1, w2, w3, w4, w5, w6, w7] = Array.from({ length: 8 }, (_, i) =>
      rtl.slice(i * 3, i * 3 + 3).join(""),
    );
    const question = `${w0} ${w1}?`;
    const outsideName = `${w5} ${w6}`;
    const items = [
      webItem({ id: "i1", token: "o2b1", summary: question, agent: w2 }),
      webItem({
        id: "i2",
        token: "o2b2",
        section: "closed",
        state: "done",
        needs_owner: false,
        summary: `${w3} ${w4}`,
        answer: w5,
      }),
    ];
    const board = webBoard(
      [
        webGroup({
          id: "p-o2b",
          name: w6!,
          items,
          sessions: [
            {
              label: w2!,
              tag: null,
              lines: { now: `${w7} ${w0}`, recent: [`${w1}${w2}`], next: [] },
            },
          ],
        }),
        webGroup({ id: "outside", name: outsideName, kind: "outside", letters: "q" }),
      ],
      {
        language: "fr",
        counts: { waiting_for_owner: 1, news: 0, blocking_work: 0, closed_recently: 1 },
      },
    );
    const b = await open(board);
    const stored = new Set(recordStrings(board));
    for (const { text } of textsOf(b.document.body)) {
      if (stored.has(text)) continue;
      expect({ text, nonLatin: /(?!\p{Script=Latin})\p{L}/u.test(text) }).toEqual({
        text,
        nonLatin: false,
      });
    }
    expect(pageText(b)).toContain(question);
    expect(pageText(b)).toContain("Outside projects");
    expect(pageText(b)).not.toContain(outsideName);
  });

  test("per project: what needs the owner, the answered, now recent and next, then the closed tail", async () => {
    const board = webBoard([
      webGroup({
        id: "p-o2b",
        name: "open-second-brain",
        sessions: [
          {
            label: "claude-agent",
            tag: null,
            lines: { now: "Writing", recent: ["Read"], next: ["Ship"] },
          },
          { label: "codex-agent", tag: "a1b2c3", lines: { now: null, recent: [], next: [] } },
        ],
        more_sessions: 1,
        items: [
          webItem({ id: "i1", token: "o2b1" }),
          webItem({
            id: "i2",
            token: "o2b2",
            section: "answered",
            state: "answered",
            needs_owner: false,
          }),
          webItem({
            id: "i3",
            token: "o2b3",
            section: "closed",
            state: "done",
            needs_owner: false,
          }),
        ],
        closed_count: 2,
      }),
      webGroup({ id: "outside", name: "outside", kind: "outside", letters: "q" }),
    ]);
    const b = await open(board);
    const groups = withClass(byId(b, "board"), "group");
    expect(groups).toHaveLength(2);
    const order = elementsOf(groups[0] as FakeElement)
      .map((e) => e.fakeAttributes.get("class") ?? "")
      .filter((c) => ["items asks", "items answered", "lines", "closed"].includes(c));
    expect(order).toEqual(["items asks", "items answered", "lines", "closed"]);
    const text = (groups[0] as FakeElement).textContent;
    for (const word of ["Now", "Recent", "Next", "1 more session", "Closed: 3"])
      expect(text).toContain(word);
    expect((groups[1] as FakeElement).textContent).toContain("Outside projects");
    expect(byId(b, "tally").textContent).toContain("waiting for you");
  });

  test("group chips under the header jump to each group by its position, never by its name", async () => {
    const board = sampleBoard();
    const b = await open(board);
    const chips = elementsOf(byId(b, "jump")).filter((e) => e.tagName === "a");
    expect(chips.map((c) => c.fakeAttributes.get("href"))).toEqual(["#g1", "#g2", "#g3", "#g4"]);
    const sections = withClass(byId(b, "board"), "group");
    expect(sections.map((g) => g.fakeAttributes.get("id"))).toEqual(["g1", "g2", "g3", "g4"]);
    // Each chip: its name and the count said in words, then the badge (hidden from a screen reader).
    expect(chips.map((c) => c.textContent)).toEqual([
      "open-second-brain, 2 waiting for you, 1 question2",
      "alpha-beta, 1 news1",
      "notes, 1 waiting for you1",
      "Outside projects, 1 waiting for you, 1 question1",
    ]);
    expect(withClass(byId(b, "jump"), "is-blocked").map((c) => c.textContent)).toEqual([
      "open-second-brain, 2 waiting for you, 1 question2",
    ]);
    const name = elementsOf(chips[0] as FakeElement).find(
      (e) => e.textContent === "open-second-brain",
    );
    expect(name?.fakeAttributes.get("dir")).toBe("auto");
    const empty = await open(webBoard([webGroup({ id: "p", name: "quiet", items: [] })]));
    const quiet = elementsOf(byId(empty, "jump")).filter((e) => e.tagName === "a");
    expect(quiet.map((c) => [c.textContent, c.fakeAttributes.get("class")])).toEqual([
      ["quiet", "is-calm is-movable"],
    ]);
  });

  test("a display name is the chip's and the card title's text, dir auto; letters and anchor unchanged", async () => {
    const board = webBoard([
      webGroup({
        id: "p-my-app",
        name: "My-App",
        display_name: "My App",
        letters: "ma",
        items: [webItem({ id: "i1", token: "ma1" })],
      }),
      webGroup({ id: "p-site", name: "site", letters: "si", items: [] }),
    ]);
    const b = await open(board);
    const chips = elementsOf(byId(b, "jump")).filter((e) => e.tagName === "a");
    expect(chips.map((c) => c.fakeAttributes.get("href"))).toEqual(["#g1", "#g2"]);
    expect(chips.map((c) => c.textContent)).toEqual([
      "My App, 1 waiting for you, 1 question1",
      "site",
    ]);
    const chipName = elementsOf(chips[0] as FakeElement).find((e) => e.textContent === "My App");
    expect(chipName?.fakeAttributes.get("dir")).toBe("auto");
    const sections = withClass(byId(b, "board"), "group");
    expect(sections.map((g) => g.fakeAttributes.get("id"))).toEqual(["g1", "g2"]);
    const title = elementsOf(sections[0] as FakeElement).find((e) => e.tagName === "h2");
    expect(title?.textContent).toBe("My App");
    const titleName = elementsOf(title as FakeElement).find(
      (e) => e.tagName === "span" && e.textContent === "My App",
    );
    expect(titleName?.fakeAttributes.get("dir")).toBe("auto");
    expect(withClass(sections[0] as FakeElement, "group-letters")[0]?.textContent).toBe("ma");
    expect(pageText(b)).not.toContain("My-App");
  });

  test("times show the browser's zone, with the full instant in title and datetime", async () => {
    const today = new Date().toISOString();
    const earlier = "2026-11-26T09:12:00.000Z";
    const b = await open(
      oneProject([
        webItem({ id: "i1", token: "o2b1", raised_at: today }),
        webItem({ id: "i2", token: "o2b2", raised_at: earlier }),
      ]),
    );
    const full = new Intl.DateTimeFormat("en-GB", { dateStyle: "full", timeStyle: "long" });
    const short = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
    const dayTime = new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
    const times = b.document.fakeCreated.filter((e) => e.tagName === "time");
    for (const [iso, text] of [
      [today, short.format(new Date(today))],
      [earlier, dayTime.format(new Date(earlier))],
    ] as const) {
      const el = times.find((t) => t.fakeAttributes.get("datetime") === iso);
      expect(el?.fakeAttributes.get("title")).toBe(full.format(new Date(iso)));
      expect(el?.textContent).toBe(text);
      expect(el?.fakeAttributes.get("dir")).toBe("ltr");
      expect(el?.fakeParent?.textContent).toBe(`since ${text}`);
    }
    for (const t of times) {
      expect(Number.isNaN(Date.parse(t.fakeAttributes.get("datetime") ?? ""))).toBe(false);
    }
  });

  test("the footer names the Markdown page as text, and no page means no line", async () => {
    const b = await open(oneProject([]));
    const line = byId(b, "markdown-page");
    expect(line.hidden).toBe(false);
    expect(line.textContent).toBe("Markdown page: Brain/views/pulse.md");
    const path = textsOf(line).find((t) => t.text === "Brain/views/pulse.md");
    expect(dirOf(path?.parent ?? null)).toBe("auto");
    expect(elementsOf(line).every((e) => !e.fakeAttributes.has("href"))).toBe(true);
    const none = await open(webBoard([], { markdown_page: null }));
    expect(byId(none, "markdown-page").hidden).toBe(true);
    expect(byId(none, "markdown-page").textContent).toBe("");
  });

  test("the sample board shows every group in its order, the old group and Outside projects marked", async () => {
    const board = sampleBoard();
    const b = await open(board);
    const titles = withClass(byId(b, "board"), "group-title");
    expect(titles.map((t) => (t.fakeNodes.at(-1) as FakeElement).textContent)).toEqual([
      "open-second-brain",
      "alpha-beta",
      "notesfrom an earlier version",
      "Outside projectsone-off work",
    ]);
    const badges = withClass(byId(b, "board"), "group-letters");
    expect(badges.map((x) => x.textContent)).toEqual(["o2b", "ab", "q"]);
    for (const badge of badges) {
      expect(badge.fakeAttributes.get("dir")).toBe("ltr");
      expect(badge.fakeAttributes.get("aria-hidden")).toBe("true");
    }
    expect(byId(b, "tally").textContent).toBe(
      "waiting for you3news1blocking work1closed recently2",
    );
    expect(
      withClass(byId(b, "board"), "token")
        .filter((t) => t.disabled)
        .map((t) => t.textContent),
    ).toEqual(["=ab2"]);
    expect(pageText(b)).toContain("was =ab1 until ");
    expect(pageText(b)).toContain("Closed: 6");
  });

  test("a cut stream shows the disconnected line with the board's time, and a reopened one hides it", async () => {
    const b = await open(oneProject([webItem({ id: "i1", token: "o2b1" })]));
    const line = byId(b, "connection");
    const stream = byId(b, "stream");
    expect(line.hidden).toBe(true);
    b.sources.at(-1)?.fakeFail();
    expect(line.hidden).toBe(false);
    expect(stream.fakeAttributes.get("data-state")).toBe("down");
    expect(byId(b, "stream-word").textContent).toBe("offline");
    expect(line.textContent.startsWith("Live updates disconnected; showing the board of ")).toBe(
      true,
    );
    expect(pageText(b)).toContain("Summary of o2b1");
    b.sources.at(-1)?.fakeOpen();
    expect(line.hidden).toBe(true);
  });

  test("a failed fetch after an announcement is tried again at 1, 2 and 4 seconds, then every 10, and the page does not say live meanwhile", async () => {
    const one = webItem({ id: "i1", token: "o2b1" });
    const b = await open(oneProject([one]));
    await update(b, oneProject([one]), 1);
    const stream = byId(b, "stream");
    expect(stream.fakeAttributes.get("data-state")).toBe("live");
    b.fetchAnswer = "fail";
    await update(b, { ...oneProject([one, webItem({ id: "i2", token: "o2b2" })]), revision: 2 }, 2);
    expect(stream.fakeAttributes.get("data-state")).not.toBe("live");
    expect(byId(b, "stream-word").textContent).not.toBe("live");
    expect(pageText(b)).not.toContain("Summary of o2b2");
    const waits: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      waits.push(...b.timers());
      b.runTimers();
      // oxlint-disable-next-line no-await-in-loop -- each retry settles before the next
      await b.flush();
      expect(stream.fakeAttributes.get("data-state")).not.toBe("live");
    }
    expect(waits).toEqual([1000, 2000, 4000, 10_000, 10_000]);
    b.fetchAnswer = "board";
    b.runTimers();
    await b.flush();
    expect(pageText(b)).toContain("Summary of o2b2");
    expect(stream.fakeAttributes.get("data-state")).toBe("live");
    expect(byId(b, "stream-word").textContent).toBe("live");
    expect(b.timers()).toEqual([]);
  });

  test("the retries of a failed fetch stop when the stream drops", async () => {
    const one = webItem({ id: "i1", token: "o2b1" });
    const b = await open(oneProject([one]));
    b.fetchAnswer = "fail";
    await update(b, { ...oneProject([one]), revision: 2 }, 2);
    expect(b.timers()).toEqual([1000]);
    b.sources.at(-1)?.fakeFail();
    expect(b.timers()).toEqual([]);
  });

  test("pageshow, a visible tab and online reconnect and refetch", async () => {
    const b = await open(oneProject([]));
    const events: Array<
      [
        { fakeListeners: Map<string, Array<(e: Record<string, unknown>) => void>> },
        string,
        Record<string, unknown>,
      ]
    > = [
      [b.window, "online", {}],
      [b.document, "visibilitychange", {}],
      [b.window, "pageshow", { persisted: true }],
    ];
    for (const [target, type, event] of events) {
      const sources = b.sources.length;
      const requests = b.requests.length;
      fire(target, type, event);
      await b.flush();
      expect({ type, newSource: b.sources.length }).toEqual({ type, newSource: sources + 1 });
      expect(b.sources.at(-2)?.fakeClosed).toBe(true);
      expect(b.requests.length).toBeGreaterThan(requests);
    }
  });

  test("addresses stay relative to the page, under a token prefix too", async () => {
    for (const [pathname, base] of [
      ["/", "/"],
      ["/s3cret-token-0123456789/", "/s3cret-token-0123456789/"],
      ["/s3cret-token-0123456789", "/s3cret-token-0123456789/"],
    ] as const) {
      const b = await open(oneProject([]), { pathname });
      expect(b.requests[0]).toBe(`${base}board.json`);
      expect(b.sources[0]?.url).toBe(`${base}events`);
    }
  });
});

describe("notifications (D14)", () => {
  const notifyText = (b: Browser) => byId(b, "notify").textContent;

  test("where the browser allows none, one line says why", async () => {
    for (const options of [{ secure: false }, { permission: undefined }] as const) {
      const b = await open(oneProject([]), options);
      expect(notifyText(b)).toBe(
        "Notifications need the page to open on the machine itself or over HTTPS",
      );
      expect(withClass(byId(b, "notify"), "notify-button")).toHaveLength(0);
    }
  });

  test("a denied permission is one line, and the page works", async () => {
    const b = await open(oneProject([webItem({ id: "i1", token: "o2b1" })]), {
      permission: "denied",
    });
    expect(notifyText(b)).toBe("Notifications are denied for this page in the browser's settings");
    expect(pageText(b)).toContain("Summary of o2b1");
  });

  test("the button asks on a click, and the grant is remembered and shown", async () => {
    const b = await open(oneProject([]), { permission: "default" });
    const [button] = withClass(byId(b, "notify"), "notify-button");
    if (button === undefined) throw new Error("no notify button");
    expect(button.textContent).toBe("Notify me");
    expect(button.fakeAttributes.get("aria-pressed")).toBe("false");
    expect(b.permissionAsked).toBe(0);
    fire(button, "click");
    await b.flush();
    expect(b.permissionAsked).toBe(1);
    const [pressed] = withClass(byId(b, "notify"), "notify-button");
    expect(pressed?.fakeAttributes.get("aria-pressed")).toBe("true");
    expect([...b.storage.values()]).toEqual(["on"]);
  });

  test("storage that throws leaves the page and the button working", async () => {
    const b = await open(oneProject([webItem({ id: "i1", token: "o2b1" })]), {
      permission: "granted",
      storageThrows: true,
    });
    expect(pageText(b)).toContain("Summary of o2b1");
    const [button] = withClass(byId(b, "notify"), "notify-button");
    expect(button?.fakeAttributes.get("aria-pressed")).toBe("true");
    fire(button as FakeElement, "click");
    await b.flush();
    expect(pageText(b)).toContain("Summary of o2b1");
  });

  test("none on the first load; one per change after it, the change text as body and never on the page", async () => {
    const pair = NOTIFY_CASES.find((c) => c.name === "new item for the owner");
    if (pair?.previous == null) throw new Error("case missing");
    const b = await open(pair.previous, { permission: "granted" });
    expect(b.notifications).toEqual([]);
    await update(b, pair.next);
    expect(b.notifications.map((n) => ({ title: n.fakeTitle, ...n.fakeOptions }))).toEqual([
      {
        title: "Pulse: open-second-brain needs you",
        body: "Need your choice between the two schemas",
        tag: "rec-raise-2",
      },
    ]);
    expect(pageText(b)).not.toContain("Need your choice between the two schemas");
    await update(b, pair.next, 3);
    expect(b.notifications).toHaveLength(1);
    b.notifications[0]?.onclick?.();
    expect(b.window.fakeFocused).toBe(1);
    const target = withClass(byId(b, "board"), "item").find((e) => e.textContent.includes("=o2b2"));
    expect(target?.fakeScrolled).toHaveLength(1);
    expect(target?.classList.contains("is-highlighted")).toBe(true);
  });

  test("with the permission denied nothing is raised and the page follows the board", async () => {
    const pair = NOTIFY_CASES.find((c) => c.name === "new item for the owner");
    if (pair?.previous == null) throw new Error("case missing");
    const b = await open(pair.previous, { permission: "denied" });
    await update(b, pair.next);
    expect(b.notifications).toEqual([]);
    expect(pageText(b)).toContain("Summary of o2b2");
  });

  test("the page's rule agrees with the module's on every case of the table", async () => {
    const b = await open(oneProject([]));
    for (const c of [...NOTIFY_CASES, ...NEWS_NOTIFY_CASES, ...MOVED_NOTIFY_CASES]) {
      expect({ name: c.name, raised: b.api.notificationsFor(c.previous, c.next) }).toEqual({
        name: c.name,
        raised: pulseNotifications(c.previous, c.next),
      });
    }
    const odd = oneProject([
      webItem({ id: "z", token: "o2b3", last_change: change("c-z", "renamed", "New letters") }),
    ]);
    expect(b.api.notificationsFor(oneProject([]), odd)).toEqual(
      pulseNotifications(oneProject([]), odd),
    );
    // A notice in the news section is titled with the tail "news", never "needs you".
    const raised = oneProject([
      webItem({
        id: "z",
        token: "o2b3",
        kind: "notice",
        section: "news",
        needs_owner: false,
        last_change: change("c-z", "raised", "The import fix is merged"),
      }),
    ]);
    expect(b.api.notificationsFor(oneProject([]), raised)).toEqual(
      pulseNotifications(oneProject([]), raised),
    );
  });

  test("every title the page raises starts with the word Pulse once, and none names the product", async () => {
    const b = await open(oneProject([]));
    const titles = [...NOTIFY_CASES, ...NEWS_NOTIFY_CASES, ...MOVED_NOTIFY_CASES].flatMap((c) =>
      (b.api.notificationsFor(c.previous, c.next) as Array<{ title: string }>).map((n) => n.title),
    );
    expect(titles.length).toBeGreaterThan(10);
    for (const title of titles) {
      expect(title.startsWith("Pulse: ")).toBe(true);
      expect(title.match(/Pulse/g)).toHaveLength(1);
      expect(title).not.toContain("Open Second Brain");
    }
  });
});
