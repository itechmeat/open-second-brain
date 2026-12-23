/**
 * The family retires only its own files, and the board's names (task-board
 * WP15, task 15.1; design D13 "Owned names", "A name already taken",
 * D19.5, D19.6, L4.6; spec board-vault-view "The family retires only its
 * own files", "The board files are owned names of the view").
 */
import { doctorRulePolicy as testRulePolicy } from "../../helpers/doctor-policy.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import * as projection from "../../../src/core/board/projection.ts";
import { runDoctor } from "../../../src/core/brain/doctor/run.ts";
import { BOARD_NAME_TAKEN_CODE } from "../../../src/core/brain/doctor/board-check.ts";
import { DIAGNOSTIC_SIGNALS } from "../../../src/core/brain/policy/signals/registry.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { catchUp } from "../../../src/core/view/catch-up.ts";
import { VIEW_DEFAULT_DIR } from "../../../src/core/view/constants.ts";
import { listReplacedVersions } from "../../../src/core/view/recover.ts";
import { projectPageName } from "../../../src/core/view/board-names.ts";
import { lastRender, loadBase } from "../../../src/core/view/view-records.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../../src/mcp/index.ts";
import { JSONRPC_VERSION } from "../../../src/core/serving/index.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { isFamilyFile, makeBoardBed, type BoardBed } from "./fixtures/board-family.ts";
import { seedSetting } from "./fixtures/seed.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../../src/core/serving/diagnostic-host.ts";
import { searchOperations } from "../../helpers/search-ports.ts";

let bed: BoardBed | undefined;
let env: StoreEnv | undefined;
afterEach(() => {
  bed?.cleanup();
  bed = undefined;
  env?.cleanup();
  env = undefined;
});

const ON = "board.vault_board";

function projectPage(b: BoardBed, prefix: string, dir = "board-projects"): string {
  return b.files().find((rel) => rel.startsWith(`${dir}/${prefix}-`))!;
}

/** A bed with the family on and two projects on the board. */
function twoProjects(prefix: string): { b: BoardBed; app: string; web: string } {
  const b = (bed = makeBoardBed(prefix));
  b.setting(ON, "on");
  const app = b.topic("App work", "project:app");
  const web = b.topic("Web work", "project:web");
  b.milestone(app, "m1", "App step");
  b.milestone(web, "m1", "Web step");
  b.pass();
  return { b, app, web };
}

describe("the generic retirement never sees the family", () => {
  test("a second pass keeps every live project page byte-identical and the generic retirement names no family file", () => {
    const { b } = twoProjects("o2b-board-retire-generic-");
    const pages = ["board.md", projectPage(b, "app"), projectPage(b, "web")];
    const before = pages.map((rel) => b.read(rel));
    const report = b.pass();
    expect(pages.map((rel) => b.read(rel))).toEqual(before);
    expect(
      report.status === "rendered" &&
        report.pages.filter((p) => isFamilyFile(p.page) && p.status === "removed"),
    ).toEqual([]);
  });
});

describe("the family's own retirement", () => {
  test("a project page whose project left the board is removed, its last bytes kept", () => {
    const { b, web } = twoProjects("o2b-board-retire-left-");
    const page = projectPage(b, "web");
    const last = b.read(page);
    b.topicStatus(web, "on-hold");
    const report = b.pass();
    expect(existsSync(join(b.view(), page))).toBe(false);
    expect(report.status === "rendered" && report.pages.find((p) => p.page === page)?.status).toBe(
      "removed",
    );
    // The writer's own bytes stay in its render record's base.
    const render = lastRender(catchUp(b.a, b.now), page)!;
    expect(loadBase(b.a, render)?.text).toBe(last);
    expect(existsSync(join(b.view(), projectPage(b, "app")))).toBe(true);
  });

  test("an edited project page is kept recoverable with o2b view recover before it is removed", () => {
    const { b, app } = twoProjects("o2b-board-retire-edited-");
    const page = projectPage(b, "app");
    const edited = `${b.read(page)}\n- [ ] typed by hand\n`;
    writeFileSync(join(b.view(), page), edited);
    b.topicStatus(app, "on-hold");
    b.pass();
    expect(existsSync(join(b.view(), page))).toBe(false);
    expect(listReplacedVersions(b.a, page, b.now).map((v) => v.text)).toContain(edited);
  });

  test("a file of another name, and one of the right shape with no render record, stay", () => {
    const { b, web } = twoProjects("o2b-board-retire-foreign-");
    const dir = join(b.view(), "board-projects");
    writeFileSync(join(dir, "notes.md"), "my notes\n");
    writeFileSync(join(dir, "zz-abcdef.md"), "my page\n");
    b.topicStatus(web, "on-hold");
    b.pass();
    expect(readFileSync(join(dir, "notes.md"), "utf8")).toBe("my notes\n");
    expect(readFileSync(join(dir, "zz-abcdef.md"), "utf8")).toBe("my page\n");
  });

  test("a page whose name is read back decomposed (NFD) is retired", () => {
    const b = (bed = makeBoardBed("o2b-board-retire-nfd-"));
    b.setting(ON, "on");
    const cafe = b.topic("Cafe work", `project:${"café"}`);
    b.milestone(cafe, "m1", "Cafe step");
    b.pass();
    const page = projectPage(b, "café");
    const nfd = page.normalize("NFD");
    expect(nfd).not.toBe(page);
    renameSync(join(b.view(), page), join(b.view(), nfd));
    b.topicStatus(cafe, "on-hold");
    b.pass();
    expect(existsSync(join(b.view(), nfd))).toBe(false);
  });

  test("a pass whose projection is partial retires nothing and is deferred", () => {
    const { b, web } = twoProjects("o2b-board-retire-partial-");
    const page = projectPage(b, "web");
    b.topicStatus(web, "on-hold");
    const real = projection.buildBoard;
    const spy = spyOn(projection, "buildBoard").mockImplementation((vault, options) => {
      const answer = real(vault, options);
      return "refused" in answer ? answer : { ...answer, partial: { sources: ["shared"] } };
    });
    try {
      const report = b.pass();
      expect(existsSync(join(b.view(), page))).toBe(true);
      expect(
        report.status === "rendered" &&
          report.pages.filter((p) => isFamilyFile(p.page)).map((p) => p.status),
      ).toEqual(["deferred"]);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("a name already taken", () => {
  test("a user's board.md at the vault root stays; the family takes the prefixed names for good", () => {
    const b = (bed = makeBoardBed("o2b-board-retire-prefixed-"));
    b.setting(ON, "on");
    const root = b.vault();
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "board.md"), "my own board\n");
    const app = b.topic("App work", "project:app");
    b.milestone(app, "m1", "App step");
    const report = b.pass({ target: root, targetOrigin: "config" });
    expect(readFileSync(join(root, "board.md"), "utf8")).toBe("my own board\n");
    expect(readFileSync(join(root, "o2b-board.md"), "utf8")).toContain("App step");
    const family =
      report.status === "rendered" ? report.pages.filter((p) => isFamilyFile(p.page)) : [];
    expect(
      family
        .map((p) => p.page)
        .filter((page) => !page.startsWith("o2b-board-cards/"))
        .toSorted(),
    ).toEqual([
      "o2b-board-projects/" + projectPageName("app") + ".md",
      "o2b-board.base",
      "o2b-board.md",
    ]);
    for (const p of family) expect(p.detail).toContain("board.md is a file of the user's");
    // For good: the plain name freed later is not taken back.
    renameSync(join(root, "board.md"), join(root, "mine.md"));
    b.topicStatus(app, "on-hold");
    b.pass({ target: root, targetOrigin: "config" });
    expect(existsSync(join(root, "board.md"))).toBe(false);
    expect(existsSync(join(root, "o2b-board-projects", `${projectPageName("app")}.md`))).toBe(
      false,
    );
    expect(readFileSync(join(root, "o2b-board.md"), "utf8")).not.toContain("App step");
  });

  test("a user's Board.md, equal to board.md under case folding, takes the plain names on every platform", () => {
    const b = (bed = makeBoardBed("o2b-board-retire-case-"));
    b.setting(ON, "on");
    mkdirSync(b.view(), { recursive: true });
    writeFileSync(join(b.view(), "Board.md"), "my own board\n");
    const app = b.topic("App work", "project:app");
    b.milestone(app, "m1", "App step");
    const report = b.pass();
    expect(readFileSync(join(b.view(), "Board.md"), "utf8")).toBe("my own board\n");
    expect(b.files().filter((rel) => /^board(\.md|\.base|-)/u.test(rel))).toEqual([]);
    expect(b.read("o2b-board.md")).toContain("App step");
    const line =
      report.status === "rendered"
        ? report.pages.find((p) => p.page === "o2b-board.md")
        : undefined;
    expect(line?.detail).toContain("Board.md is a file of the user's");
  });

  test("with the prefixed names taken too nothing is written, and doctor reports board-name-taken only at local reach", async () => {
    const e = (env = makeStoreEnv("o2b-board-retire-taken-"));
    const store = openStore({ root: e.storeRoot, device: "dev-a" });
    seedSetting(store, Date.now(), ON, "on");
    const view = join(e.vault, VIEW_DEFAULT_DIR);
    mkdirSync(view, { recursive: true });
    writeFileSync(join(view, "board.md"), "mine\n");
    writeFileSync(join(view, "o2b-board.md"), "also mine\n");
    expect(DIAGNOSTIC_SIGNALS.get(BOARD_NAME_TAKEN_CODE)?.nextCommand).toBe("o2b view render");
    const local = runDoctor(
      e.vault,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        configPath: e.configPath,
      },
      defaultConfigPath(),
    );
    const all = [...local.warnings, ...local.errors, ...(local.uncertain ?? [])];
    expect(all.filter((f) => f.code === BOARD_NAME_TAKEN_CODE).length).toBe(1);
    const server = new MCPServer(
      { vault: e.vault, configPath: e.configPath },
      { reach: TRANSPORT_REACH.remote },
    );
    await server.handleRequest({
      jsonrpc: JSONRPC_VERSION,
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "t", version: "0" },
      },
    });
    const reply = await server.handleRequest({
      jsonrpc: JSONRPC_VERSION,
      id: 2,
      method: "tools/call",
      params: { name: "brain_doctor", arguments: {} },
    });
    expect(JSON.stringify(reply)).not.toContain(BOARD_NAME_TAKEN_CODE);
  });

  test("with both name sets taken a pass writes no family file", () => {
    const b = (bed = makeBoardBed("o2b-board-retire-both-"));
    b.setting(ON, "on");
    const root = b.vault();
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "board.md"), "mine\n");
    writeFileSync(join(root, "o2b-board.md"), "also mine\n");
    const app = b.topic("App work", "project:app");
    b.milestone(app, "m1", "App step");
    const report = b.pass({ target: root, targetOrigin: "config" });
    expect(
      report.status === "rendered" && report.pages.filter((p) => isFamilyFile(p.page)),
    ).toEqual([]);
    expect(readFileSync(join(root, "board.md"), "utf8")).toBe("mine\n");
    expect(readFileSync(join(root, "o2b-board.md"), "utf8")).toBe("also mine\n");
    expect(existsSync(join(root, "o2b-board-projects"))).toBe(false);
    expect(existsSync(join(root, "board-projects"))).toBe(false);
  });
});
