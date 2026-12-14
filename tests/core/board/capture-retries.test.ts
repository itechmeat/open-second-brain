/**
 * Capture: retry identity and the project decided once (task-board WP9
 * 9.1a; design D6.4.1, D6.6, D27, D29 I3; spec board-capture "A capture's
 * project is decided once", "Capture sets a card's project", "A capture's
 * project comes only from a directory known to be the work's", "A retry or
 * a repeat never makes a second card"; finding 6 of the closure review).
 *
 * The retry key holds the request's own project field as given, never a
 * resolved value; a key the fold holds answers `duplicate` with its card,
 * whatever changed in the context; only a capture whose key no record
 * holds resolves its directory, right before it writes.
 */
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { runBoardAction } from "../../../src/core/board/actions.ts";
import * as resolver from "../../../src/core/board/project-resolver.ts";
import * as boardWrite from "../../../src/core/board/write.ts";
import { setBrainSetting } from "../../../src/core/brain/policy/settings-write.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { gitSandbox, type GitSandbox } from "../brain/git/fixtures/layouts.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { agentContext } from "./fixtures/actions.ts";
import { agentCapture, capture, captured, cardOf, cards, one } from "./fixtures/capture.ts";

// The project cases start git processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv | undefined;
let sandbox: GitSandbox | undefined;
afterEach(() => {
  sandbox?.cleanup();
  sandbox = undefined;
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string) {
  const e = (env = makeStoreEnv(prefix));
  const sb = (sandbox = gitSandbox(prefix));
  const home = sb.path("home-of-test", true);
  return { e, sb, home };
}

describe("retry identity (design D6.4.1)", () => {
  test("the same call twice answers duplicate the second time; one card", () => {
    const { e } = setup("o2b-capture-retry-");
    const first = one(capture(e.vault, [captured("next-step", "Send the report")]));
    const second = one(capture(e.vault, [captured("next-step", "Send the report")]));
    expect([first.result, second.result]).toEqual(["created", "duplicate"]);
    expect(second.identity).toBe(first.identity);
    expect(second.state).toBe("todo");
    expect(cards().length).toBe(1);
  });

  test("'send report' with project app and with project '', in both orders, gives two cards and no duplicate", () => {
    for (const order of [
      ["app", ""],
      ["", "app"],
    ]) {
      const { e } = setup("o2b-capture-scopes-");
      const results = order.map((project) =>
        one(capture(e.vault, [captured("next-step", "send report")], agentCapture({ project }))),
      );
      expect(results.map((r) => [r.result, r.project, r.projectVia])).toEqual(
        order.map((p) => ["created", p === "" ? null : "app", p === "" ? null : "explicit"]),
      );
      expect(cards().length).toBe(2);
      env?.cleanup();
      env = undefined;
      sandbox?.cleanup();
      sandbox = undefined;
    }
  });

  test("sent with no workspace known, then again after the session named a worktree of app: duplicate with the first card", () => {
    const { e, sb, home } = setup("o2b-capture-decided-once-");
    sb.repo("app");
    sb.git("app", "worktree", "add", "-q", join(sb.root, "app-feature"));
    const first = one(capture(e.vault, [captured("request", "Buy ring", "buy the ring")]));
    expect([first.result, first.project]).toEqual(["created", null]);
    // A held key answers from the fold: its project is not resolved again (ruling 10 on the review of WP9).
    const resolve = spyOn(resolver, "resolveBoardProject");
    let resolved = -1;
    let again: ReturnType<typeof one>;
    try {
      again = one(
        capture(
          e.vault,
          [captured("request", "Buy ring", "buy the ring")],
          agentCapture({ directory: join(sb.root, "app-feature"), homeDir: home }),
        ),
      );
      resolved = resolve.mock.calls.length;
    } finally {
      resolve.mockRestore();
    }
    expect(resolved).toBe(0);
    expect([again.result, again.identity, again.project]).toEqual([
      "duplicate",
      first.identity,
      null,
    ]);
    expect(cards().length).toBe(1);
  });

  test("a capture refused before any write, sent again in a new context, is decided in that context", () => {
    const { e, sb, home } = setup("o2b-capture-refused-then-");
    const app = sb.repo("app");
    const set = (value: string) =>
      setBrainSetting(
        {
          forgetDreamOwnerCheck: () => {},
          vault: e.vault,
          configPath: e.configPath,
          authority: "human",
          agent: "cli",
        },
        "board.capture",
        value,
      );
    set("off");
    const context = agentCapture({ directory: app, homeDir: home });
    expect(
      capture(e.vault, [captured("next-step", "Tag the release")], context).refused?.code,
    ).toBe("capture-off");
    set("on");
    const later = one(capture(e.vault, [captured("next-step", "Tag the release")], context));
    expect([later.result, later.project, later.projectVia]).toEqual([
      "created",
      "app",
      "repository",
    ]);
  });

  test("finding 6 of the closure review: the repository's .git removed while the process runs; the resolver runs right before each write", () => {
    const { e, sb, home } = setup("o2b-capture-resolver-");
    const app = sb.repo("app");
    const write = spyOn(boardWrite, "writeBoardRecords");
    const spyResolve = spyOn(resolver, "resolveBoardProject");
    try {
      const context = agentCapture({ directory: app, homeDir: home });
      const first = one(capture(e.vault, [captured("next-step", "Write the notes")], context));
      expect([first.project, first.projectVia]).toEqual(["app", "repository"]);
      rmSync(join(app, ".git"), { recursive: true, force: true });
      const second = one(capture(e.vault, [captured("next-step", "Cut the branch")], context));
      expect([second.result, second.project]).toEqual(["created", null]);
      // One resolution per capture, each before that capture's write.
      expect(spyResolve.mock.calls.map((c) => c[0])).toEqual([app, app]);
      const resolvedAt = spyResolve.mock.invocationCallOrder;
      const writtenAt = write.mock.invocationCallOrder;
      expect(writtenAt.length).toBe(2);
      expect(resolvedAt[0]! < writtenAt[0]! && writtenAt[0]! < resolvedAt[1]!).toBe(true);
      expect(resolvedAt[1]! < writtenAt[1]!).toBe(true);
      // A retry of the first capture resolves nothing: its key is held.
      const retry = one(capture(e.vault, [captured("next-step", "Write the notes")], context));
      expect([retry.result, retry.project]).toEqual(["duplicate", "app"]);
      expect(spyResolve.mock.calls.length).toBe(2);
    } finally {
      spyResolve.mockRestore();
      write.mockRestore();
    }
  });
});

describe("the project (design D6.6, D27)", () => {
  test("an explicit name is keyed, '!!!' is invalid-project, '' stores none", () => {
    const { e } = setup("o2b-capture-explicit-");
    const named = one(
      capture(
        e.vault,
        [captured("next-step", "Fix the docs")],
        agentCapture({ project: "Docs Site" }),
      ),
    );
    expect([named.project, named.projectVia]).toEqual(["docs-site", "explicit"]);
    const invalid = capture(
      e.vault,
      [captured("next-step", "Fix the docs")],
      agentCapture({ project: "!!!" }),
    );
    expect(invalid.refused).toMatchObject({ code: "invalid-project", field: "project" });
    const none = one(
      capture(
        e.vault,
        [captured("next-step", "Buy a birthday present")],
        agentCapture({ project: "" }),
      ),
    );
    expect([none.project, none.projectVia]).toEqual([null, null]);
    expect(cards().length).toBe(2);
  });

  test("through the capture action: a subfolder of the unlinked repository app gives app, its linked worktree app, a folder outside none", () => {
    const { e, sb, home } = setup("o2b-capture-action-project-");
    const app = sb.repo("app");
    const sub = sb.path("app/src/deep", true);
    sb.git("app", "worktree", "add", "-q", join(sb.root, "app-feature"));
    const outside = sb.path("errands", true);
    void app;
    const results = [
      ["Fix the parser", sub],
      ["Fix the lexer", join(sb.root, "app-feature")],
      ["Buy a birthday present", outside],
    ].map(([title, directory]) => {
      const answer = runBoardAction(
        e.vault,
        { action: "capture", items: [captured("next-step", title!)], session: "s-1" },
        agentContext("agent-a", { directory: directory!, homeDir: home }),
      );
      expect(answer.refusal).toBeNull();
      const [result] = (answer.answer?.["results"] ?? []) as Array<{
        project: string | null;
        projectVia: string | null;
      }>;
      return [result!.project, result!.projectVia];
    });
    expect(results).toEqual([
      ["app", "repository"],
      ["app", "repository"],
      [null, null],
    ]);
  });

  test("every answer names, per card, the project and how it was found", () => {
    const { e, sb, home } = setup("o2b-capture-answer-project-");
    const app = sb.repo("app");
    const answer = runBoardAction(
      e.vault,
      {
        action: "capture",
        items: [
          captured("next-step", "Fix the parser"),
          captured("promise", "Send the summary", "I will send the summary"),
        ],
        session: "s-1",
      },
      agentContext("agent-a", { directory: app, homeDir: home }),
    );
    expect(answer.text.split("\n")).toEqual([
      expect.stringContaining("project app (repository)"),
      expect.stringContaining("project app (repository)"),
    ]);
    expect(
      cardOf(((answer.answer?.["results"] ?? []) as Array<{ identity: string }>)[0]!.identity)
        .project,
    ).toBe("app");
  });
});
