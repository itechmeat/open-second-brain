/**
 * The board projection at `audience: local` (task-board WP3, task 3.2;
 * design D4, D22, D26 `buildBoard`; spec board-projection "The board is
 * computed from the records, not stored", "Project and topic are
 * independent", "A topic's scope decides only the project of its
 * milestones", "A milestone carries no project of its own", "A pledge
 * appears as itself", "An obligation occurrence appears before it is due
 * and returns after completion", "A topic milestone appears as itself",
 * "Every item has a stable identity", "Vault notes never make an item").
 *
 * Every case runs on a temp vault with a store that holds both partitions,
 * each source written through its own writer.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import * as boardRead from "../../../src/core/board/read.ts";
import { completeObligation } from "../../../src/core/commitments/obligations.ts";
import { fulfillPledge } from "../../../src/core/commitments/pledges.ts";
import { runTopicAction } from "../../../src/core/topics/actions.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import {
  NOW,
  boardRecords,
  card,
  identities,
  itemOf,
  localBoard,
  milestone,
  obligation,
  placement,
  pledge,
  topic,
  topicStatus,
  treeState,
  writeBoard,
  writeSource,
} from "./fixtures/projection.ts";

const REPO = join(import.meta.dir, "..", "..", "..");

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string): StoreEnv {
  env = makeStoreEnv(prefix);
  writeSource(env.vault);
  return env;
}

const at = (iso: string): Date => new Date(`${iso}T12:00:00Z`);

/** The identities of the local board of `level` in the current test's vault. */
function on(level: Parameters<typeof localBoard>[1]): string[] {
  return identities(localBoard(env!.vault, level));
}

describe("pledges", () => {
  test("an open pledge is in To do, overdue computed on read", () => {
    const e = setup("o2b-projection-pledge-open-");
    const slug = pledge(e.vault, "Send the draft", "2026-06-17");
    const item = itemOf(localBoard(e.vault), `pledge:${slug}`);
    expect(item).toMatchObject({
      kind: "pledge",
      column: "todo",
      due: "2026-06-17",
      overdue: true,
    });
    expect(
      itemOf(localBoard(e.vault, { kind: "common" }, { now: at("2026-06-16") }), `pledge:${slug}`)
        ?.overdue,
    ).toBe(false);
  });

  test("a fulfilled pledge is in Done for the window, the boundary day included, then gone", () => {
    const e = setup("o2b-projection-pledge-done-");
    const slug = pledge(e.vault, "Send the draft", "2026-06-25");
    fulfillPledge(e.vault, { slug, date: "2026-06-19", now: NOW });
    const column = (day: string) =>
      itemOf(localBoard(e.vault, { kind: "common" }, { now: at(day) }), `pledge:${slug}`)?.column;
    expect(column("2026-06-19")).toBe("done");
    expect(column("2026-07-03")).toBe("done");
    expect(column("2026-07-04")).toBeUndefined();
  });

  test("an archived pledge is absent", () => {
    const e = setup("o2b-projection-pledge-archived-");
    const slug = pledge(e.vault, "Send the draft", "2026-06-25");
    const archive = join(e.vault, "Brain", "pledges", "archive");
    mkdirSync(archive, { recursive: true });
    renameSync(join(e.vault, "Brain", "pledges", `${slug}.md`), join(archive, `${slug}.md`));
    expect(identities(localBoard(e.vault))).not.toContain(`pledge:${slug}`);
  });

  test("a pledge fulfilled through fulfillPledge moves to Done on the next read with no board write", () => {
    const e = setup("o2b-projection-pledge-fulfil-");
    const slug = pledge(e.vault, "Send the draft", "2026-06-25");
    expect(itemOf(localBoard(e.vault), `pledge:${slug}`)?.column).toBe("todo");
    fulfillPledge(e.vault, { slug, date: "2026-06-19", now: NOW });
    expect(itemOf(localBoard(e.vault), `pledge:${slug}`)?.column).toBe("done");
    expect(boardRecords(e.storeRoot, "private")).toEqual([]);
    expect(boardRecords(e.storeRoot, "shared")).toEqual([]);
  });
});

describe("obligation occurrences", () => {
  test("an occurrence is present from its lead date and absent the day before", () => {
    const e = setup("o2b-projection-occurrence-lead-");
    const slug = obligation(e.vault, "Pay rent", "monthly", "2026-07-01");
    const shown = (day: string) =>
      identities(localBoard(e.vault, { kind: "common" }, { now: at(day) })).includes(
        `obligation:${slug}@2026-07-01`,
      );
    expect(shown("2026-06-23")).toBe(false);
    expect(shown("2026-06-24")).toBe(true);
  });

  test("a completed occurrence is in Done under its original due date, also when completed late", () => {
    const e = setup("o2b-projection-occurrence-done-");
    const onTime = obligation(e.vault, "Water plants", "weekly", "2026-06-19");
    completeObligation(e.vault, { slug: onTime, date: "2026-06-19" });
    const late = obligation(e.vault, "Weekly sync", "weekly", "2026-06-15");
    completeObligation(e.vault, { slug: late, date: "2026-06-18" });
    const answer = localBoard(e.vault);
    expect(itemOf(answer, `obligation:${onTime}@2026-06-19`)?.column).toBe("done");
    expect(itemOf(answer, `obligation:${late}@2026-06-15`)?.column).toBe("done");
    expect(itemOf(answer, `obligation:${late}@2026-06-18`)).toBeUndefined();
  });

  test("a page without last_due is in Done under last_done", () => {
    const e = setup("o2b-projection-occurrence-legacy-");
    const slug = obligation(e.vault, "Water plants", "weekly", "2026-06-12");
    const path = join(e.vault, "Brain", "obligations", `${slug}.md`);
    writeFileSync(
      path,
      readFileSync(path, "utf8")
        .replace("last_done: \n", "last_done: 2026-06-14\n")
        .replace("next_due: 2026-06-12", "next_due: 2026-06-21"),
      "utf8",
    );
    expect(itemOf(localBoard(e.vault), `obligation:${slug}@2026-06-14`)?.column).toBe("done");
  });

  test("a daily obligation completed yesterday and today gives one Done row, today's", () => {
    const e = setup("o2b-projection-occurrence-daily-");
    const slug = obligation(e.vault, "Water plants", "daily", "2026-06-18");
    completeObligation(e.vault, { slug, date: "2026-06-18" });
    completeObligation(e.vault, { slug, date: "2026-06-19" });
    const done = localBoard(e.vault).items.filter(
      (item) => item.kind === "obligation" && item.column === "done",
    );
    expect(done.map((item) => item.identity)).toEqual([`obligation:${slug}@2026-06-19`]);
  });

  test("the next occurrence is absent until its lead date", () => {
    const e = setup("o2b-projection-occurrence-next-");
    const slug = obligation(e.vault, "Pay rent", "monthly", "2026-06-19");
    completeObligation(e.vault, { slug, date: "2026-06-19" });
    expect(identities(localBoard(e.vault))).not.toContain(`obligation:${slug}@2026-07-19`);
    expect(
      identities(localBoard(e.vault, { kind: "common" }, { now: at("2026-07-12") })),
    ).toContain(`obligation:${slug}@2026-07-19`);
  });

  test("an occurrence placed in Doing and completed with the obligation's own function shows Done", () => {
    const e = setup("o2b-projection-occurrence-placed-");
    const slug = obligation(e.vault, "Water plants", "weekly", "2026-06-19");
    const identity = `obligation:${slug}@2026-06-19`;
    writeBoard(e.vault, [placement(identity, "doing")]);
    expect(itemOf(localBoard(e.vault), identity)?.column).toBe("doing");
    completeObligation(e.vault, { slug, date: "2026-06-19" });
    expect(itemOf(localBoard(e.vault), identity)?.column).toBe("done");
  });
});

describe("milestones", () => {
  test("milestones by topic status, with the owner topic in the identity", () => {
    const e = setup("o2b-projection-milestones-");
    void e;
    const statuses = ["active", "waiting", "blocked", "on-hold", "done", "closed"] as const;
    const ids = new Map<string, string>();
    for (const status of statuses) {
      const id = topic(`Topic ${status}`, "personal");
      milestone(id, "m1", `Milestone ${status}`);
      if (status !== "active") topicStatus(id, status);
      ids.set(status, id);
    }
    const doneOne = topic("Topic with a done milestone", "personal");
    milestone(doneOne, "m2", "Shipped");
    runTopicAction(
      {
        action: "record",
        topic: doneOne,
        kind: "milestone-done",
        fields: { milestone: "m2" },
        authority: "human",
      },
      { humanRequest: true },
    );
    const answer = localBoard(env!.vault);
    const of = (status: string) => itemOf(answer, `milestone:${ids.get(status)}/m1`);
    expect(of("active")).toMatchObject({
      kind: "milestone",
      column: "todo",
      topic: ids.get("active"),
    });
    expect(of("waiting")).toMatchObject({ column: "waiting", waitingFor: "waiting" });
    expect(of("blocked")).toMatchObject({ column: "waiting", waitingFor: "blocked" });
    expect(of("on-hold")).toBeUndefined();
    expect(of("done")).toBeUndefined();
    expect(of("closed")).toBeUndefined();
    expect(itemOf(answer, `milestone:${doneOne}/m2`)?.column).toBe("done");
  });

  test("two merged topics holding one item id give two items, shown under the topic merged into", () => {
    setup("o2b-projection-milestones-merged-");
    const a = topic("First", "personal");
    const b = topic("Second", "personal");
    milestone(a, "m1", "First milestone");
    milestone(b, "m1", "Second milestone");
    runTopicAction(
      { action: "merge", topic: a, into: b, authority: "human" },
      { humanRequest: true },
    );
    const answer = localBoard(env!.vault);
    expect(itemOf(answer, `milestone:${a}/m1`)?.topic).toBe(b);
    expect(itemOf(answer, `milestone:${b}/m1`)?.topic).toBe(b);
  });

  test("milestones by project: a topic's scope decides only its milestones' project", () => {
    setup("o2b-projection-milestones-project-");
    const app = topic("App work", "project:app");
    const appUpper = topic("App work two", "project:App");
    const personal = topic("Mine", "personal");
    milestone(app, "m1", "App milestone");
    milestone(appUpper, "m1", "App milestone two");
    milestone(personal, "m1", "Personal milestone");
    const appBoard = on({ kind: "project", key: "app" });
    expect(appBoard).toContain(`milestone:${app}/m1`);
    expect(appBoard).toContain(`milestone:${appUpper}/m1`);
    expect(appBoard).not.toContain(`milestone:${personal}/m1`);
    expect(on({ kind: "project", key: "site" })).not.toContain(`milestone:${app}/m1`);
    expect(on({ kind: "common" })).toContain(`milestone:${personal}/m1`);
    expect(on({ kind: "no-project" })).toContain(`milestone:${personal}/m1`);
    expect(on({ kind: "no-project" })).not.toContain(`milestone:${app}/m1`);
    expect(on({ kind: "topic", id: personal })).toEqual([`milestone:${personal}/m1`]);
  });
});

describe("project and topic are independent", () => {
  test("a card of the project app on a personal topic keeps its project", () => {
    setup("o2b-projection-card-project-");
    const personal = topic("Mine", "personal");
    const identity = card(env!.vault, "Fix the login", { project: "app", topic: personal });
    expect(itemOf(localBoard(env!.vault, { kind: "project", key: "app" }), identity)).toMatchObject(
      {
        project: "app",
        topic: personal,
      },
    );
    expect(identities(localBoard(env!.vault, { kind: "topic", id: personal }))).toContain(identity);
  });

  test("a card whose topic merged away is shown under the topic it merged into", () => {
    setup("o2b-projection-card-merged-");
    const a = topic("First", "personal");
    const b = topic("Second", "personal");
    const identity = card(env!.vault, "Fix the login", { topic: a });
    runTopicAction(
      { action: "merge", topic: a, into: b, authority: "human" },
      { humanRequest: true },
    );
    expect(itemOf(localBoard(env!.vault), identity)?.topic).toBe(b);
  });

  test("level topic holds that topic's cards of any project and none, and its milestones", () => {
    setup("o2b-projection-level-topic-");
    const scoped = topic("App work", "project:app");
    milestone(scoped, "m1", "App milestone");
    const ofApp = card(env!.vault, "App card", { project: "app", topic: scoped });
    const ofSite = card(env!.vault, "Site card", { project: "site", topic: scoped });
    const none = card(env!.vault, "Loose card", { topic: scoped });
    const elsewhere = card(env!.vault, "Other card", { project: "app" });
    const answer = localBoard(env!.vault, { kind: "topic", id: scoped });
    expect(identities(answer)).toEqual([ofApp, ofSite, none, `milestone:${scoped}/m1`].toSorted());
    expect(identities(answer)).not.toContain(elsewhere);
    // A card's topic never sets its project.
    expect(itemOf(answer, none)?.project).toBeNull();
  });

  test("level project with key café holds a card stored with project café", () => {
    setup("o2b-projection-level-cafe-");
    const identity = card(env!.vault, "Order beans", { project: "café" });
    expect(identities(localBoard(env!.vault, { kind: "project", key: "café" }))).toContain(
      identity,
    );
  });

  test("level no-project holds the cards without a project, pledges and occurrences", () => {
    const e = setup("o2b-projection-level-none-");
    const loose = card(e.vault, "Loose card");
    const ofApp = card(e.vault, "App card", { project: "app" });
    const p = pledge(e.vault, "Send the draft", "2026-06-25");
    const o = obligation(e.vault, "Water plants", "weekly", "2026-06-20");
    const none = identities(localBoard(e.vault, { kind: "no-project" }));
    expect(none).toEqual([loose, `pledge:${p}`, `obligation:${o}@2026-06-20`].toSorted());
    expect(none).not.toContain(ofApp);
  });

  test("pledges and obligations have no project: on the common and no-project boards only", () => {
    const e = setup("o2b-projection-projected-no-project-");
    const p = pledge(e.vault, "Send the draft", "2026-06-25");
    const o = obligation(e.vault, "Water plants", "weekly", "2026-06-20");
    const expected = [`pledge:${p}`, `obligation:${o}@2026-06-20`];
    expect(identities(localBoard(e.vault))).toEqual(expected.toSorted());
    expect(identities(localBoard(e.vault, { kind: "no-project" }))).toEqual(expected.toSorted());
    expect(identities(localBoard(e.vault, { kind: "project", key: "app" }))).toEqual([]);
    for (const item of localBoard(e.vault).items) expect(item.project).toBeNull();
  });
});

describe("the answer", () => {
  test("captureDefaults names the capture project with its via, unchanged, and that cards stay here", () => {
    const e = setup("o2b-projection-capture-defaults-");
    const linked = localBoard(
      e.vault,
      { kind: "common" },
      { captureProject: { key: "app", via: "linked" } },
    );
    const repo = localBoard(
      e.vault,
      { kind: "common" },
      { captureProject: { key: "app", via: "repository" } },
    );
    expect(linked.items).toEqual([]);
    expect(linked.captureDefaults.project).toEqual({ key: "app", via: "linked" });
    expect(repo.captureDefaults.project).toEqual({ key: "app", via: "repository" });
    expect(linked.captureDefaults.line).not.toBe(repo.captureDefaults.line);
    expect(linked.captureDefaults.line).toContain("kept private on this machine");
    const fromServer = localBoard(
      e.vault,
      { kind: "common" },
      {
        project: { key: "server-dir", via: "repository", fromServerStart: true },
        captureProject: null,
      },
    );
    expect(fromServer.captureDefaults.project).toBeNull();
    expect(fromServer.captureDefaults.line).not.toContain("server-dir");
  });

  test("buildBoard makes one store read per call", () => {
    const e = setup("o2b-projection-one-read-");
    card(e.vault, "Fix the login");
    const spy = spyOn(boardRead, "readBoardRecords");
    try {
      localBoard(e.vault);
      expect(spy).toHaveBeenCalledTimes(1);
      localBoard(e.vault, { kind: "no-project" });
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "an unreadable shard of this device's board stream gives partial, naming it (POSIX only)",
    () => {
      const e = setup("o2b-projection-partial-board-");
      card(e.vault, "Fix the login");
      const dir = join(e.storeRoot, "private", "board", "dev-a");
      const shard = join(dir, readdirSync(dir)[0]!);
      chmodSync(shard, 0o000);
      try {
        expect(localBoard(e.vault).partial).toEqual({ sources: ["board"] });
      } finally {
        chmodSync(shard, 0o600);
      }
    },
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a pledge folder that cannot be listed gives partial, naming it (POSIX only)",
    () => {
      const e = setup("o2b-projection-partial-pledges-");
      pledge(e.vault, "Send the draft", "2026-06-25");
      const dir = join(e.vault, "Brain", "pledges");
      chmodSync(dir, 0o000);
      try {
        expect(localBoard(e.vault).partial).toEqual({ sources: ["pledges"] });
      } finally {
        chmodSync(dir, 0o755);
      }
    },
  );

  test("a whole read is not partial", () => {
    const e = setup("o2b-projection-whole-");
    card(e.vault, "Fix the login");
    expect(localBoard(e.vault).partial).toBeNull();
  });
});

describe("vault notes never make an item", () => {
  test("open tasks and an @o2b line in a note yield no item and nothing is written", () => {
    const e = setup("o2b-projection-notes-");
    const lines = Array.from({ length: 50 }, (_, i) => `- [ ] task ${i}`);
    writeFileSync(
      join(e.vault, "notes", "todo.md"),
      [...lines, "@o2b task Buy milk", ""].join("\n"),
    );
    const before = treeState(e.storeRoot);
    const answer = localBoard(e.vault);
    expect(answer.items).toEqual([]);
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("no module of src/core/board imports the inline or open-loop scanners", () => {
    const dir = join(REPO, "src", "core", "board");
    const scanners = ["inline.ts", "inline-scan.ts", "inline-rewrite.ts", "open-loops.ts"];
    const offenders: string[] = [];
    for (const name of readdirSync(dir).filter((n) => n.endsWith(".ts"))) {
      const source = readFileSync(join(dir, name), "utf8");
      for (const match of source.matchAll(/\bfrom\s+"([^"]+)"/g)) {
        const spec = match[1]!;
        if (scanners.some((s) => spec.endsWith(`/brain/${s}`))) offenders.push(`${name}: ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
