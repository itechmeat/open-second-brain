/**
 * "Show the board", the `open` action (change task-board, WP18; design
 * D11, D11.1 to D11.6, D20.7, L2, L3, L5; spec board-show).
 *
 * Every answer carries the board as text, the `surface` it used, the
 * `actionTaken` (the fixed names of {@link OPEN_ACTIONS}), what it wrote,
 * and the local paths it may name. The surface is chosen by the decision
 * table of design D11, the first matching row winning:
 *
 *  1. Below local reach, or without the private partition or a store:
 *     refused before the table by `runBoardAction` (`remote-caller`,
 *     `no-store`).
 *  2. Surface `text`: `text-only`.
 *  3. `board_open_command: none`: `opening-off`.
 *  4. No desktop and no command, surface `auto` or `vault`: `no-desktop`.
 *  5. No desktop and no command, surface `html`: the page written, nothing
 *     opened (`no-desktop`).
 *  6. to 8. Surface `vault`: the vault board's page missing or a topic's
 *     board, Obsidian absent with no command (`vault-unavailable`), else
 *     the page opened (`opened-vault`).
 *  10. Surface `html` or `auto` and the page's folder refused:
 *     `html-refused`.
 *  11. to 13. Decided inside the one call of `publishBoardHtml`, from its
 *     one projection and the stamp read under the lock: an empty board
 *     under `auto` (`empty-board`); `auto` with the vault board on, a
 *     common or project board holding no card and no placement, Obsidian
 *     or a command, and the page showing an item (the vault page opened);
 *     else the HTML page written and opened, or refreshed within the reuse
 *     window (`opened-html`, `refreshed-html`). The opener runs after the
 *     lock is released. A lock that stays busy: `html-busy`.
 *  14. An opener that failed: an Obsidian link under `auto` falls back to
 *     the HTML page once, through one more publication; an explicit
 *     `vault` and a failed HTML opener end there (`opener-failed`). A
 *     failed launch is not an opening: the stamp's opening time is put
 *     back, so the next request starts the opener again (review of WP18,
 *     finding 5).
 *
 * A caller that is not a person at the command line (the tool, any channel
 * but `cli`) starts an opener at most once per `board_html_reuse_minutes`
 * per surface, recorded in the stamp under the page's lock: its `new` is
 * ignored inside the window (`refreshed-html`), and a vault board opened
 * inside the window is not opened again (`recently-opened`). A person at
 * the command line keeps `--new` (review of WP18, finding 1).
 *
 * Rows 1 to 10 compute their one projection without the lock and publish
 * nothing. A launcher never blocks the answer past its bound
 * (`opener.ts`), and whatever fails after the text is rendered, the answer
 * still carries the text and says what failed. The session, the
 * environment and the machine config are this process's.
 */

import { existsSync } from "node:fs";
import { homedir } from "node:os";

import { discoverConfig } from "../config.ts";
import { requireBoardHost, requireViewTargetHost, type BoardHost } from "../paths/index.ts";
import { SETTING_BOARD_VAULT_BOARD, SETTING_BOARD_VAULT_NOTES } from "../store/constants.ts";
import { foldSettings, settingValue } from "../store/fold-settings.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { BOARD_NEEDS_PRIVATE } from "./constants.ts";
import { noDesktopReason } from "./desktop.ts";
import { boardHtmlPath } from "./html-paths.ts";
import {
  boardStateRefused,
  NEVER_OPENED,
  publishBoardHtml,
  REFUSAL_HTML_REFUSED,
  updateHtmlStamp,
  type HtmlStamp,
} from "./html-state.ts";
import {
  boardMachineSettings,
  REUSE_MINUTES_DEFAULT,
  type BoardSurface,
} from "./machine-settings.ts";
import {
  obsidianLink,
  obsidianPresent,
  obsidianTarget,
  renderedViewPages,
  vaultBoardPage,
  type VaultBoardPage,
} from "./obsidian.ts";
import { openerProgram, openTarget, type OpenResult } from "./opener.ts";
import { renderBoardText } from "./render-text.ts";
import {
  levelSelector,
  showBoardAnswer,
  type BoardReadContext,
  type BoardShowRequest,
} from "./show-answer.ts";

/** The `actionTaken` values of "show the board" (design D11). */
export const OPEN_ACTIONS = Object.freeze([
  "remote-caller",
  "text-only",
  "opening-off",
  "no-desktop",
  "vault-unavailable",
  "opened-vault",
  "no-store",
  "html-refused",
  "empty-board",
  "opened-html",
  "refreshed-html",
  "html-busy",
  "opener-failed",
  "recently-opened",
] as const);
export type OpenActionTaken = (typeof OPEN_ACTIONS)[number];

/** What `open` asks for. */
export interface ShowBoardRequest extends BoardShowRequest {
  readonly layout?: "lists" | "table";
  readonly surface?: BoardSurface;
  /** Open the HTML page even inside the reuse window. */
  readonly new?: boolean;
}

/** What `open` answers: the answer object, its text, and a refusal when the store went away. */
export interface ShowBoardResult {
  readonly answer: Readonly<Record<string, unknown>>;
  readonly text: string;
  readonly refusal?: { readonly code: string; readonly message: string };
}

/** One opener's run, as the answer reports it. */
interface Attempt {
  readonly surface: "vault" | "html";
  readonly program: string;
  readonly result: OpenResult["result"];
  readonly note?: string;
  readonly reason?: string;
}

const attemptOf = (surface: Attempt["surface"], result: OpenResult): Attempt => ({
  surface,
  program: result.program,
  result: result.result,
  ...("note" in result && result.note !== undefined ? { note: result.note } : {}),
  ...("reason" in result ? { reason: result.reason } : {}),
});

/** What the vault page's absence means to a person (design D11 row 6). */
const MISSING_LINES: Readonly<Record<string, string>> = {
  "no-view-folder": "no view folder is configured (view_target)",
  "vault-board-off": "the vault board is off (board.vault_board: off)",
  "not-rendered": "it has not been rendered on this machine yet",
  "not-this-store": "the file there is not this store's",
  "needs-obsidian": "the vault board needs Obsidian to open as a board",
};

/** What each opener's run says, one line each. */
const attemptLines = (attempts: ReadonlyArray<Attempt>): string[] =>
  attempts.map((a) =>
    a.result === "opened"
      ? a.note === "still-running"
        ? `The ${a.surface} opener ${a.program} was still running at the deadline: the hand-over could not be confirmed.`
        : `The ${a.surface} opener ${a.program} ran.`
      : `The ${a.surface} opener ${a.program} failed: ${a.reason ?? "unknown"}.`,
  );

/** The answer of a store that lost the private partition under the publication (design L2). */
const refusedHere = (): ShowBoardResult => ({
  answer: { surface: "none", actionTaken: "no-store" },
  text: BOARD_NEEDS_PRIVATE,
  refusal: { code: "needs-private", message: BOARD_NEEDS_PRIVATE },
});

/** `board.vault_board` and `board.vault_notes` of the store's shared settings. */
function boardSwitches(store: StoreHandle): {
  readonly vaultBoard: boolean;
  readonly notes: boolean;
} {
  if (!store.partitions.has("shared")) return { vaultBoard: false, notes: true };
  const folded = foldSettings(
    readStreamRecords(store.root, "shared", { stream: "settings" }).records,
  );
  return {
    vaultBoard: settingValue(folded, SETTING_BOARD_VAULT_BOARD) === "on",
    notes: settingValue(folded, SETTING_BOARD_VAULT_NOTES) !== "off",
  };
}

const itemsOf = (
  answer: Readonly<Record<string, unknown>>,
): ReadonlyArray<Record<string, unknown>> =>
  Array.isArray(answer["items"]) ? (answer["items"] as Array<Record<string, unknown>>) : [];

/**
 * Show the board for `request` on `store`, at local reach, past the two
 * refusals (see the module docblock).
 */
export function showBoard(
  vault: string | null,
  request: ShowBoardRequest,
  context: BoardReadContext & { readonly configPath?: string; readonly channel?: string },
  store: StoreHandle,
  boardHost: BoardHost,
): ShowBoardResult {
  const host = requireBoardHost(boardHost, "showBoard");
  const view = requireViewTargetHost(host.view, "showBoard");
  // Anyone but a person at the command line starts an opener at most once per window (finding 1).
  const limited = context.channel !== "cli";
  let rendered: ReadonlySet<string> | undefined;
  const env = process.env;
  const platform = process.platform;
  const problems: string[] = [];
  let config: Readonly<Record<string, string>> = {};
  try {
    config = discoverConfig(context.configPath).data;
  } catch {
    problems.push(
      "the machine config could not be read; the board's machine settings are defaults",
    );
  }
  const settings = boardMachineSettings(
    config,
    env,
    request.surface === undefined ? {} : { surface: request.surface },
  );
  problems.push(...settings.problems.map((line) => `ignored: ${line}`));
  const surface = settings.surface;
  const shown: BoardShowRequest = {
    level: request.level,
    slice: request.slice,
    ...(request.fromServerStart === true ? { fromServerStart: true } : {}),
  };
  const htmlPath = boardHtmlPath(store);
  let viewDir: string | null = null;
  try {
    viewDir = view.resolveViewTargetDir(store.root, context.configPath, vault);
  } catch {
    viewDir = null;
  }
  const switches = boardSwitches(store);
  const hasCommand = settings.openCommand.kind === "command";
  const program = openerProgram(settings.openCommand, platform, env);
  const plain = (): Readonly<Record<string, unknown>> =>
    showBoardAnswer(vault, store, shown, context).answer;

  const finish = (
    answer: Readonly<Record<string, unknown>>,
    used: "text" | "vault" | "html",
    actionTaken: OpenActionTaken,
    details: Record<string, unknown> = {},
    lines: ReadonlyArray<string> = [],
  ): ShowBoardResult => {
    // The text surface looks at nothing in the vault (finding 3): no paths are named.
    const paths = (): Record<string, string> => ({
      ...(page.present ? { vaultPage: page.path } : {}),
      ...(existsSync(htmlPath) ? { htmlPage: htmlPath } : {}),
    });
    const full = {
      ...answer,
      surface: used,
      actionTaken,
      ...details,
      ...(actionTaken === "text-only" ? {} : { paths: paths() }),
      ...(problems.length > 0 ? { problems } : {}),
    };
    const board = renderBoardText(
      full,
      request.layout === undefined ? {} : { layout: request.layout },
    );
    const said = [...lines, ...problems];
    return { answer: full, text: said.length === 0 ? board : `${board}\n\n${said.join("\n")}` };
  };
  const pathLines = (): string[] => [
    ...(page.present ? [`The vault board: ${page.path}`] : []),
    ...(existsSync(htmlPath) ? [`The HTML page: ${htmlPath}`] : []),
  ];

  const reuseMs = settings.htmlReuseMinutes * 60_000;
  const within = (at: string | undefined, windowMs: number = reuseMs): boolean => {
    if (at === undefined || windowMs <= 0) return false;
    const elapsed = Date.now() - Date.parse(at);
    return elapsed >= 0 && elapsed < windowMs;
  };
  // An agent's launch window: the setting above 0, otherwise the default (closure finding 2).
  const launchMs =
    (settings.htmlReuseMinutes > 0 ? settings.htmlReuseMinutes : REUSE_MINUTES_DEFAULT) * 60_000;
  const stampOptions = {
    ...(context.configPath !== undefined ? { configPath: context.configPath } : {}),
    view,
  };
  /** The stamp `stamp` with `opened_at` put back to `previous` when it still holds `ours` (finding 5). */
  const takeBack = (ours: string, previous: string): void => {
    updateHtmlStamp(
      store,
      vault,
      (s) => (s !== null && s.opened_at === ours ? { ...s, opened_at: previous } : null),
      stampOptions,
    );
  };
  /**
   * An agent's reservation of the vault board's opener under the page's
   * lock: `granted`, `recent` (started inside the window), `busy`, or
   * `refused` where the stamp cannot be kept (closure finding 5: then
   * nothing is started, so the limit holds).
   */
  const reserveVault = (): "granted" | "recent" | "busy" | "refused" => {
    if (!limited) return "granted";
    if (boardStateRefused(store, vault, context.configPath, view)) return "refused";
    let asked = false;
    let recent = false;
    const wrote = updateHtmlStamp(
      store,
      vault,
      (s) => {
        asked = true;
        if (within(s?.vault_launched_at, launchMs)) {
          recent = true;
          return null;
        }
        const base = s ?? {
          opened_at: NEVER_OPENED,
          board: levelSelector(request.level),
          slice: request.slice,
        };
        return { ...base, vault_launched_at: new Date().toISOString() };
      },
      stampOptions,
    );
    return wrote ? "granted" : asked && recent ? "recent" : "busy";
  };
  const notReserved = (
    answer: Readonly<Record<string, unknown>>,
    reserved: "recent" | "busy" | "refused",
    path: string,
  ): ShowBoardResult =>
    reserved === "recent"
      ? finish(answer, "text", "recently-opened", { opened: path }, [
          `An agent's request started the vault board's opener on this machine within board_html_reuse_minutes; it does not start it again inside that window, and a person can open the board with o2b brain board open --surface vault: ${path}`,
        ])
      : reserved === "refused"
        ? finish(answer, "text", "html-refused", { reason: REFUSAL_HTML_REFUSED }, [
            "The vault board was not opened: an agent's request opens it only where this machine can keep the time it did, and the board's state folder lies in the vault, the store or the view folder. A person can open it with o2b brain board open --surface vault.",
          ])
        : finish(answer, "text", "html-busy", { reason: "the page could not be published" }, [
            "The vault board was not opened: another process holds the board page's lock.",
          ]);

  // Row 2.
  if (surface === "text") return finish(plain(), "text", "text-only");
  // Past the text surface only: the vault and Obsidian's configuration are looked at (finding 3).
  const page: VaultBoardPage = vaultBoardPage({
    viewDir,
    storeId: store.storeId,
    level: request.level,
    vaultBoard: switches.vaultBoard,
    rendered: () => (rendered ??= renderedViewPages(store)),
  });
  const obsidian = obsidianPresent({
    vault,
    viewDir,
    platform,
    env,
    home: env["HOME"] ?? homedir(),
  });
  // Row 3.
  if (settings.openCommand.kind === "none" || program === null) {
    return finish(plain(), "text", "opening-off", {}, [
      "Opening is off on this machine (board_open_command: none).",
      ...pathLines(),
    ]);
  }
  const noDesktop = hasCommand ? null : noDesktopReason(env, platform);
  const why =
    noDesktop === "remote-shell"
      ? "this session is a remote shell"
      : "this session has no display (no DISPLAY or WAYLAND_DISPLAY)";
  // Row 4.
  if (noDesktop !== null && (surface === "auto" || surface === "vault")) {
    return finish(plain(), "text", "no-desktop", { reason: noDesktop }, [
      `Nothing was opened: ${why}.`,
      ...pathLines(),
    ]);
  }

  /** The vault page opened through Obsidian's link, or the page's path for a command. */
  const openVault = (present: Extract<VaultBoardPage, { present: true }>) => {
    const target =
      vault !== null && viewDir !== null
        ? obsidianTarget({
            vault,
            viewDir,
            level: request.level,
            page: present.path,
            base: present.base,
            notes: switches.notes,
            setting: settings.obsidianPage,
          })
        : { path: present.path, base: false };
    const result = openTarget(program, obsidian ? obsidianLink(target.path) : target.path, {
      runtimePath: host.runtimePath,
    });
    return { target, result };
  };
  const vaultLines = (
    answer: Readonly<Record<string, unknown>>,
    target: { readonly path: string; readonly base: boolean },
  ): string[] => [
    `Asked to show ${target.path} (the vault board).`,
    `The vault board holds no card; ${itemsOf(answer).filter((item) => item["kind"] === "card").length} item(s) are only in this text.`,
    ...(target.base
      ? [
          settings.obsidianPage === "base"
            ? "board.base was opened because board_obsidian_page says base; board_obsidian_page: board opens board.md instead."
            : "board.base was opened because the Kanban plugin is not enabled and Bases is; board_obsidian_page: board opens board.md instead.",
        ]
      : []),
  ];
  // Rows 6 to 8: the vault surface asked for.
  if (surface === "vault") {
    if (!page.present) {
      const levelLine =
        request.level.kind === "topic"
          ? "The vault has no page per topic: a topic's board is shown here and in the HTML page."
          : request.level.kind === "no-project"
            ? "The vault has no page for the no-project board: it is shown here and in the HTML page."
            : `The vault board cannot open: ${MISSING_LINES[page.reason] ?? page.reason}.`;
      return finish(plain(), "text", "vault-unavailable", { reason: page.reason }, [levelLine]);
    }
    if (!obsidian && !hasCommand) {
      return finish(plain(), "text", "vault-unavailable", { reason: "needs-obsidian" }, [
        `The vault board needs Obsidian to open as a board; open ${page.path} in any editor.`,
      ]);
    }
    const answer = plain();
    const reserved = reserveVault();
    if (reserved !== "granted") return notReserved(answer, reserved, page.path);
    const { target, result } = openVault(page);
    const attempts = [attemptOf("vault", result)];
    if (result.result === "opened") {
      return finish(
        answer,
        "vault",
        "opened-vault",
        {
          opened: target.path,
          onlyInText: itemsOf(answer).filter((i) => i["kind"] === "card").length,
          attempts,
        },
        [
          ...vaultLines(answer, target),
          ...attemptLines(attempts).filter(() => result.note !== undefined),
        ],
      );
    }
    return finish(answer, "vault", "opener-failed", { attempts }, attemptLines(attempts));
  }

  // Rows 5, 10 to 13: one publication decides under the lock.
  type Decision = "empty" | "vault" | "open" | "refresh" | "write";
  /** The opening time the last publication stamped, and the one it replaced (finding 5). */
  let opening: { readonly ours: string; readonly previous: string } | null = null;
  const selector = levelSelector(request.level);
  const publish = (mode: "auto" | "html" | "write") => {
    let decision: Decision = "open";
    const published = publishBoardHtml(store, vault, {
      ...shown,
      context,
      view,
      ...(context.configPath !== undefined ? { configPath: context.configPath } : {}),
      decide: (answer, stamp, projected): HtmlStamp | null => {
        const items = itemsOf(answer);
        if (mode === "auto" && items.length === 0) {
          decision = "empty";
          return null;
        }
        const placements = projected.local.fold.placements;
        if (
          mode === "auto" &&
          switches.vaultBoard &&
          (request.level.kind === "common" || request.level.kind === "project") &&
          (obsidian || hasCommand) &&
          !items.some((i) => i["kind"] === "card" || placements.has(String(i["identity"]))) &&
          page.present &&
          page.showsItems
        ) {
          decision = "vault";
          return null;
        }
        // The launch times the stamp holds stay as they are (finding 1).
        const launches = {
          ...(stamp?.html_launched_at !== undefined
            ? { html_launched_at: stamp.html_launched_at }
            : {}),
          ...(stamp?.vault_launched_at !== undefined
            ? { vault_launched_at: stamp.vault_launched_at }
            : {}),
        };
        if (mode === "write") {
          decision = "write";
          const kept = stamp !== null && stamp.board === selector ? stamp.opened_at : NEVER_OPENED;
          return { ...launches, opened_at: kept, board: selector, slice: request.slice };
        }
        const opened = stamp !== null && within(stamp.opened_at);
        const launched = limited && within(stamp?.html_launched_at, launchMs);
        // An agent's `new` is ignored inside the window (finding 1).
        if (stamp !== null && ((opened && (request.new !== true || limited)) || launched)) {
          decision = "refresh";
          return { ...launches, opened_at: stamp.opened_at, board: selector, slice: request.slice };
        }
        decision = "open";
        const now = new Date().toISOString();
        opening = { ours: now, previous: stamp?.opened_at ?? NEVER_OPENED };
        return {
          ...launches,
          ...(limited ? { html_launched_at: now } : {}),
          opened_at: now,
          board: selector,
          slice: request.slice,
        };
      },
    });
    return { published, decision: decision as Decision };
  };
  const notPublished = (
    published: ReturnType<typeof publish>["published"],
  ): ShowBoardResult | null => {
    if ("refused" in published) {
      if (published.refused !== REFUSAL_HTML_REFUSED) return refusedHere();
      return finish(plain(), "text", "html-refused", { reason: REFUSAL_HTML_REFUSED }, [
        "The HTML page is not written: its folder lies in the vault, the store or the view folder.",
      ]);
    }
    if ("busy" in published) {
      return finish(plain(), "text", "html-busy", { reason: "the page could not be published" }, [
        "The HTML page was left as it is: another process holds its lock, or it could not be written.",
      ]);
    }
    return null;
  };

  // Row 5.
  if (noDesktop !== null) {
    const { published } = publish("write");
    const failed = notPublished(published);
    if (failed !== null) return failed;
    const answer = (published as { answer: Readonly<Record<string, unknown>> }).answer;
    return finish(answer, "html", "no-desktop", { reason: noDesktop, wrote: [htmlPath] }, [
      `Nothing was opened: ${why}. The HTML page was written: ${htmlPath}`,
    ]);
  }

  const openHtml = (
    answer: Readonly<Record<string, unknown>>,
    earlier: ReadonlyArray<Attempt>,
  ): ShowBoardResult => {
    const result = openTarget(program, htmlPath, { runtimePath: host.runtimePath });
    const attempts = [...earlier, attemptOf("html", result)];
    const extra =
      switches.vaultBoard && obsidian
        ? ["The vault board shows no card; the HTML page shows the whole board."]
        : [];
    if (result.result === "opened") {
      return finish(answer, "html", "opened-html", { wrote: [htmlPath], attempts }, [
        `Opened the HTML page: ${htmlPath}`,
        ...extra,
        ...attemptLines(attempts).filter((_, i) => i < earlier.length || result.note !== undefined),
      ]);
    }
    // A launch that failed is not an opening: a person's next request starts the opener again.
    // An agent's launch counts all the same: html_launched_at stays (closure finding 1).
    if (opening !== null) takeBack(opening.ours, opening.previous);
    return finish(answer, "html", "opener-failed", { wrote: [htmlPath], attempts }, [
      `The HTML page was written: ${htmlPath}`,
      ...attemptLines(attempts),
      limited
        ? "The HTML page was not opened. An agent's request starts the opener at most once per board_html_reuse_minutes, failed or not; a person can open it with o2b brain board open --new."
        : "Fix the opener (board_open_command), then ask with open --new.",
    ]);
  };
  const html = (
    outcome: ReturnType<typeof publish>,
    earlier: ReadonlyArray<Attempt>,
  ): ShowBoardResult => {
    const failed = notPublished(outcome.published);
    if (failed !== null) return failed;
    const answer = (outcome.published as { answer: Readonly<Record<string, unknown>> }).answer;
    if (outcome.decision === "empty") {
      const health = (answer["health"] as { readonly line?: string | null } | null) ?? null;
      const line = health?.line ?? "";
      return finish(answer, "text", "empty-board", { healthLine: line }, [
        "The board holds no item: nothing was opened.",
      ]);
    }
    if (outcome.decision === "refresh") {
      return finish(
        answer,
        "html",
        "refreshed-html",
        { wrote: [htmlPath], ...(earlier.length > 0 ? { attempts: earlier } : {}) },
        [
          `The HTML page was rewritten: ${htmlPath}`,
          limited
            ? "A page opened from it reloads itself within a minute; an agent's request opens no other inside board_html_reuse_minutes, and a person can open another with o2b brain board open --new."
            : "A page opened from it reloads itself within a minute; open --new opens another.",
          ...attemptLines(earlier),
        ],
      );
    }
    if (outcome.decision === "vault" && page.present) {
      const reserved = reserveVault();
      if (reserved !== "granted") return notReserved(answer, reserved, page.path);
      const { target, result } = openVault(page);
      if (result.result === "opened") {
        const attempts = [attemptOf("vault", result)];
        return finish(
          answer,
          "vault",
          "opened-vault",
          { opened: target.path, onlyInText: 0, attempts },
          vaultLines(answer, target),
        );
      }
      // Row 14: the link failed under auto; the HTML page once, from one more publication.
      return html(publish("html"), [attemptOf("vault", result)]);
    }
    return openHtml(answer, earlier);
  };
  return html(publish(surface === "auto" ? "auto" : "html"), []);
}
