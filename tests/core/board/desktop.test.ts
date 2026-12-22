/**
 * What the machine has, for "show the board" (task-board WP18, task 18.1;
 * design D11.1, D11.2, D11.3, D14; spec board-show "A desktop is detected
 * from the session", "Only the common board opens as the Bases file", "The
 * default surface is a machine setting"). The environment and the platform
 * are passed in; Obsidian's places are looked for in temp homes only.
 */
import {
  CLAUDE_SESSION_ROOTS_KEY,
  claudeSessionRootsSetting,
} from "../../../src/core/paths/index.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { isDesktop, noDesktopReason } from "../../../src/core/pages/desktop.ts";
import { boardMachineSettings } from "../../../src/core/board/machine-settings.ts";
import {
  obsidianConfigPlaces,
  obsidianPresent,
  obsidianTarget,
} from "../../../src/core/board/obsidian.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function temp(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

describe("a desktop is detected from the session (D11.1)", () => {
  const remote = ["SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"] as const;

  test.each(["darwin", "win32"] as const)(
    "%s is a desktop unless a remote-shell variable is set",
    (platform) => {
      expect(isDesktop({}, platform)).toBe(true);
      for (const name of remote) {
        expect(isDesktop({ [name]: "10.0.0.2 51234 10.0.0.1 22" }, platform)).toBe(false);
        expect(noDesktopReason({ [name]: "x" }, platform)).toBe("remote-shell");
      }
      expect(noDesktopReason({}, platform)).toBeNull();
    },
  );

  test("Linux is a desktop only with DISPLAY or WAYLAND_DISPLAY and no remote-shell variable", () => {
    expect(isDesktop({}, "linux")).toBe(false);
    expect(noDesktopReason({}, "linux")).toBe("no-display");
    expect(isDesktop({ DISPLAY: ":0" }, "linux")).toBe(true);
    expect(isDesktop({ WAYLAND_DISPLAY: "wayland-0" }, "linux")).toBe(true);
    expect(isDesktop({ DISPLAY: "" }, "linux")).toBe(false);
    expect(isDesktop({ DISPLAY: ":0" }, "freebsd")).toBe(true);
  });

  test("a forwarded display over a remote shell is not a desktop", () => {
    for (const name of remote) {
      const env = { DISPLAY: "localhost:10.0", [name]: "x" };
      expect(isDesktop(env, "linux")).toBe(false);
      expect(noDesktopReason(env, "linux")).toBe("remote-shell");
    }
  });
});

/** A vault with the view folder inside it, a temp home, and the platform's config folders. */
function machine(prefix: string) {
  const root = temp(prefix);
  const vault = join(root, "vault");
  const view = join(vault, "views");
  mkdirSync(view, { recursive: true });
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  return { root, vault, view, home };
}

function touch(path: string, text = "{}\n"): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

describe("Obsidian is present (D11.2)", () => {
  test.each([
    [
      "darwin",
      (m: ReturnType<typeof machine>) => join(m.home, "Library", "Application Support", "obsidian"),
      {},
    ],
    [
      "win32",
      (m: ReturnType<typeof machine>) => join(m.root, "appdata", "obsidian"),
      { APPDATA: "appdata" },
    ],
    ["linux", (m: ReturnType<typeof machine>) => join(m.home, ".config", "obsidian"), {}],
    [
      "linux",
      (m: ReturnType<typeof machine>) => join(m.root, "xdg", "obsidian"),
      { XDG_CONFIG_HOME: "xdg" },
    ],
    [
      "linux",
      (m: ReturnType<typeof machine>) =>
        join(m.home, ".var", "app", "md.obsidian.Obsidian", "config", "obsidian"),
      {},
    ],
    [
      "linux",
      (m: ReturnType<typeof machine>) =>
        join(m.home, "snap", "obsidian", "current", ".config", "obsidian"),
      {},
    ],
  ] as const)(
    "%s: with the view folder in the vault, .obsidian/ in the vault root and obsidian.json in its place",
    (platform, place, envRel) => {
      const m = machine(`o2b-obsidian-${platform}-`);
      const env = Object.fromEntries(
        Object.entries(envRel).map(([key, value]) => [key, join(m.root, value)]),
      );
      const options = { vault: m.vault, viewDir: m.view, platform, env, home: m.home };
      expect(obsidianPresent(options)).toBe(false);
      mkdirSync(join(m.vault, ".obsidian"));
      expect(obsidianPresent(options)).toBe(false);
      touch(join(place(m), "obsidian.json"));
      expect(obsidianConfigPlaces(platform, env, m.home)).toContain(
        join(place(m), "obsidian.json"),
      );
      expect(obsidianPresent(options)).toBe(true);
      // A view folder outside the vault, or no vault: not present.
      expect(obsidianPresent({ ...options, viewDir: join(m.root, "elsewhere") })).toBe(false);
      expect(obsidianPresent({ ...options, vault: null })).toBe(false);
    },
  );

  test("the Flatpak and Snap places are Linux's only, and another platform's place does not count", () => {
    const m = machine("o2b-obsidian-cross-");
    mkdirSync(join(m.vault, ".obsidian"));
    touch(join(m.home, ".config", "obsidian", "obsidian.json"));
    const options = { vault: m.vault, viewDir: m.view, env: {}, home: m.home };
    expect(obsidianPresent({ ...options, platform: "darwin" })).toBe(false);
    expect(obsidianPresent({ ...options, platform: "win32" })).toBe(false);
    expect(obsidianPresent({ ...options, platform: "linux" })).toBe(true);
  });
});

/** A vault's plugin files and the family's files in the view folder. */
function vaultWith(
  m: ReturnType<typeof machine>,
  files: { community?: string; core?: string; base?: boolean },
): void {
  const dot = join(m.vault, ".obsidian");
  mkdirSync(dot, { recursive: true });
  if (files.community !== undefined)
    writeFileSync(join(dot, "community-plugins.json"), files.community);
  if (files.core !== undefined) writeFileSync(join(dot, "core-plugins.json"), files.core);
  writeFileSync(join(m.view, "board.md"), "---\nkanban-plugin: board\n---\n");
  if (files.base === true) writeFileSync(join(m.view, "board.base"), "views: []\n");
}

describe("the page Obsidian is asked to open (D11.3)", () => {
  const common = { kind: "common" } as const;
  const target = (
    m: ReturnType<typeof machine>,
    over: Partial<Parameters<typeof obsidianTarget>[0]> = {},
  ) =>
    obsidianTarget({
      vault: m.vault,
      viewDir: m.view,
      level: common,
      page: join(m.view, "board.md"),
      base: join(m.view, "board.base"),
      notes: true,
      setting: "auto",
      ...over,
    });

  test.each([
    ["the array form", '["bases", "file-explorer"]'],
    ["the object form", '{"bases": true, "graph": false}'],
  ])(
    "auto picks board.base with Bases enabled in %s, no Kanban plugin, notes on and the base present",
    (_form, core) => {
      const m = machine("o2b-target-base-");
      vaultWith(m, { community: '["dataview"]', core, base: true });
      expect(target(m)).toEqual({ path: join(m.view, "board.base"), base: true });
    },
  );

  test.each([
    [
      "the Kanban plugin listed",
      { community: '["obsidian-kanban"]', core: '["bases"]', base: true },
      true,
    ],
    ["Bases not enabled (array)", { community: "[]", core: '["graph"]', base: true }, true],
    ["Bases off (object)", { community: "[]", core: '{"bases": false}', base: true }, true],
    ["no core-plugins.json", { community: "[]", base: true }, true],
    ["an unreadable core-plugins.json", { community: "[]", core: "{not json", base: true }, true],
    ["notes off", { community: "[]", core: '["bases"]', base: true }, false],
    ["the base missing", { community: "[]", core: '["bases"]', base: false }, true],
  ] as const)("auto opens board.md with %s", (_name, files, notes) => {
    const m = machine("o2b-target-board-");
    vaultWith(m, files);
    expect(target(m, { notes })).toEqual({ path: join(m.view, "board.md"), base: false });
  });

  test("board_obsidian_page: base opens board.base where it exists, board.md where not; board opens board.md", () => {
    const m = machine("o2b-target-setting-");
    vaultWith(m, { community: '["obsidian-kanban"]', core: "[]", base: true });
    expect(target(m, { setting: "base" })).toEqual({
      path: join(m.view, "board.base"),
      base: true,
    });
    expect(target(m, { setting: "board" }).path).toBe(join(m.view, "board.md"));
    rmSync(join(m.view, "board.base"));
    expect(target(m, { setting: "base" }).path).toBe(join(m.view, "board.md"));
  });

  test("a project board always opens its project page, also with board_obsidian_page: base", () => {
    const m = machine("o2b-target-project-");
    vaultWith(m, { community: "[]", core: '["bases"]', base: true });
    const projectPage = join(m.view, "board-projects", "app-abcdef.md");
    for (const setting of ["auto", "base", "board"] as const) {
      expect(
        target(m, { level: { kind: "project", key: "app" }, page: projectPage, setting }),
      ).toEqual({ path: projectPage, base: false });
    }
  });
});

describe("the machine settings (D14)", () => {
  test("defaults: auto, unset, auto, 30", () => {
    expect(boardMachineSettings({}, {}, {})).toEqual({
      surface: "auto",
      openCommand: { kind: "unset" },
      obsidianPage: "auto",
      htmlReuseMinutes: 30,
      problems: [],
    });
  });

  test("default, config, environment, request in that order: config vault, environment text, request html gives html", () => {
    const config = { board_surface: "vault" };
    const env = { OPEN_SECOND_BRAIN_BOARD_SURFACE: "text" };
    expect(boardMachineSettings(config, {}, {}).surface).toBe("vault");
    expect(boardMachineSettings(config, env, {}).surface).toBe("text");
    expect(boardMachineSettings(config, env, { surface: "html" }).surface).toBe("html");
  });

  test("each key with its environment twin, and the values each takes", () => {
    const settings = boardMachineSettings(
      {
        board_open_command: '["/usr/bin/firefox", "--new-window", "{target}"]',
        board_obsidian_page: "board",
        board_html_reuse_minutes: "5",
      },
      {
        OPEN_SECOND_BRAIN_BOARD_HTML_REUSE_MINUTES: "0",
        OPEN_SECOND_BRAIN_BOARD_OBSIDIAN_PAGE: "base",
      },
      {},
    );
    expect(settings).toMatchObject({
      openCommand: { kind: "command", argv: ["/usr/bin/firefox", "--new-window", "{target}"] },
      obsidianPage: "base",
      htmlReuseMinutes: 0,
    });
    expect(
      boardMachineSettings({}, { OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND: "none" }, {}).openCommand,
    ).toEqual({
      kind: "none",
    });
  });

  test.each([
    ["board_surface", "everywhere"],
    ["board_obsidian_page", "kanban"],
    ["board_html_reuse_minutes", "1441"],
    ["board_html_reuse_minutes", "-1"],
    ["board_html_reuse_minutes", "ten"],
    ["board_open_command", "firefox {target}"],
    ["board_open_command", '["/usr/bin/firefox"]'],
    ["board_open_command", "[]"],
    ["board_open_command", '["", "{target}"]'],
    ["board_open_command", '[1, "{target}"]'],
  ])("%s %s is not a value it takes: the default stands and the answer names it", (key, value) => {
    const settings = boardMachineSettings({ [key]: value }, {}, {});
    const defaults = boardMachineSettings({}, {}, {});
    expect({ ...settings, problems: [] as ReadonlyArray<string> }).toEqual(defaults);
    expect(settings.problems).toEqual([expect.stringContaining(key)]);
  });
});

describe("the claude session roots setting", () => {
  const KEY = CLAUDE_SESSION_ROOTS_KEY[1];
  const TWIN = CLAUDE_SESSION_ROOTS_KEY[0];

  test("unset: no extra roots and no problems", () => {
    expect(claudeSessionRootsSetting({}, {})).toEqual({ roots: [], problems: [] });
  });

  test("the machine config names two directories; the twin overrides it", () => {
    const config = { [KEY]: '["/roots/one", "/roots/two"]' };
    expect(claudeSessionRootsSetting(config, {}).roots).toEqual(["/roots/one", "/roots/two"]);
    expect(claudeSessionRootsSetting(config, { [TWIN]: '["/roots/env"]' }).roots).toEqual([
      "/roots/env",
    ]);
    expect(claudeSessionRootsSetting(config, { [TWIN]: '["/roots/env"]' }).problems).toEqual([]);
  });

  test.each([
    ["not json"],
    ["[1, 2]"],
    ['["relative/path"]'],
    ['["/absolute", "also/relative"]'],
    ['["/absolute", 7]'],
    ['"/absolute"'],
    ["{}"],
  ])("%s is a value it does not take: ignored, named", (value: string) => {
    const setting = claudeSessionRootsSetting({ [KEY]: value }, {});
    expect(setting.roots).toEqual([]);
    expect(setting.problems).toEqual([
      `${KEY}: ${KEY} in the machine config holds a value it does not take`,
    ]);
    const viaTwin = claudeSessionRootsSetting({}, { [TWIN]: value });
    expect(viaTwin.roots).toEqual([]);
    expect(viaTwin.problems).toEqual([`${KEY}: ${TWIN} holds a value it does not take`]);
  });

  test("an invalid config and a valid twin: the twin stands, the config is named", () => {
    const setting = claudeSessionRootsSetting({ [KEY]: "broken" }, { [TWIN]: '["/roots/env"]' });
    expect(setting.roots).toEqual(["/roots/env"]);
    expect(setting.problems).toEqual([
      `${KEY}: ${KEY} in the machine config holds a value it does not take`,
    ]);
  });
});
