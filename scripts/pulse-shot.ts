#!/usr/bin/env -S bun
/**
 * `bun run scripts/pulse-shot.ts <scene.json> <out.png>` - a picture of the
 * pulse page with made-up data, for a post, the README or a look at a
 * change of the page.
 *
 * The page is the packaged one, served on a free loopback port. The board
 * comes from the scene file alone: the tool loads no code of the product
 * and opens no brain, no vault and no config, so nothing of a real board
 * can reach the picture. `scripts/pulse-shot.example.json` shows every field of a
 * scene; an unknown field, a wrong kind and a text longer than the board
 * takes are refused with the place in the file. Every disclosure is opened,
 * and the notification button and the footer are left out.
 *
 * Options: `--width <px>` (320 to 2000, default 1000), `--scale <1..4>`
 * (default 2), `--light` (default: the dark theme).
 *
 * It needs Bun 1.4 or newer and an installed Chrome, Chromium, Edge or
 * Brave; `BUN_CHROME_PATH` names one that is not found by itself.
 * Development only: the package does not ship it.
 */
import { extname, resolve } from "node:path";

const SHELL = resolve(import.meta.dir, "../src/core/pages/pulse/web/shell.html");

/** What `brain_pulse` takes of a text, and how many work lines of one kind; the test holds them to the product's. */
export const SCENE_LIMITS = { summary: 120, details: 1500, meanwhile: 200, line: 200, lines: 3 };

const KINDS = ["question", "approval", "action", "notice"] as const;

// The board document as the page reads it. The test of this tool holds
// these shapes to the ones the product serves.

interface SceneItem {
  readonly id: string;
  readonly token: string;
  readonly former_token: null;
  readonly was_until: null;
  readonly number_changing: false;
  readonly section: "open" | "news" | "closed";
  readonly kind: (typeof KINDS)[number];
  readonly state: "open" | "done";
  readonly waiting: "blocked" | "continuing" | null;
  readonly blocked: boolean;
  readonly stale: false;
  readonly agent: string;
  readonly raised_at: string;
  readonly updated_at: string;
  readonly deadline: null;
  readonly summary: string;
  readonly details: string | null;
  readonly meanwhile: string | null;
  readonly answer: string | null;
  readonly closed_at: string | null;
  readonly withdrawn: false;
  readonly needs_owner: boolean;
  readonly archived: false;
  readonly last_change: null;
  readonly replaces: ReadonlyArray<never>;
  readonly replaced_by: null;
}

interface SceneSession {
  readonly label: string;
  readonly tag: null;
  readonly lines: {
    readonly now: string | null;
    readonly recent: ReadonlyArray<string>;
    readonly next: ReadonlyArray<string>;
  };
}

interface SceneGroup {
  readonly id: string;
  readonly name: string;
  readonly display_name: null;
  readonly letters: string;
  readonly kind: "project";
  readonly sessions: ReadonlyArray<SceneSession>;
  readonly more_sessions: 0;
  readonly items: ReadonlyArray<SceneItem>;
  readonly closed_count: 0;
}

export interface SceneBoard {
  readonly schema: 1;
  readonly language: "en";
  readonly generated_at: string;
  readonly last_change_at: string | null;
  readonly markdown_page: null;
  readonly notice: false;
  readonly outdated_servers: 0;
  readonly outdated_servers_at_least: false;
  readonly outdated_server_list: ReadonlyArray<never>;
  readonly counts: {
    readonly waiting_for_owner: number;
    readonly news: number;
    readonly blocking_work: number;
    readonly closed_recently: number;
  };
  readonly groups: ReadonlyArray<SceneGroup>;
}

const MINUTE_MS = 60_000;
const READY_MS = 10_000;
/** The space kept under the last project, in CSS pixels. */
const BOTTOM_MARGIN = 24;

type Fields = Readonly<Record<string, unknown>>;

function fieldsOf(value: unknown, at: string, allowed: ReadonlyArray<string>): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${at}: expected an object`);
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new Error(`${at}.${key}: unknown field; known: ${allowed.join(", ")}`);
    }
  }
  return value as Fields;
}

function listOf(value: unknown, at: string): ReadonlyArray<unknown> {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${at}: expected a list`);
  return value;
}

function optionalText(value: unknown, at: string, max: number): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${at}: expected a text that is not empty`);
  }
  if ([...value].length > max) throw new Error(`${at}: longer than ${max} characters`);
  return value;
}

function text(value: unknown, at: string, max: number): string {
  const read = optionalText(value, at, max);
  if (read === null) throw new Error(`${at}: missing`);
  return read;
}

function itemOf(value: unknown, at: string, token: string, now: number): SceneItem {
  const raw = fieldsOf(value, at, [
    "kind",
    "summary",
    "details",
    "agent",
    "minutesAgo",
    "blocked",
    "meanwhile",
    "answer",
  ]);
  const kind = KINDS.find((known) => known === raw.kind);
  if (kind === undefined) throw new Error(`${at}.kind: expected one of ${KINDS.join(", ")}`);
  const minutes = raw.minutesAgo ?? 0;
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes < 0) {
    throw new Error(`${at}.minutesAgo: expected a number from 0`);
  }
  if (raw.blocked !== undefined && typeof raw.blocked !== "boolean") {
    throw new Error(`${at}.blocked: expected true or false`);
  }
  const blocked = raw.blocked === true;
  const meanwhile = optionalText(raw.meanwhile, `${at}.meanwhile`, SCENE_LIMITS.meanwhile);
  const answer = optionalText(raw.answer, `${at}.answer`, SCENE_LIMITS.details);
  const notice = kind === "notice";
  if (notice && (blocked || meanwhile !== null)) {
    throw new Error(`${at}: a notice waits for nobody, so it has no blocked and no meanwhile`);
  }
  if (!notice && answer === null && !blocked && meanwhile === null) {
    throw new Error(`${at}: an open ask is blocked or says what goes on in meanwhile`);
  }
  const when = new Date(now - minutes * MINUTE_MS).toISOString();
  const closed = answer !== null;
  return {
    id: token,
    token,
    former_token: null,
    was_until: null,
    number_changing: false,
    section: closed ? "closed" : notice ? "news" : "open",
    kind,
    state: closed ? "done" : "open",
    waiting: notice ? null : blocked ? "blocked" : "continuing",
    blocked: blocked && !closed,
    stale: false,
    agent: text(raw.agent, `${at}.agent`, SCENE_LIMITS.summary),
    raised_at: when,
    updated_at: when,
    deadline: null,
    summary: text(raw.summary, `${at}.summary`, SCENE_LIMITS.summary),
    details: optionalText(raw.details, `${at}.details`, SCENE_LIMITS.details),
    meanwhile,
    answer,
    closed_at: closed ? when : null,
    withdrawn: false,
    needs_owner: !notice && !closed,
    archived: false,
    last_change: null,
    replaces: [],
    replaced_by: null,
  };
}

function sessionOf(value: unknown, at: string): SceneSession {
  const raw = fieldsOf(value, at, ["agent", "now", "recent", "next"]);
  const lines = (key: "recent" | "next") => {
    const listed = listOf(raw[key], `${at}.${key}`);
    if (listed.length > SCENE_LIMITS.lines) {
      throw new Error(`${at}.${key}: more than ${SCENE_LIMITS.lines} lines`);
    }
    return listed.map((line, i) => text(line, `${at}.${key}[${i}]`, SCENE_LIMITS.line));
  };
  return {
    label: text(raw.agent, `${at}.agent`, SCENE_LIMITS.summary),
    tag: null,
    lines: {
      now: optionalText(raw.now, `${at}.now`, SCENE_LIMITS.line),
      recent: lines("recent"),
      next: lines("next"),
    },
  };
}

function groupOf(value: unknown, at: string, now: number): SceneGroup {
  const raw = fieldsOf(value, at, ["name", "letters", "items", "work"]);
  const letters = text(raw.letters, `${at}.letters`, 4);
  if (!/^[a-z0-9]{1,3}[a-z]$/.test(letters)) {
    throw new Error(`${at}.letters: expected two to four small letters or digits, a letter last`);
  }
  const items = listOf(raw.items, `${at}.items`).map((item, i) =>
    itemOf(item, `${at}.items[${i}]`, `${letters}${i + 1}`, now),
  );
  const inSection = (section: SceneItem["section"]) =>
    items.filter((item) => item.section === section);
  return {
    id: letters,
    name: text(raw.name, `${at}.name`, 64),
    display_name: null,
    letters,
    kind: "project",
    sessions: listOf(raw.work, `${at}.work`).map((work, i) => sessionOf(work, `${at}.work[${i}]`)),
    more_sessions: 0,
    items: [...inSection("open"), ...inSection("news"), ...inSection("closed")],
    closed_count: 0,
  };
}

/** The board document of a scene; throws with the place of the first fault. */
export function sceneBoard(scene: unknown, now: number): SceneBoard {
  const raw = fieldsOf(scene, "scene", ["projects"]);
  const groups = listOf(raw.projects, "scene.projects").map((project, i) =>
    groupOf(project, `scene.projects[${i}]`, now),
  );
  if (groups.length === 0) throw new Error("scene.projects: expected at least one project");
  if (new Set(groups.map((group) => group.letters)).size !== groups.length) {
    throw new Error("scene.projects: two projects have the same letters");
  }
  const items = groups.flatMap((group) => group.items);
  const changes = items.map((item) => item.updated_at).toSorted();
  return {
    schema: 1,
    language: "en",
    generated_at: new Date(now).toISOString(),
    last_change_at: changes.at(-1) ?? null,
    markdown_page: null,
    notice: false,
    outdated_servers: 0,
    outdated_servers_at_least: false,
    outdated_server_list: [],
    counts: {
      waiting_for_owner: items.filter((item) => item.needs_owner).length,
      news: items.filter((item) => item.section === "news").length,
      blocking_work: items.filter((item) => item.blocked).length,
      closed_recently: items.filter((item) => item.section === "closed").length,
    },
    groups,
  };
}

/** Serve the packaged page with `board` on a free loopback port. */
export function serveScene(board: SceneBoard): { readonly address: string; stop(): Promise<void> } {
  const document = JSON.stringify({ ...board, revision: 0 });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    routes: {
      "/": () => new Response(Bun.file(SHELL)),
      "/board.json": () =>
        new Response(document, { headers: { "Content-Type": "application/json" } }),
      // One announcement; the stream then stays open, so the page says it is live.
      "/events": () =>
        new Response(
          new ReadableStream({
            start(stream) {
              stream.enqueue('data: {"revision":0}\n\n');
            },
          }),
          { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } },
        ),
    },
    fetch: () => new Response(null, { status: 404 }),
  });
  return { address: server.url.href, stop: () => server.stop(true) };
}

export interface ShotOptions {
  readonly width: number;
  readonly scale: number;
  readonly light: boolean;
}

/** Prepares the drawn page and returns the height to keep; runs in the page. */
const PREPARE = `(async () => {
  const ready = () =>
    document.getElementById("board").getAttribute("aria-busy") === "false" &&
    document.getElementById("stream").getAttribute("data-state") === "live";
  const end = Date.now() + ${READY_MS};
  while (!ready()) {
    if (Date.now() > end) throw new Error("the page drew no live board");
    await new Promise((done) => setTimeout(done, 50));
  }
  for (const box of document.querySelectorAll("details")) box.open = true;
  document.getElementById("notify").style.visibility = "hidden";
  document.querySelector("footer.foot").style.display = "none";
  await document.fonts.ready;
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const groups = [...document.getElementById("board").children];
  const bottom = Math.max(...groups.map((group) => group.getBoundingClientRect().bottom));
  return Math.ceil(bottom + scrollY) + ${BOTTOM_MARGIN};
})()`;

/** The page at `address` as PNG bytes. */
async function shoot(address: string, options: ShotOptions): Promise<Buffer> {
  await using view = new Bun.WebView({
    width: options.width,
    height: 1000,
    // A browser of its own: never a tab in the one the user has open.
    backend: { type: "chrome", url: false },
  });
  try {
    await view.navigate("about:blank");
  } catch (err) {
    throw new Error(
      "the browser did not start; name another one in BUN_CHROME_PATH, for example a " +
        "chrome-headless-shell where the system refuses the sandbox of a full Chrome, or " +
        "leave TMPDIR unset for a browser installed as a snap",
      { cause: err },
    );
  }
  await view.cdp("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: options.light ? "light" : "dark" },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  });
  await view.cdp("Emulation.setDeviceMetricsOverride", {
    width: options.width,
    height: 1000,
    deviceScaleFactor: options.scale,
    mobile: false,
  });
  await view.navigate(address);
  const height = Number(await view.evaluate(PREPARE));
  const shot = (await view.cdp("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: options.width, height, scale: 1 },
  })) as { readonly data: string };
  return Buffer.from(shot.data, "base64");
}

const USAGE =
  "usage: bun run scripts/pulse-shot.ts <scene.json> <out.png> [--width <320..2000>] [--scale <1..4>] [--light]";

/** The arguments of the command line; throws with the usage on a wrong one. */
export function shotArguments(
  args: ReadonlyArray<string>,
): ShotOptions & { readonly scene: string; readonly out: string } {
  const paths: string[] = [];
  let width = 1000;
  let scale = 2;
  let light = false;
  const whole = (name: string, value: string | undefined, min: number, max: number): number => {
    const read = value !== undefined && /^\d+$/.test(value) ? Number(value) : Number.NaN;
    if (!(read >= min && read <= max)) {
      throw new Error(`${name}: expected a whole number from ${min} to ${max}\n${USAGE}`);
    }
    return read;
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (arg === "--light") light = true;
    else if (arg === "--width") width = whole(arg, args[(i += 1)], 320, 2000);
    else if (arg === "--scale") scale = whole(arg, args[(i += 1)], 1, 4);
    else if (arg.startsWith("-")) throw new Error(`unknown option ${arg}\n${USAGE}`);
    else paths.push(arg);
  }
  const [scene, out] = paths;
  if (scene === undefined || out === undefined || paths.length > 2) throw new Error(USAGE);
  if (extname(out).toLowerCase() !== ".png") {
    throw new Error(`${out}: the picture is written as .png\n${USAGE}`);
  }
  return { scene, out, width, scale, light };
}

async function main(): Promise<void> {
  const options = shotArguments(process.argv.slice(2));
  const board = sceneBoard(await Bun.file(options.scene).json(), Date.now());
  const listener = serveScene(board);
  try {
    await Bun.write(options.out, await shoot(listener.address, options));
  } finally {
    await listener.stop();
  }
  console.log(`written: ${options.out}`);
}

if (import.meta.main) {
  try {
    await main();
  } catch (err) {
    console.error(`pulse-shot: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}
