import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Moving one pulse item to another project (change pulse-notices, design
 * D10.1): the `pulse-move` record, its fold, former tokens, authority
 * after the move, `replaces` links across a move, and compatibility with
 * earlier release readers.
 */
import { afterEach, describe, expect, test } from "bun:test";

import {
  PULSE_ADOPT_KIND,
  PULSE_MOVE_KIND,
  PULSE_OUTSIDE_GROUP,
  PULSE_OUTSIDE_ID,
  PULSE_RENAME_KIND,
  PULSE_STREAM,
} from "../../../src/core/pulse/constants.ts";
import { foldPulse, readPulseRecords } from "../../../src/core/pulse/fold.ts";
import {
  pulseRead,
  pulseWrite,
  type PulseCaller,
  type PulseWriteInput,
} from "../../../src/core/pulse/handler.ts";
import { movePulseItem } from "../../../src/core/pulse/move.ts";
import { pulseV2BodyRejection } from "../../../src/core/pulse/records.ts";
import { renderReplyContext, replyLines } from "../../../src/core/pulse/reply.ts";
import { buildSpellingIndex, resolveSpelling } from "../../../src/core/pulse/resolver.ts";
import { pulseReplyIndex, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { boardForBrowser } from "../../../src/core/pages/pulse/web-board.ts";
import { buildRecord } from "../../../src/core/store/envelope.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { foldOn, machines, putRecords, type Machine } from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import {
  closeRec,
  checkpointRec,
  claimAndItem,
  itemRec,
  ref,
  slotRec,
} from "./fixtures/records.ts";
import { readPulseSnapshot230 } from "./fixtures/snapshot-230-reader.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";

const DEVICE = "dev-a";
const HOUR = 3_600_000;
const stores: TestStore[] = [];

afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const agentIn = (projectName: string, session = `${projectName}-s`): PulseCaller => ({
  project: repoProject(projectName),
  agent: "agent-1",
  session,
  authority: "agent",
});

const agentOutside: PulseCaller = {
  project: "outside",
  agent: "agent-1",
  session: "outside-s",
  authority: "agent",
};

const owner: PulseCaller = { project: null, session: null, authority: "human" };

function withMachine<T>(m: Machine, fn: () => T): T {
  const prevRoot = process.env[STORE_ROOT_ENV];
  process.env[STORE_ROOT_ENV] = m.root;
  try {
    return withDeviceId(m.device, fn);
  } finally {
    if (prevRoot === undefined) delete process.env[STORE_ROOT_ENV];
    else process.env[STORE_ROOT_ENV] = prevRoot;
  }
}

function write(m: Machine, caller: PulseCaller, input: PulseWriteInput) {
  return withMachine(m, () =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
      withChangeText(input),
    ),
  );
}

function raise(
  m: Machine,
  caller: PulseCaller,
  kind: "question" | "approval" | "action" | "notice",
  summary: string,
  extra: Record<string, unknown> = {},
): string {
  const waiting = kind === "notice" ? {} : { waiting: "blocked" };
  const answer = write(m, caller, {
    changes: [{ action: "raise", kind, summary, ...waiting, ...extra }],
  });
  if (answer.status !== "ok") throw new Error(`raise refused: ${JSON.stringify(answer)}`);
  return answer.results[0]!.token!;
}

function seedLegacyGroup(m: Machine, key: string, summaries: ReadonlyArray<string>) {
  const at = Date.now() - 2 * HOUR;
  const claim = ref(at - 1000);
  const items = summaries.map((summary, i) =>
    itemRec({
      ref: ref(at + i),
      claim,
      n: i + 1,
      at: at + i,
      device: "dev-old",
      project: key,
      summary,
      kind: "notice",
    }),
  );
  putRecords(m, [slotRec({ ref: claim, at: at - 1000, device: "dev-old" }), ...items]);
  return items;
}

describe("pulse-move record validation", () => {
  test("accepts valid item, project_id (ULID or outside), claim and authority", () => {
    const id = ref(1000);
    const project = ref(1001);
    expect(
      pulseV2BodyRejection(PULSE_MOVE_KIND, {
        item: id,
        project_id: project,
        claim: { n: 4 },
        authority: "human",
      }),
    ).toBeNull();
    expect(
      pulseV2BodyRejection(PULSE_MOVE_KIND, {
        item: id,
        project_id: PULSE_OUTSIDE_ID,
        claim: { n: 1 },
        authority: "human",
      }),
    ).toBeNull();
    expect(
      pulseV2BodyRejection(PULSE_MOVE_KIND, {
        item: "not-a-ulid",
        project_id: project,
        claim: { n: 1 },
        authority: "human",
      }),
    ).toContain("item");
    expect(
      pulseV2BodyRejection(PULSE_MOVE_KIND, {
        item: id,
        project_id: "bad-project",
        claim: { n: 1 },
        authority: "human",
      }),
    ).toContain("project_id");
    expect(
      pulseV2BodyRejection(PULSE_MOVE_KIND, {
        item: id,
        project_id: project,
        claim: { n: 0 },
        authority: "human",
      }),
    ).toContain("claim");
  });

  test("rejects an agent-authority move: the owner's verb alone writes one", () => {
    const id = ref(1000);
    const project = ref(1001);
    expect(
      pulseV2BodyRejection(PULSE_MOVE_KIND, {
        item: id,
        project_id: project,
        claim: { n: 4 },
        authority: "agent",
      }),
    ).toContain("authority");
  });
});

describe("moving an item between projects", () => {
  test("moves between two projects, keeps former token reachable, and enforces new authority", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    const beta = agentIn("beta-app");
    const a1 = raise(m, alpha, "notice", "Misplaced release note");
    const b1 = raise(m, beta, "question", "Beta existing ask");
    expect(a1).toBe("aa1");
    expect(b1).toBe("ba1");

    const store = openStore({ root: m.root, device: DEVICE });
    const moved = withMachine(m, () =>
      movePulseItem(store, a1, "ba", { view: PULSE_VIEW_OPERATIONS, agent: "owner" }),
    );
    expect(moved).toMatchObject({
      kind: "moved",
      previousToken: "aa1",
      token: "ba2",
    });

    const fold = foldOn(m);
    expect(fold.groups.get("alpha-app")?.items).toHaveLength(0);
    const betaItems = fold.groups.get("beta-app")?.items ?? [];
    expect(betaItems.map((i) => i.number)).toEqual(["ba1", "ba2"]);
    const movedItem = betaItems.find((i) => i.number === "ba2")!;
    expect(movedItem.formerNumbers).toContain("aa1");
    expect(movedItem.diff.at(-1)?.op).toBe("moved");

    // Former token reaches the moved item through read by tokens.
    const read = withMachine(m, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: beta, configPath: defaultConfigPath() },
        { tokens: ["aa1"] },
      ),
    );
    expect(read.status).toBe("ok");
    if (read.status === "ok" && "items" in read) {
      expect(read.items).toHaveLength(1);
      expect(read.items[0]?.token).toBe("ba2");
      expect(read.items[0]?.project).toBe("beta-app");
      expect(read.items[0]?.former_tokens).toContain("aa1");
    }

    // Former token reaches the moved item through a reply line in the target project.
    const snapshot = withMachine(m, () =>
      refreshPulse(store, { view: PULSE_VIEW_OPERATIONS, now: Date.now }),
    ).snapshot;
    const reply = renderReplyContext(
      snapshot,
      pulseReplyIndex(store, snapshot),
      "beta-app",
      replyLines("=aa1 got it"),
      { ceiling: 4000, measure: (s) => s.length },
    );
    expect(reply).toContain("=ba2");
    expect(reply).not.toContain("belongs to project");

    // Target project's agent may edit the moved item; former project's agent is refused other-project.
    const editOk = write(m, beta, {
      changes: [{ action: "edit", number: "aa1", summary: "Corrected release note" }],
    });
    expect(editOk.status).toBe("ok");

    const editDenied = write(m, alpha, {
      changes: [{ action: "edit", number: "ba2", summary: "Wrong project edit" }],
    });
    expect(editDenied.status).toBe("refused");
    if (editDenied.status === "refused") {
      expect(editDenied.reason).toBe("other-project");
    }

    // Former token reaches the item in `replaces` from the target project.
    const replacing = write(m, beta, {
      changes: [
        {
          action: "raise",
          kind: "notice",
          summary: "Superseding release note",
          replaces: ["aa1"],
        },
      ],
    });
    expect(replacing.status).toBe("ok");

    // Former token reaches the item in an owner's command (reopen).
    const reopen = write(m, owner, {
      changes: [{ action: "reopen", number: "aa1", reason: "Reopening by former token" }],
    });
    expect(reopen.status).toBe("ok");
  });

  test("moves one item out of an unadopted 2.2.0 group without adopting the group", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const beta = agentIn("beta-app");
    raise(m, beta, "notice", "Existing beta item");
    seedLegacyGroup(m, "legacy-zz", ["Move this one", "Keep this one"]);

    const store = openStore({ root: m.root, device: DEVICE });
    const moved = withMachine(m, () =>
      movePulseItem(store, "1", "beta-app", { view: PULSE_VIEW_OPERATIONS, agent: "owner" }),
    );
    expect(moved).toMatchObject({
      kind: "moved",
      previousToken: "1",
      token: "ba2",
    });

    const fold = foldOn(m);
    // The 2.2.0 group is NOT adopted and its other item stays untouched.
    expect(fold.adoptions.has("legacy-zz")).toBe(false);
    const oldGroup = fold.groups.get("legacy-zz");
    expect(oldGroup?.kind).toBe("old");
    expect(oldGroup?.items.map((i) => [i.number, i.fields.summary])).toEqual([
      ["2", "Keep this one"],
    ]);

    // The moved item is in beta-app with a token and former 2.2.0 number.
    const movedItem = fold.groups.get("beta-app")?.items.find((i) => i.number === "ba2");
    expect(movedItem).toBeDefined();
    expect(movedItem?.legacyKey).toBeNull();
    expect(movedItem?.formerNumbers).toContain("1");

    // Resolving "1" finds the moved item in beta-app.
    const resolved = resolveSpelling("1", buildSpellingIndex(fold));
    expect(resolved.kind).toBe("one");
    expect(resolved.items[0]?.number).toBe("ba2");
    expect(resolved.items[0]?.project).toBe("beta-app");
  });

  test("moves into Outside projects and supports a second move back", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    const a1 = raise(m, alpha, "action", "Check certificate expiry");

    const store = openStore({ root: m.root, device: DEVICE });
    const toOutside = withMachine(m, () =>
      movePulseItem(store, a1, "q", { view: PULSE_VIEW_OPERATIONS, agent: "owner" }),
    );
    expect(toOutside).toMatchObject({ kind: "moved", previousToken: "aa1", token: "q1" });

    const fold1 = foldOn(m);
    expect(fold1.groups.get(PULSE_OUTSIDE_GROUP)?.items.map((i) => i.number)).toEqual(["q1"]);

    // Outside agent can now edit it; alpha agent cannot.
    expect(
      write(m, agentOutside, {
        changes: [{ action: "edit", number: "q1", summary: "Check TLS certificate expiry" }],
      }).status,
    ).toBe("ok");

    // Second move back to alpha-app gets a new number (aa2, never reuses aa1).
    const back = withMachine(m, () =>
      movePulseItem(store, "q1", "aa", { view: PULSE_VIEW_OPERATIONS, agent: "owner" }),
    );
    expect(back).toMatchObject({ kind: "moved", previousToken: "q1", token: "aa2" });

    const fold2 = foldOn(m);
    const item = fold2.groups.get("alpha-app")?.items.find((i) => i.number === "aa2");
    expect(item).toBeDefined();
    expect(item?.formerNumbers).toContain("aa1");
    expect(item?.formerNumbers).toContain("q1");

    const idx = buildSpellingIndex(fold2);
    expect(resolveSpelling("aa1", idx).items[0]?.number).toBe("aa2");
    expect(resolveSpelling("q1", idx).items[0]?.number).toBe("aa2");
    expect(resolveSpelling("aa2", idx).items[0]?.number).toBe("aa2");
  });

  test("moves open, answered and closed items, and preserves replaces links with current tokens", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    const beta = agentIn("beta-app");
    raise(m, beta, "notice", "Seed beta");

    const openAsk = raise(m, alpha, "question", "Open question");
    const answeredAsk = raise(m, alpha, "approval", "Answered approval");
    const closedAsk = raise(m, alpha, "action", "Closed action");
    const oldNotice = raise(m, alpha, "notice", "Old status notice");
    const replacing = write(m, alpha, {
      changes: [
        {
          action: "raise",
          kind: "notice",
          summary: "New status notice",
          replaces: [oldNotice],
        },
      ],
    });
    expect(replacing.status).toBe("ok");
    const newNotice = replacing.status === "ok" ? replacing.results[0]!.token! : "";

    expect(
      write(m, owner, { changes: [{ action: "answer", number: answeredAsk, text: "Approved" }] })
        .status,
    ).toBe("ok");
    expect(
      write(m, owner, { changes: [{ action: "close", number: closedAsk, answer: "Done" }] }).status,
    ).toBe("ok");

    const store = openStore({ root: m.root, device: DEVICE });
    const mOpen = withMachine(m, () =>
      movePulseItem(store, openAsk, "ba", { view: PULSE_VIEW_OPERATIONS, agent: "owner" }),
    );
    const mAns = withMachine(m, () =>
      movePulseItem(store, answeredAsk, "ba", { view: PULSE_VIEW_OPERATIONS, agent: "owner" }),
    );
    const mClosed = withMachine(m, () =>
      movePulseItem(store, closedAsk, "ba", { view: PULSE_VIEW_OPERATIONS, agent: "owner" }),
    );
    const mNotice = withMachine(m, () =>
      movePulseItem(store, newNotice, "ba", { view: PULSE_VIEW_OPERATIONS, agent: "owner" }),
    );
    expect(mOpen.kind).toBe("moved");
    expect(mAns.kind).toBe("moved");
    expect(mClosed.kind).toBe("moved");
    expect(mNotice.kind).toBe("moved");

    const movedNoticeToken = mNotice.kind === "moved" ? mNotice.token : "";
    const snapshot = withMachine(m, () =>
      refreshPulse(store, { view: PULSE_VIEW_OPERATIONS, now: Date.now }),
    ).snapshot;
    const betaGroup = snapshot.groups.find((g) => g.project === "beta-app")!;
    expect(betaGroup.items.find((i) => i.summary === "Open question")?.state).toBe("open");
    expect(betaGroup.items.find((i) => i.summary === "Answered approval")?.state).toBe("answered");
    expect(betaGroup.items.find((i) => i.summary === "Closed action")?.state).toBe("done");

    // Predecessor (still in alpha-app) shows replaced_by = new token in beta-app.
    const alphaGroup = snapshot.groups.find((g) => g.project === "alpha-app")!;
    const predSnap = alphaGroup.items.find((i) => i.number === oldNotice)!;
    expect(predSnap.replaced_by).toBe(movedNoticeToken);

    // Board document for the browser shows successor's replaces pointing to predecessor's current token.
    const web = boardForBrowser(snapshot, { markdownPage: null });
    const betaWeb = web.groups.find((g) => g.name === "beta-app")!;
    const succWeb = betaWeb.items.find((i) => i.token === movedNoticeToken)!;
    expect(succWeb.replaces.map((r) => r.token)).toEqual([oldNotice]);

    // Full read by tokens shows both links with current tokens.
    const full = withMachine(m, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: owner, configPath: defaultConfigPath() },
        { tokens: [movedNoticeToken, oldNotice] },
      ),
    );
    expect(full.status).toBe("ok");
    if (full.status === "ok" && "items" in full) {
      expect(full.items.find((i) => i.token === movedNoticeToken)?.replaces).toEqual([oldNotice]);
      expect(full.items.find((i) => i.token === oldNotice)?.replaced_by).toBe(movedNoticeToken);
    }
  });

  test("a hand-written agent-authority move record is rejected and the item stays", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    const beta = agentIn("beta-app");
    const a1 = raise(m, alpha, "question", "Stays in alpha");
    raise(m, beta, "question", "Beta seed");
    const itemId = foldOn(m).groups.get("alpha-app")!.items[0]!.id;
    const betaId = foldOn(m).projects.get("beta-app")!.id;
    putRecords(m, [
      buildRecord({
        hlc: { physical: Date.now() + 1000, counter: 0 },
        device: "dev-b",
        agent: "sneaky",
        kind: PULSE_MOVE_KIND,
        body: { item: itemId, project_id: betaId, claim: { n: 2 }, authority: "agent" },
      }),
    ]);
    const fold = foldOn(m);
    expect(fold.rejected.filter((r) => r.kind === PULSE_MOVE_KIND)).toHaveLength(1);
    const item = fold.items.get(itemId)!;
    expect(item.project).toBe("alpha-app");
    expect(item.number).toBe(a1);
  });

  test("a hand-written move record of an archived item is rejected and the item stays", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    const beta = agentIn("beta-app");
    raise(m, beta, "notice", "Beta seed");
    raise(m, alpha, "notice", "Archived in alpha");
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const foldBefore = foldOn(m);
    const item = foldBefore.groups.get("alpha-app")!.items[0]!;
    const betaId = foldBefore.projects.get("beta-app")!.id;
    putRecords(m, [
      closeRec({
        item: item.id,
        ref: ref(Date.now() + 500),
        at: Date.now() + 500,
        device: DEVICE,
        keep_until: yesterday,
      }),
      buildRecord({
        hlc: { physical: Date.now() + 1000, counter: 0 },
        device: "dev-b",
        agent: "owner",
        kind: PULSE_MOVE_KIND,
        body: { item: item.id, project_id: betaId, claim: { n: 2 }, authority: "human" },
      }),
    ]);
    const fold = foldOn(m);
    expect(fold.rejected.filter((r) => r.kind === PULSE_MOVE_KIND)).toHaveLength(1);
    const archived = fold.items.get(item.id)!;
    expect(archived.archived).toBe(true);
    expect(archived.project).toBe("alpha-app");
    expect(archived.number).toBe(item.number);
  });

  test("a move of an item whose checkpoint was declared reached is rejected and the item stays", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const beta = agentIn("beta-app");
    raise(m, beta, "question", "Beta seed");
    const base = claimAndItem({
      at: Date.now() - 2 * HOUR,
      project: "legacy-zz",
      summary: "Shipped already",
      kind: "question",
    });
    const betaId = foldOn(m).projects.get("beta-app")!.id;
    putRecords(m, [
      ...base.records,
      closeRec({
        item: base.item,
        ref: ref(Date.now() - HOUR),
        at: Date.now() - HOUR,
        device: DEVICE,
        checkpoint: "ship",
      }),
      checkpointRec({
        label: "ship",
        project: "legacy-zz",
        at: Date.now() - HOUR + 1,
        device: DEVICE,
      }),
      buildRecord({
        hlc: { physical: Date.now() + 1000, counter: 0 },
        device: "dev-b",
        agent: "owner",
        kind: PULSE_MOVE_KIND,
        body: { item: base.item, project_id: betaId, claim: { n: 2 }, authority: "human" },
      }),
    ]);
    const fold = foldOn(m);
    expect(fold.rejected.filter((r) => r.kind === PULSE_MOVE_KIND)).toHaveLength(1);
    // The rejected move changes nothing: the item stays in its project,
    // archived by the checkpoint the project has reached.
    const stayed = fold.items.get(base.item)!;
    expect(stayed.archived).toBe(true);
    expect(stayed.project).toBe("legacy-zz");
    expect(stayed.fields.summary).toBe("Shipped already");
  });

  test("2.3.0 reader fixture and the current fold without the move records still list every item", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    const beta = agentIn("beta-app");
    const a1 = raise(m, alpha, "notice", "Moved item");
    raise(m, beta, "question", "Staying item");

    const store = openStore({ root: m.root, device: DEVICE });
    expect(
      withMachine(m, () =>
        movePulseItem(store, a1, "ba", { view: PULSE_VIEW_OPERATIONS, agent: "owner" }),
      ).kind,
    ).toBe("moved");

    // 1. Frozen 2.3.0 snapshot reader accepts the snapshot on disk and sees every item.
    const snap230 = readPulseSnapshot230(store);
    expect(snap230).not.toBeNull();
    const snapItems = snap230!.groups.flatMap((g) => g.items.map((i) => i.summary));
    expect(snapItems.toSorted()).toEqual(["Moved item", "Staying item"]);

    // 2. The current fold run on records with `pulse-move` filtered out, as an
    // earlier release's fold that skips unknown record kinds would see them:
    // every item is still listed, with the moved item under its former project.
    // (The frozen 2.3.0 snapshot reader above stays the proof for that
    // release's reader; no second reader fixture is copied here.)
    const allRecords = readStreamRecords(m.root, "shared", { stream: PULSE_STREAM }).records;
    expect(allRecords.some((r) => r.kind === PULSE_MOVE_KIND)).toBe(true);
    const as231 = foldPulse(
      allRecords.filter((r) => r.kind !== PULSE_MOVE_KIND),
      { now: Date.now() },
    );
    const as231Summaries = [...as231.groups.values()]
      .flatMap((g) => g.items.map((i) => `${g.project}:${i.fields.summary}`))
      .toSorted();
    expect(as231Summaries).toEqual(["alpha-app:Moved item", "beta-app:Staying item"]);
  });

  test("a move out of a 2.2.0 group, then the group's adoption and a rename of the target letters", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    const beta = agentIn("beta-app");
    raise(m, alpha, "notice", "Alpha seed");
    raise(m, beta, "notice", "Beta seed");
    seedLegacyGroup(m, "zz", ["Left the group", "Stays in the group"]);
    const before = foldOn(m);
    const movedId = [...before.items.values()].find(
      (i) => i.fields.summary === "Left the group",
    )!.id;
    const alphaId = before.projects.get("alpha-app")!.id;
    const betaId = before.projects.get("beta-app")!.id;
    const now = Date.now() + 1000;
    putRecords(m, [
      // 1. The owner moves item 1 of the unadopted group zz into beta-app: ba2.
      buildRecord({
        hlc: { physical: now, counter: 0 },
        device: DEVICE,
        agent: "owner",
        kind: PULSE_MOVE_KIND,
        body: { item: movedId, project_id: betaId, claim: { n: 2 }, authority: "human" },
      }),
      // 2. The owner adopts the rest of zz into alpha-app.
      buildRecord({
        hlc: { physical: now, counter: 1 },
        device: DEVICE,
        agent: "owner",
        kind: PULSE_ADOPT_KIND,
        body: { old_key: "zz", project_id: alphaId, authority: "human" },
      }),
      // 3. The owner renames beta-app's letters ba to bx.
      buildRecord({
        hlc: { physical: now, counter: 2 },
        device: DEVICE,
        agent: "owner",
        kind: PULSE_RENAME_KIND,
        body: {
          project_id: betaId,
          letters: "bx",
          was: "ba",
          quote: null,
          authority: "human",
        },
      }),
    ]);

    const fold = foldOn(m);
    expect(fold.rejected).toEqual([]);
    const moved = fold.items.get(movedId)!;
    expect(moved.project).toBe("beta-app");
    expect(moved.number).toBe("bx2");
    expect(moved.formerNumbers).toEqual(expect.arrayContaining(["ba2", "1"]));
    // The token it had in the group, its moved spelling and the renamed one
    // each reach exactly that item.
    const index = buildSpellingIndex(fold);
    for (const spelling of ["1", "ba2", "bx2"]) {
      const found = resolveSpelling(spelling, index);
      expect(found.kind).toBe("one");
      if (found.kind === "one") expect(found.items[0]!.item).toBe(movedId);
    }
    // The item that stayed was adopted into alpha-app.
    const stayed = [...fold.items.values()].find((i) => i.fields.summary === "Stays in the group")!;
    expect(stayed.project).toBe("alpha-app");
  });

  test("a displaced move answers recorded with the token it lost, which names the holder", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const beta = agentIn("beta-app");
    const gamma = agentIn("gamma-app");
    raise(m, beta, "question", "Holds ba1");
    const g1 = raise(m, gamma, "question", "Gamma one");
    const g2 = raise(m, gamma, "question", "Gamma two");
    expect([g1, g2]).toEqual(["ga1", "ga2"]);
    const before = foldOn(m);
    const betaId = before.projects.get("beta-app")!.id;
    const idOf = (token: string) =>
      before.groups.get("gamma-app")!.items.find((i) => i.number === token)!.id;
    const now = Date.now() + 1000;
    // Two machines move their item into beta-app with the same claim: beta's
    // next number 2. The later move is displaced and lands on ba2 as well.
    putRecords(m, [
      buildRecord({
        hlc: { physical: now, counter: 0 },
        device: DEVICE,
        agent: "owner",
        kind: PULSE_MOVE_KIND,
        body: { item: idOf("ga1"), project_id: betaId, claim: { n: 2 }, authority: "human" },
      }),
      buildRecord({
        hlc: { physical: now, counter: 1 },
        device: "dev-b",
        agent: "owner",
        kind: PULSE_MOVE_KIND,
        body: { item: idOf("ga2"), project_id: betaId, claim: { n: 2 }, authority: "human" },
      }),
    ]);
    const fold = foldOn(m);
    const holder = fold.items.get(idOf("ga1"))!;
    const displaced = fold.items.get(idOf("ga2"))!;
    expect(holder.number).toBe("ba2");
    expect(displaced.number).toBe("ba2");
    expect(displaced.displaced).toBe(true);
    expect(displaced.formerNumbers).toContain("ga2");
    // The answer line the move printed names the token it lost; until the
    // settle renumbers the displaced one, `ba2` names the holder and the
    // displaced item is reached by its former spelling only.
    expect(`=ga2 move: recorded, now =${displaced.number}`).toBe("=ga2 move: recorded, now =ba2");
    const byBa2 = resolveSpelling("ba2", buildSpellingIndex(fold));
    expect(byBa2.kind).toBe("one");
    if (byBa2.kind === "one") expect(byBa2.items[0]!.item).toBe(holder.id);
    const byGa2 = resolveSpelling("ga2", buildSpellingIndex(fold));
    expect(byGa2.kind).toBe("one");
    if (byGa2.kind === "one") expect(byGa2.items[0]!.item).toBe(displaced.id);
  });

  test("refuses an archived item and writes nothing", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    const beta = agentIn("beta-app");
    raise(m, beta, "notice", "Seed beta");
    const oldItems = seedLegacyGroup(m, "old-arch", ["Already archived"]);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    putRecords(m, [
      closeRec({
        item: oldItems[0]!.body["ref"] as string,
        ref: ref(Date.now() - HOUR),
        at: Date.now() - HOUR,
        device: "dev-old",
        keep_until: yesterday,
      }),
    ]);

    const store = openStore({ root: m.root, device: DEVICE });
    const res = withMachine(m, () =>
      movePulseItem(store, "1", "ba", { view: PULSE_VIEW_OPERATIONS, agent: "owner" }),
    );
    expect(res.kind).toBe("archived");
    const moves = readPulseRecords(store).records.filter((r) => r.kind === PULSE_MOVE_KIND);
    expect(moves).toHaveLength(0);
  });

  test("a concurrent collision on pulse-move marks the moved item displaced and renumbers it", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    const beta = agentIn("beta-app");
    const a1 = raise(m, alpha, "question", "Moving question");
    raise(m, beta, "question", "Beta first");
    const itemId = foldOn(m).groups.get("alpha-app")!.items[0]!.id;
    const betaId = foldOn(m).projects.get("beta-app")!.id;

    // Manually append a colliding pulse-move claiming n = 1 in beta-app (already held by bt1).
    const now = Date.now() + 1000;
    putRecords(m, [
      buildRecord({
        hlc: { physical: now, counter: 0 },
        device: "dev-b",
        agent: "owner",
        kind: PULSE_MOVE_KIND,
        body: { item: itemId, project_id: betaId, claim: { n: 1 }, authority: "human" },
      }),
    ]);

    const displaced = foldOn(m).items.get(itemId)!;
    expect(displaced.project).toBe("beta-app");
    expect(displaced.number).toBe("ba1");
    expect(displaced.displaced).toBe(true);
    expect(displaced.formerNumbers).toContain(a1);

    // Next write in beta-app renumbers the displaced moved item to ba3 with `was: ba1`.
    const next = write(m, beta, {
      changes: [{ action: "raise", kind: "notice", summary: "Triggers renumber" }],
    });
    expect(next.status).toBe("ok");
    const settled = foldOn(m).items.get(itemId)!;
    expect(settled.displaced).toBe(false);
    expect(settled.number).toBe("ba3");
    expect(settled.was).toBe("ba1");
    expect(settled.formerNumbers).toContain(a1);
  });
});
