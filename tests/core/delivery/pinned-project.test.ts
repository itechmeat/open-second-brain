/**
 * The pinned note of a project (change lighter-faster-context, design D14):
 * what a session may write and read of it. The project is the one of the
 * caller's folder, a note ends by itself, and a write without a certain
 * project or off the store is refused with its reason and writes nothing.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  MAX_PINNED_CONTEXT_LEN,
  PinnedBatchError,
  type PinnedCaller,
  appendPinnedContext,
  applyPinnedOperations,
  clearPinnedContext,
  extendPinnedContext,
  readPinnedContext,
  writePinnedContext,
} from "../../../src/core/delivery/pinned-project.ts";
import { brainPinnedPath } from "../../../src/core/brain/paths.ts";
import { acquireLockSync, LOCK_WAIT_BUDGET_MS } from "../../../src/core/brain/sync-lockfile.ts";
import {
  assertVaultIdentityForWrite,
  resetVaultIdentityPins,
  VaultIdentityMismatchError,
  vaultIdentityPath,
  writeVaultIdentity,
} from "../../../src/core/brain/vault-identity.ts";
import { frozenMarkerPath } from "../../../src/core/brain/freeze-marker.ts";
import { PrivatePartsHeldError } from "../../../src/core/paths/index.ts";
import { PRIVATE_REGION_PLACEHOLDER } from "../../../src/core/redactor.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { resetFreezeMarkerCache, VaultFrozenError } from "../../../src/core/store/freeze-gate.ts";
import { writeLanePage } from "../../../src/core/store/lane-pages.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import * as storeEntities from "../../../src/core/store/read/store-entities.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { blobPath, storesStateDir } from "../../../src/core/store/store-paths.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { linkProject } from "../../helpers/link-project.ts";
import {
  asOwner,
  recordsOfKind,
  repository,
  worktreeOf,
  writeSharedNote,
} from "../../helpers/pinned-note.ts";
import { makeLaneEnv, type LaneEnv } from "../lanes/fixtures/lane-env.ts";

const DAY = 24 * 60 * 60 * 1000;
const SET = "pinned-project-set";
const CLEAR = "pinned-project-clear";
const WITHHELD = "this entry cannot be written at this reach";

let lane: LaneEnv;
const realNow = Date.now;
beforeEach(() => {
  lane = makeLaneEnv("store", "o2b-note-");
});
afterEach(() => {
  Date.now = realNow;
  lane.cleanup();
});

const folder = (name: string, url?: string): string =>
  repository(join(lane.env.parent, "work", name), url);
const at = (workspaceDir: string | null): PinnedCaller => ({ vault: lane.vault, workspaceDir });

const records = (partition: "shared" | "private") =>
  recordsOfKind(lane.env.storeRoot, partition, SET, CLEAR);
const written = () => [...records("shared"), ...records("private")];
const oldKinds = () =>
  (["shared", "private"] as const).flatMap((partition) =>
    recordsOfKind(lane.env.storeRoot, partition, "pinned-set", "pinned-clear"),
  );

/** What `call` was refused with; fails when it was not. */
function refusal(call: () => unknown): PinnedBatchError {
  try {
    call();
  } catch (err) {
    expect(err).toBeInstanceOf(PinnedBatchError);
    return err as PinnedBatchError;
  }
  throw new Error("the call was not refused");
}

describe("the note of a project", () => {
  test("a note is read in its project alone, in every worktree of it", () => {
    const alpha = folder("alpha", "git@git.example:org/alpha.git");
    const beta = folder("beta", "git@git.example:org/beta.git");
    const note = writePinnedContext(at(alpha), "the port is 1");
    expect(note).toMatchObject({ present: true, content: "the port is 1", project: "alpha" });
    expect(readPinnedContext(at(alpha)).content).toBe("the port is 1");
    const tree = worktreeOf(alpha, join(lane.env.parent, "trees", "alpha-two"), "two");
    expect(readPinnedContext(at(tree)).content).toBe("the port is 1");
    expect(readPinnedContext(at(beta))).toMatchObject({ present: false, content: "" });
    expect(readPinnedContext(at(null))).toMatchObject({ present: false, content: "" });
    // The text lies in `content`: an older version makes its title of the kind.
    expect(Object.keys(written()[0]!.body).toSorted()).toEqual(
      ["authority", "content", "expires_at", "origin", "project", "vault_id"].filter(
        (field) => field !== "vault_id" || "vault_id" in written()[0]!.body,
      ),
    );
    expect(JSON.stringify(written())).not.toContain("git.example");
    expect(oldKinds()).toEqual([]);
  });

  test("two repositories of one name have a note each, and a link has one of its own", () => {
    const one = folder("one/api", "https://git.example/one/api.git");
    const two = folder("two/api", "https://git.example/two/api.git");
    writePinnedContext(at(one), "of one");
    expect(readPinnedContext(at(two)).present).toBe(false);
    writePinnedContext(at(two), "of two");
    expect(readPinnedContext(at(one)).content).toBe("of one");
    const linked = join(lane.env.parent, "work", "linked", "api");
    mkdirSync(linked, { recursive: true });
    linkProject(linked, lane.vault);
    expect(readPinnedContext(at(linked)).present).toBe(false);
    writePinnedContext(at(linked), "of the link");
    expect(readPinnedContext(at(one)).content).toBe("of one");
  });

  test("a clear empties the note of its project and no other", () => {
    const [alpha, beta] = [folder("alpha"), folder("beta")];
    writePinnedContext(at(alpha), "of alpha");
    writePinnedContext(at(beta), "of beta");
    expect(clearPinnedContext(at(alpha))).toMatchObject({ content: "" });
    expect(readPinnedContext(at(alpha))).toMatchObject({ present: false, content: "" });
    expect(readPinnedContext(at(beta)).content).toBe("of beta");
  });

  test("the shared note of an earlier version is neither read nor written over", () => {
    writeSharedNote(lane.env.storeRoot, "from an earlier version", { partition: "private" });
    writeSharedNote(lane.env.storeRoot, "from an earlier version");
    const alpha = folder("alpha");
    expect(readPinnedContext(at(alpha))).toMatchObject({ present: false, content: "" });
    expect(readPinnedContext(at(null))).toMatchObject({ present: false, content: "" });
    writePinnedContext(at(alpha), "of alpha");
    appendPinnedContext(at(alpha), "more");
    clearPinnedContext(at(alpha));
    expect(oldKinds()).toHaveLength(2);
  });
});

describe("the end of a note", () => {
  const NOW = Date.UTC(2026, 10, 6, 12, 0, 0);
  const ends = (days: number, from = NOW): string => new Date(from + days * DAY).toISOString();
  beforeEach(() => {
    Date.now = () => NOW;
  });

  test("it ends after 14 days, or after the days the caller gives, from 1 to 90", () => {
    const alpha = folder("alpha");
    expect(writePinnedContext(at(alpha), "x").expiresAt).toBe(ends(14));
    for (const days of [1, 90]) {
      expect(writePinnedContext(at(alpha), "x", { expiresInDays: days }).expiresAt).toBe(
        ends(days),
      );
    }
    const before = written().length;
    for (const days of [0, 91, -1, 1.5, Number.NaN, "7"]) {
      for (const call of [
        () => writePinnedContext(at(alpha), "y", { expiresInDays: days }),
        () => appendPinnedContext(at(alpha), "y", { expiresInDays: days }),
        () => applyPinnedOperations(at(alpha), [{ op: "clear" }], { expiresInDays: days }),
      ]) {
        const refused = refusal(call);
        expect(refused.code).toBe("expiry_out_of_range");
        expect(refused.message).toContain("1 to 90");
      }
    }
    expect(written()).toHaveLength(before);
  });

  test("an append and a batch set the date anew", () => {
    const alpha = folder("alpha");
    writePinnedContext(at(alpha), "first", { expiresInDays: 3 });
    Date.now = () => NOW + 2 * DAY;
    expect(appendPinnedContext(at(alpha), "second")).toMatchObject({
      content: "first\n\nsecond",
      expiresAt: ends(14, NOW + 2 * DAY),
    });
    const batch = applyPinnedOperations(at(alpha), [{ op: "append", content: "third" }], {
      expiresInDays: 5,
    });
    expect(batch.expiresAt).toBe(ends(5, NOW + 2 * DAY));
  });

  test("a change that builds on the text takes nothing of an ended note along", () => {
    const alpha = folder("alpha");
    for (const [append, text] of [
      [() => appendPinnedContext(at(alpha), "new"), "new"],
      [() => applyPinnedOperations(at(alpha), [{ op: "append", content: "new" }]), "new"],
    ] as const) {
      Date.now = () => NOW;
      writePinnedContext(at(alpha), "the freeze holds", { expiresInDays: 1 });
      Date.now = () => NOW + 2 * DAY;
      const answer = append();
      expect(answer).toMatchObject({ content: text, leftOutEnded: ends(1) });
      expect(readPinnedContext(at(alpha))).toMatchObject({ content: text, ended: false });
      expect(appendPinnedContext(at(alpha), "more").leftOutEnded).toBeUndefined();
      Date.now = () => NOW + 20 * DAY;
      const replace = () =>
        applyPinnedOperations(at(alpha), [{ op: "replace", find: "new", replace: "x" }]);
      expect(refusal(replace).code).toBe("replace_target_missing");
      expect(writePinnedContext(at(alpha), "whole").leftOutEnded).toBeUndefined();
      clearPinnedContext(at(alpha));
    }
  });

  test("an ended note is still read, and says that it ended and when", () => {
    const alpha = folder("alpha");
    writePinnedContext(at(alpha), "x", { expiresInDays: 1 });
    expect(readPinnedContext(at(alpha))).toMatchObject({ ended: false });
    const records = JSON.stringify(written());
    Date.now = () => NOW + DAY;
    expect(readPinnedContext(at(alpha))).toMatchObject({
      present: true,
      content: "x",
      ended: true,
      expiresAt: ends(1),
    });
    expect(JSON.stringify(written())).toBe(records);
  });
});

describe("a note the owner pinned", () => {
  const NOW = Date.UTC(2026, 10, 6, 12, 0, 0);
  const ends = (days: number): string => new Date(NOW + days * DAY).toISOString();
  let alpha: string;
  beforeEach(() => {
    Date.now = () => NOW;
    alpha = folder("alpha");
  });
  const read = () => readPinnedContext(at(alpha));
  /** As a machine that holds no private partition reads and writes. */
  const elsewhere = <T>(run: () => T): T => withPrivateWithheld(true, run);

  test("holds over an agent's until it ends; then the agent's follows, and no older one", () => {
    writePinnedContext(at(alpha), "the older one", { expiresInDays: 90 });
    asOwner(() => writePinnedContext(at(alpha), "the owner's", { expiresInDays: 5 }));
    const later = (): number => (Date.now = () => NOW + 6 * DAY)();
    later();
    expect(read()).toMatchObject({ content: "the owner's", ended: true });
    Date.now = () => NOW + 1;
    const written = writePinnedContext(at(alpha), "the agent's", { expiresInDays: 9 });
    expect(written).toMatchObject({ content: "the agent's", outrankedUntil: ends(5) });
    expect(read()).toMatchObject({ content: "the owner's", ended: false });
    later();
    expect(read()).toMatchObject({ content: "the agent's", ended: false });
    Date.now = () => NOW + 10 * DAY;
    expect(read()).toMatchObject({ content: "the agent's", ended: true });
  });

  test("once it has ended, a write takes effect at once and says nothing of it", () => {
    asOwner(() => writePinnedContext(at(alpha), "the owner's", { expiresInDays: 1 }));
    Date.now = () => NOW + 2 * DAY;
    expect(writePinnedContext(at(alpha), "the agent's").outrankedUntil).toBeUndefined();
    expect(read()).toMatchObject({ content: "the agent's", ended: false });
  });

  test("every form of a write says that it does not take effect yet", () => {
    asOwner(() => writePinnedContext(at(alpha), "the owner's", { expiresInDays: 5 }));
    for (const write of [
      () => writePinnedContext(at(alpha), "x"),
      () => appendPinnedContext(at(alpha), "x"),
      () => clearPinnedContext(at(alpha)),
      () => applyPinnedOperations(at(alpha), [{ op: "write", content: "x" }]),
    ]) {
      expect(write().outrankedUntil).toBe(ends(5));
      expect(read().content).toBe("the owner's");
    }
    // The owner's own write replaces it.
    const again = asOwner(() => writePinnedContext(at(alpha), "anew"));
    expect(again.outrankedUntil).toBeUndefined();
    expect(read().content).toBe("anew");
  });

  test("a change of an agent under it builds on the agent's own that waits or on nothing", () => {
    asOwner(() => writePinnedContext(at(alpha), "the owner's", { expiresInDays: 5 }));
    const replace = () =>
      applyPinnedOperations(at(alpha), [{ op: "replace", find: "owner's", replace: "agent's" }]);
    expect(refusal(replace).code).toBe("replace_target_missing");
    expect(appendPinnedContext(at(alpha), "one").content).toBe("one");
    expect(appendPinnedContext(at(alpha), "two").content).toBe("one\n\ntwo");
    writePinnedContext(at(alpha), "mine");
    applyPinnedOperations(at(alpha), [
      { op: "replace", find: "mine", replace: "still mine" },
      { op: "append", content: "three" },
    ]);
    expect(read().content).toBe("the owner's");
    Date.now = () => NOW + 6 * DAY;
    expect(read()).toMatchObject({ content: "still mine\n\nthree", ended: false });
    // One that was cleared waits as an empty one.
    asOwner(() => writePinnedContext(at(alpha), "the owner's again", { expiresInDays: 5 }));
    clearPinnedContext(at(alpha));
    expect(appendPinnedContext(at(alpha), "anew")).toMatchObject({ content: "anew" });
  });

  test("the agent's own that ended while it waited is left out of an append, which says so", () => {
    asOwner(() => writePinnedContext(at(alpha), "the owner's", { expiresInDays: 5 }));
    writePinnedContext(at(alpha), "short", { expiresInDays: 1 });
    Date.now = () => NOW + 2 * DAY;
    const answer = appendPinnedContext(at(alpha), "next");
    expect(answer).toMatchObject({
      content: "next",
      leftOutEnded: ends(1),
      outrankedUntil: ends(5),
    });
  });

  test.each([
    ["write", () => writePinnedContext(at(alpha), "x"), "x"],
    ["append", () => appendPinnedContext(at(alpha), "x"), "x\n\nx"],
    ["clear", () => clearPinnedContext(at(alpha)), ""],
    ["batch", () => applyPinnedOperations(at(alpha), [{ op: "write", content: "x" }]), "x"],
  ])(
    "standing in shared alone it holds here too: a %s in private waits, and says until when",
    (_n, write, text) => {
      elsewhere(() =>
        asOwner(() => writePinnedContext(at(alpha), "the owner's", { expiresInDays: 5 })),
      );
      for (const _again of [1, 2]) {
        expect(write()).toMatchObject({ outrankedUntil: ends(5) });
        expect(read()).toMatchObject({
          content: "the owner's",
          delivered: "the owner's",
          ended: false,
          path: "store:shared/pinned/alpha",
        });
        // Below local reach the private record refuses the write, and the note is the same.
        expect(elsewhere(read)).toMatchObject({ content: "the owner's", ended: false });
      }
      expect(records("private")).toHaveLength(2);
      Date.now = () => NOW + 6 * DAY;
      expect(read().content).toBe(text);
      expect(asOwner(write).outrankedUntil).toBeUndefined();
    },
  );

  test("a caller below local reach is told of it as well", () => {
    elsewhere(() =>
      asOwner(() => writePinnedContext(at(alpha), "the owner's", { expiresInDays: 5 })),
    );
    const answer = elsewhere(() => writePinnedContext(at(alpha), "x"));
    expect(answer.outrankedUntil).toBe(ends(5));
  });

  test.each([
    ["a clear", () => clearPinnedContext(at(alpha))],
    ["a batch that leaves nothing", () => applyPinnedOperations(at(alpha), [{ op: "clear" }])],
  ])("%s of the owner removes what was there, and a write after it is in force", (_n, empty) => {
    writePinnedContext(at(alpha), "before", { expiresInDays: 90 });
    asOwner(empty);
    expect(read()).toMatchObject({ present: false, content: "", delivered: "" });
    const written = appendPinnedContext(at(alpha), "after");
    expect(written).toMatchObject({ content: "after" });
    expect(written.outrankedUntil).toBeUndefined();
    expect(read()).toMatchObject({ content: "after", delivered: "after", ended: false });
    expect(clearPinnedContext(at(alpha)).outrankedUntil).toBeUndefined();
    expect(read().present).toBe(false);
  });

  test("is not extended by a process that could not replace it, which writes nothing", () => {
    asOwner(() => writePinnedContext(at(alpha), "the owner's"));
    const before = written().length;
    expect(extendPinnedContext(at(alpha), "more", "more")).toBe(false);
    expect(written()).toHaveLength(before);
    expect(asOwner(() => extendPinnedContext(at(alpha), "more", "more"))).toBe(true);
  });

  test("is not made of an agent's by the owner's process that extends it", () => {
    writePinnedContext(at(alpha), "the agent's");
    expect(asOwner(() => extendPinnedContext(at(alpha), "more", "more"))).toBe(true);
    expect(writePinnedContext(at(alpha), "the agent's next").outrankedUntil).toBeUndefined();
    expect(read().content).toBe("the agent's next");
  });
});

describe("a write that is refused", () => {
  const writes: ReadonlyArray<[string, (caller: PinnedCaller) => unknown]> = [
    ["write", (caller) => writePinnedContext(caller, "x")],
    ["append", (caller) => appendPinnedContext(caller, "x")],
    ["clear", (caller) => clearPinnedContext(caller)],
    ["batch", (caller) => applyPinnedOperations(caller, [{ op: "write", content: "x" }])],
  ];

  test.each(writes)("%s outside every project says why and what to do", (_name, write) => {
    const plain = join(lane.env.parent, "plain");
    mkdirSync(plain, { recursive: true });
    for (const dir of [plain, null]) {
      const refused = refusal(() => write(at(dir)));
      expect(refused.code).toBe("no_project");
      expect(refused.message).toContain(
        dir === null ? "does not say in which folder" : "belongs to no project",
      );
      expect(refused.message).toContain(
        dir === null ? "o2b tool-call brain_pinned_context" : "o2b brain project link",
      );
    }
    expect(written()).toEqual([]);
    expect(oldKinds()).toEqual([]);
  });

  test.each(writes)(
    "%s where the remote is no certain address, which reads nothing",
    (_n, write) => {
      // The note of the same name whose address is certain.
      writePinnedContext(
        at(folder("sure/api", "https://git.example/org/api.git")),
        "of the sure one",
      );
      const unsure = folder("unsure/api", "https://git.example:s3cret/org/api.git");
      const before = written().length;
      const refused = refusal(() => write(at(unsure)));
      expect(refused.code).toBe("ambiguous_project");
      expect(refused.message).toContain("remote");
      expect(refused.message).not.toContain("s3cret");
      expect(readPinnedContext(at(unsure))).toMatchObject({ present: false, content: "" });
      expect(written()).toHaveLength(before);
    },
  );

  test.each(writes)(
    "%s on a machine that is not on the store names the command",
    (_name, write) => {
      lane.cleanup();
      lane = makeLaneEnv("legacy", "o2b-note-legacy-");
      const file = brainPinnedPath(lane.vault);
      writeFileSync(file, "of the file\n");
      const before = lane.vaultHash();
      const refused = refusal(() => write(at(folder("alpha"))));
      expect(refused.code).toBe("not_on_store");
      expect(refused.message).toContain("o2b brain migrate-store");
      expect(readFileSync(file, "utf8")).toBe("of the file\n");
      expect(lane.vaultHash()).toBe(before);
      expect([...written(), ...oldKinds()]).toEqual([]);
      expect(readPinnedContext(at(folder("alpha")))).toMatchObject({ present: false, content: "" });
    },
  );
});

describe("a note whose newest record cannot be read", () => {
  /** What another machine wrote into the note `alpha`, and how to lose and get back its bytes. */
  const hiding: ReadonlyArray<[string, (dir: string, hidden: () => void) => void]> = [
    [
      "a file of another machine",
      (dir, hidden) => {
        Date.now = () => realNow() + 1_000;
        const other = newestFrom(dir, "the newest");
        chmodSync(other.path, 0o000);
        try {
          hidden();
        } finally {
          chmodSync(other.path, 0o600);
        }
      },
    ],
    [
      "a text whose bytes have not arrived",
      (dir, hidden) => {
        Date.now = () => realNow() + 1_000;
        const { record } = newestFrom(dir, `the newest ${"x".repeat(200_000)}`);
        const blob = blobPath(join(lane.env.storeRoot, "private"), record.sum);
        const bytes = readFileSync(blob);
        rmSync(blob);
        try {
          hidden();
        } finally {
          writeFileSync(blob, bytes);
        }
      },
    ],
  ];

  function newestFrom(dir: string, content: string) {
    writePinnedContext(at(dir), "the older");
    const { body } = records("private").at(-1)!;
    return appendRecord(openStore({ root: lane.env.storeRoot, device: "dev-other" }), {
      partition: "private",
      stream: "events",
      kind: SET,
      agent: "agent-2",
      body: { ...body, content },
    });
  }

  const building: ReadonlyArray<[string, (caller: PinnedCaller) => unknown]> = [
    ["an append", (caller) => appendPinnedContext(caller, "more")],
    [
      "a replace",
      (caller) => applyPinnedOperations(caller, [{ op: "replace", find: "older", replace: "x" }]),
    ],
    [
      "a batch that appends first",
      (caller) =>
        applyPinnedOperations(caller, [
          { op: "append", content: "more" },
          { op: "append", content: "and more" },
        ]),
    ],
  ];

  describe.skipIf(CHMOD_CANNOT_DENY).each(hiding)("%s", (_where, hide) => {
    test.each(building)("%s is refused and says what to do", (_name, build) => {
      const alpha = folder("alpha");
      hide(alpha, () => {
        const refused = refusal(() => build(at(alpha)));
        expect(refused.code).toBe("incomplete_read");
        expect(refused.message).toContain("nothing was written");
        expect(refused.message).toContain("Wait and try again");
        expect(readPinnedContext(at(alpha)).incomplete).toBe(true);
      });
      expect(written()).toHaveLength(2);
      expect(readPinnedContext(at(alpha)).content).toStartWith("the newest");
      expect(readPinnedContext(at(alpha)).incomplete).toBeUndefined();
    });

    test("a session gets the older text, or none, with a line that a newer one may exist", () => {
      const [alpha, beta] = [folder("alpha"), folder("beta")];
      const line = "(A newer note may exist: a part of the brain store cannot be read now.)";
      hide(alpha, () => {
        expect(readPinnedContext(at(alpha))).toMatchObject({
          content: "the older",
          delivered: `${line}\n\nthe older`,
        });
        expect(readPinnedContext(at(beta))).toMatchObject({ present: false, delivered: line });
        expect(readPinnedContext(at(null)).delivered).toBe("");
      });
      expect(readPinnedContext(at(alpha)).delivered).not.toContain(line);
      expect(readPinnedContext(at(beta)).delivered).toBe("");
    });

    test("the audit after a compaction does not extend it", () => {
      const alpha = folder("alpha");
      hide(alpha, () => {
        expect(refusal(() => extendPinnedContext(at(alpha), "again", "again")).code).toBe(
          "incomplete_read",
        );
      });
      expect(readPinnedContext(at(alpha)).content).toStartWith("the newest");
    });

    test("a write, a batch that starts with one and a clear go through", () => {
      const alpha = folder("alpha");
      hide(alpha, () => {
        expect(writePinnedContext(at(alpha), "whole").content).toBe("whole");
        const batch = applyPinnedOperations(at(alpha), [
          { op: "write", content: "one" },
          { op: "append", content: "two" },
        ]);
        expect(batch.content).toBe("one\n\ntwo");
        expect(clearPinnedContext(at(alpha)).content).toBe("");
      });
    });
  });
});

describe.skipIf(CHMOD_CANNOT_DENY)(
  "a file that can be read again right after a read missed it",
  () => {
    test.each([
      ["an append", (caller: PinnedCaller) => appendPinnedContext(caller, "more")],
      [
        "a replace",
        (caller: PinnedCaller) =>
          applyPinnedOperations(caller, [{ op: "replace", find: "older", replace: "x" }]),
      ],
    ] as const)("%s does not build on the older text", (_name, build) => {
      const alpha = folder("alpha");
      writePinnedContext(at(alpha), "the older");
      const { body } = records("private").at(-1)!;
      Date.now = () => realNow() + 1_000;
      const newest = appendRecord(openStore({ root: lane.env.storeRoot, device: "dev-other" }), {
        partition: "private",
        stream: "events",
        kind: SET,
        agent: "agent-2",
        body: { ...body, content: "the newest" },
      });
      chmodSync(newest.path, 0o000);
      const read = storeEntities.readEntitiesOf;
      const spy = spyOn(storeEntities, "readEntitiesOf").mockImplementation((...args) => {
        const entities = read(...args);
        if (entities.unreadable.length > 0) chmodSync(newest.path, 0o600);
        return entities;
      });
      try {
        expect(refusal(() => build(at(alpha))).code).toBe("incomplete_read");
      } finally {
        spy.mockRestore();
        chmodSync(newest.path, 0o600);
      }
      expect(written()).toHaveLength(2);
      expect(readPinnedContext(at(alpha)).content).toBe("the newest");
    });
  },
);

describe("a note on a vault the identity guard refuses", () => {
  test.each([
    ["write", (caller: PinnedCaller) => writePinnedContext(caller, "x")],
    ["append", (caller: PinnedCaller) => appendPinnedContext(caller, "x")],
    ["clear", (caller: PinnedCaller) => clearPinnedContext(caller)],
    [
      "batch",
      (caller: PinnedCaller) => applyPinnedOperations(caller, [{ op: "write", content: "x" }]),
    ],
  ] as const)("%s writes nothing and does not wait for the notes' lock", (_name, write) => {
    const alpha = folder("alpha");
    resetVaultIdentityPins();
    writeVaultIdentity(lane.vault);
    assertVaultIdentityForWrite(lane.vault);
    rmSync(vaultIdentityPath(lane.vault));
    writeVaultIdentity(lane.vault);
    const held = acquireLockSync(join(storesStateDir(processDirsEnv()), "pinned"));
    const started = realNow();
    try {
      expect(() => write(at(alpha))).toThrow(VaultIdentityMismatchError);
    } finally {
      held.release();
      resetVaultIdentityPins();
    }
    expect(realNow() - started).toBeLessThan(LOCK_WAIT_BUDGET_MS);
    expect(written()).toEqual([]);
  });
});

describe("the rules of the note's text", () => {
  test("a text over the budget is refused and leaves the note as it was", () => {
    const alpha = folder("alpha");
    const exact = "y".repeat(MAX_PINNED_CONTEXT_LEN);
    expect(writePinnedContext(at(alpha), exact).content).toBe(exact);
    writePinnedContext(at(alpha), "seed");
    const huge = "x".repeat(MAX_PINNED_CONTEXT_LEN + 100);
    for (const [operation, call] of [
      ["write", () => writePinnedContext(at(alpha), huge)],
      ["append", () => appendPinnedContext(at(alpha), exact)],
      ["batch", () => applyPinnedOperations(at(alpha), [{ op: "write", content: huge }])],
    ] as const) {
      expect(refusal(call)).toMatchObject({
        code: "budget_exceeded",
        details: { operation, budget: MAX_PINNED_CONTEXT_LEN },
      });
    }
    expect(readPinnedContext(at(alpha)).content).toBe("seed");
  });

  test("a batch applies in order as one write, or not at all", () => {
    const alpha = folder("alpha");
    writePinnedContext(at(alpha), "old");
    const before = written().length;
    expect(
      applyPinnedOperations(at(alpha), [
        { op: "append", content: "transient" },
        { op: "clear" },
        { op: "write", content: "one" },
        { op: "append", content: "two" },
        { op: "replace", find: "one", replace: "ONE" },
      ]),
    ).toMatchObject({ content: "ONE\n\ntwo", applied: 5, done: true });
    expect(written()).toHaveLength(before + 1);
    for (const [code, operations] of [
      ["invalid_operation", []],
      ["invalid_operation", [{ op: "append", content: "a" }, { op: "bogus" as "write" }]],
      ["invalid_operation", [{ op: "replace", find: "", replace: "x" }]],
      ["replace_target_missing", [{ op: "clear" }, { op: "replace", find: "ONE", replace: "x" }]],
    ] as const) {
      expect(refusal(() => applyPinnedOperations(at(alpha), operations)).code).toBe(code);
    }
    expect(written()).toHaveLength(before + 1);
    expect(readPinnedContext(at(alpha)).content).toBe("ONE\n\ntwo");
  });

  test("the text a change comes to is checked as a whole", () => {
    const alpha = folder("alpha");
    writePinnedContext(at(alpha), "api_key=abcdefgh12345678\n- a\n- b");
    const batch = (find: string, replace: string) =>
      applyPinnedOperations(at(alpha), [{ op: "replace", find, replace }]).content;
    expect(batch("***REDACTED***", "abcdefgh12345678")).toBe("api_key=***REDACTED***\n- a\n- b");
    expect(batch("\n- b", "\n- b\n- c\n")).toBe("api_key=***REDACTED***\n- a\n- b\n- c");
    writePinnedContext(at(alpha), "the api_key=");
    expect(appendPinnedContext(at(alpha), "abcdefgh12345678").content).toBe(
      "the api_key=\n\n***REDACTED***",
    );
    expect(JSON.stringify(written())).not.toContain("abcdefgh");
    writePinnedContext(at(alpha), "one\n\ntwo");
    const emptied = applyPinnedOperations(at(alpha), [
      { op: "replace", find: "one", replace: "" },
      { op: "replace", find: "two", replace: "" },
    ]);
    expect(emptied.content).toBe("");
    expect(readPinnedContext(at(alpha)).present).toBe(false);
  });

  test("a secret and a private region are taken out of the text, which then stays private", () => {
    const alpha = folder("alpha");
    const note = writePinnedContext(
      at(alpha),
      "Remember api_key=abc\n<private>do not store this</private>",
    );
    expect(note.content).toContain("api_key=***REDACTED***");
    expect(note.content).toContain(PRIVATE_REGION_PLACEHOLDER);
    expect(JSON.stringify(written())).not.toContain("do not store this");
    expect(records("shared")).toEqual([]);
    expect(records("private")).toHaveLength(1);
  });
});

test("no change of a note is recorded while the vault is frozen", () => {
  const alpha = folder("alpha");
  writePinnedContext(at(alpha), "before");
  const marker = frozenMarkerPath(lane.vault);
  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(
    marker,
    JSON.stringify({ schema: 1, frozen_at: "2026-09-10T08:00:00Z", by: "@x", reason: "move" }),
  );
  resetFreezeMarkerCache();
  try {
    for (const change of [
      () => writePinnedContext(at(alpha), "x"),
      () => appendPinnedContext(at(alpha), "x"),
      () => clearPinnedContext(at(alpha)),
      () => applyPinnedOperations(at(alpha), [{ op: "append", content: "x" }]),
    ]) {
      expect(change).toThrow(VaultFrozenError);
    }
    expect(written()).toHaveLength(1);
    expect(readPinnedContext(at(alpha)).content).toBe("before");
  } finally {
    resetFreezeMarkerCache();
  }
});

describe("the note below local reach", () => {
  const remotely = <T>(run: () => T): T => withPrivateWithheld(true, run);
  /** The first note written here once more with `content`, as something else than the tool wrote it. */
  const noteElsewhere = (
    partition: "shared" | "private",
    content: string,
    authority = written()[0]!.body["authority"] as string,
  ): void =>
    void appendRecord(openStore({ root: lane.env.storeRoot, device: "dev-b" }), {
      partition,
      stream: "events",
      kind: SET,
      agent: "agent-2",
      body: { ...written()[0]!.body, authority, content },
    });

  test("a private note is neither read, named nor written over", () => {
    const alpha = folder("alpha");
    writePinnedContext(at(alpha), "of the local session");
    expect(records("private")).toHaveLength(1);
    const read = remotely(() => readPinnedContext(at(alpha)));
    expect(read).toMatchObject({ present: false, content: "" });
    expect(read.path).not.toContain("private");
    for (const write of [
      () => writePinnedContext(at(alpha), "x"),
      () => appendPinnedContext(at(alpha), "x"),
      () => clearPinnedContext(at(alpha)),
      () => applyPinnedOperations(at(alpha), [{ op: "replace", find: "local", replace: "x" }]),
    ]) {
      expect(() => remotely(write)).toThrow(WITHHELD);
    }
    expect(written()).toHaveLength(1);
  });

  test("with no private note a write goes to shared, and a local session reads it", () => {
    const [alpha, beta] = [folder("alpha"), folder("beta")];
    // The private note of another project is no reason to refuse.
    writePinnedContext(at(beta), "of beta");
    remotely(() => writePinnedContext(at(alpha), "of the remote session"));
    expect(records("shared")).toHaveLength(1);
    expect(readPinnedContext(at(alpha)).content).toBe("of the remote session");
    const before = written().length;
    expect(() =>
      remotely(() => writePinnedContext(at(alpha), "x <private>secret</private>")),
    ).toThrow(WITHHELD);
    expect(written()).toHaveLength(before);
  });

  test("a private note that ended or was cleared hides no later one in shared, and no older one returns", () => {
    const alpha = folder("alpha");
    /** A note another machine of the user wrote, which holds no private partition. */
    const elsewhere = (content: string): void =>
      void appendRecord(openStore({ root: lane.env.storeRoot, device: "dev-b" }), {
        partition: "shared",
        stream: "events",
        kind: SET,
        agent: "agent-2",
        body: { ...written()[0]!.body, content, expires_at: "2999-01-01T00:00:00.000Z" },
      });
    writePinnedContext(at(alpha), "of this machine", { expiresInDays: 1 });
    elsewhere("of the other machine");
    expect(readPinnedContext(at(alpha)).content).toBe("of this machine");
    Date.now = () => realNow() + 2 * DAY;
    const read = readPinnedContext(at(alpha));
    expect(read).toMatchObject({ content: "of the other machine", ended: false });
    expect(read.path).toBe("store:shared/pinned/alpha");
    clearPinnedContext(at(alpha));
    expect(readPinnedContext(at(alpha)).present).toBe(false);
    elsewhere("written after the clear");
    expect(readPinnedContext(at(alpha)).content).toBe("written after the clear");
    // The reach is as it was: below local reach the private register still refuses a write.
    expect(() => remotely(() => writePinnedContext(at(alpha), "x"))).toThrow(WITHHELD);
  });

  test("a text that names a private page goes to shared, as one naming an open page does", () => {
    const page = (name: string, text: string): void =>
      void writeLanePage(
        lane.vault,
        join(lane.vault, "Brain", "decisions", `${name}.md`),
        { kind: "note" },
        text,
      );
    page("held", "# held\n\n<private>a region</private>\n");
    page("open", "# open\n");
    for (const name of ["held", "open"]) {
      const project = folder(name);
      const text = `see [[Brain/decisions/${name}]]`;
      remotely(() => writePinnedContext(at(project), text));
      expect(remotely(() => readPinnedContext(at(project))).content).toBe(text);
      remotely(() => appendPinnedContext(at(project), "and more"));
    }
    expect(records("private")).toEqual([]);
    expect(records("shared")).toHaveLength(4);
  });

  test("a private part of a note written elsewhere is lost by no change that shows only its place", () => {
    const alpha = folder("alpha");
    writePinnedContext(at(alpha), "open");
    const note = "open <private>of the owner</private>";
    noteElsewhere("private", note);
    const shown = `other ${PRIVATE_REGION_PLACEHOLDER}`;
    for (const change of [
      () => writePinnedContext(at(alpha), shown),
      () => applyPinnedOperations(at(alpha), [{ op: "write", content: shown }]),
      () => applyPinnedOperations(at(alpha), [{ op: "replace", find: note, replace: shown }]),
    ]) {
      expect(change).toThrow(PrivatePartsHeldError);
      expect(readPinnedContext(at(alpha)).content).toBe(note);
    }
  });

  test("a private part of a shared note written elsewhere is neither lost nor told to a remote caller", () => {
    const alpha = folder("alpha");
    remotely(() => writePinnedContext(at(alpha), "open"));
    const note = "open <private>of the owner</private>";
    noteElsewhere("shared", note);
    const replace = (find: string) => () =>
      applyPinnedOperations(at(alpha), [{ op: "replace", find, replace: "x" }]);
    for (const change of [
      () => writePinnedContext(at(alpha), "x"),
      () => clearPinnedContext(at(alpha)),
      // One answer, whatever the text looked for: it tells nothing of the part.
      replace("of the owner"),
      replace("of nobody"),
    ]) {
      expect(() => remotely(change)).toThrow(PrivatePartsHeldError);
      expect(readPinnedContext(at(alpha)).content).toBe(note);
    }
  });

  test("a private part stays whole when an append or a replace changes the text around it", () => {
    const alpha = folder("alpha");
    writePinnedContext(at(alpha), "open");
    const part = "<private>of the owner</private>";
    const start = `${PRIVATE_REGION_PLACEHOLDER} open password: ${part} tail`;
    noteElsewhere("private", start);
    expect(appendPinnedContext(at(alpha), "more").content).toBe(`${start}\n\nmore`);
    applyPinnedOperations(at(alpha), [
      { op: "replace", find: "tail", replace: "api_key=" },
      { op: "replace", find: "\n\nmore", replace: "abcdefgh12345678" },
    ]);
    expect(readPinnedContext(at(alpha)).content).toBe(
      `${PRIVATE_REGION_PLACEHOLDER} open password: ${part} api_key=***REDACTED***`,
    );
  });

  test("a text put together in a batch is checked as one that comes in one piece", () => {
    const alpha = folder("alpha");
    writePinnedContext(at(alpha), "open");
    const part = "<private>of the owner</private>";
    noteElsewhere("private", `open ${part}`);
    // Neither text holds a region or a label; what they make together holds both.
    applyPinnedOperations(at(alpha), [
      { op: "append", content: "<priv~ate>pass~word: hunter2secret</priv~ate> pass~word: hunter3" },
      { op: "replace", find: "~", replace: "" },
    ]);
    const { content } = readPinnedContext(at(alpha));
    expect(content).toStartWith(`open ${part}\n\n${PRIVATE_REGION_PLACEHOLDER} password:`);
    expect(content).not.toMatch(/hunter/);
  });

  test("a replace reaches into no private part, and takes one out only when it names all of it", () => {
    const alpha = folder("alpha");
    writePinnedContext(at(alpha), "open");
    const parts = ["<private>port 1 of the owner</private>", "<private>port 1</private>"];
    const note = `port 1 ${parts[0]} port 1 ${parts[1]}`;
    noteElsewhere("private", note);
    const replace = (find: string, by: string) =>
      applyPinnedOperations(at(alpha), [{ op: "replace", find, replace: by }]).content;
    expect(replace("port 1", "port 2")).toBe(note.replaceAll(/(?<!>)port 1/g, "port 2"));
    for (const inside of ["of the owner", `port 2 <private>port`, "</private> port 2", "private"]) {
      expect(refusal(() => replace(inside, "x")).code).toBe("replace_target_missing");
    }
    expect(replace(`${parts[0]} port 2`, "port 3")).toBe(`port 2 port 3 ${parts[1]}`);
  });

  test("a replace that looks for a control character finds nothing", () => {
    const alpha = folder("alpha");
    writePinnedContext(at(alpha), "open");
    const note = "a <private>one</private> b <private>three</private>";
    noteElsewhere("private", note);
    const before = written().length;
    for (const find of ["\u0000", "\u0001", "\u0002", "\u0001\u0002", "\u0001\u0000\u0002"]) {
      const replace = () =>
        applyPinnedOperations(at(alpha), [{ op: "replace", find, replace: "x" }]);
      expect(refusal(replace).code).toBe("replace_target_missing");
    }
    expect(written()).toHaveLength(before);
    expect(readPinnedContext(at(alpha)).content).toBe(note);
  });

  test("the private part of a text that waits is guarded as that of the note in force", () => {
    const alpha = folder("alpha");
    remotely(() => asOwner(() => writePinnedContext(at(alpha), "the owner's")));
    const waiting = "mine <private>pin 4711</private>";
    noteElsewhere("shared", waiting, "agent");
    const before = written().length;
    const replace = (find: string) => () =>
      applyPinnedOperations(at(alpha), [{ op: "replace", find, replace: "x" }]);
    for (const change of [
      () => writePinnedContext(at(alpha), "x"),
      () => clearPinnedContext(at(alpha)),
      replace("pin 4711"),
      replace("pin 4712"),
      replace("<private>pin 4711</private>"),
    ]) {
      expect(() => remotely(change)).toThrow(PrivatePartsHeldError);
    }
    // One that holds no text answers with nothing of the note, and writes nothing.
    expect(refusal(() => remotely(() => appendPinnedContext(at(alpha), "\u0000"))).code).toBe(
      "invalid_operation",
    );
    // An append would carry the part along in a text of this caller.
    expect(() => remotely(() => appendPinnedContext(at(alpha), "x"))).toThrow(WITHHELD);
    const shown = `mine ${PRIVATE_REGION_PLACEHOLDER}`;
    expect(() => writePinnedContext(at(alpha), shown)).toThrow(PrivatePartsHeldError);
    expect(written()).toHaveLength(before);
    expect(appendPinnedContext(at(alpha), "more").content).toBe(`${waiting}\n\nmore`);
  });

  test("a write is refused while a private note's text has not arrived", () => {
    writePinnedContext(at(folder("beta")), "x".repeat(MAX_PINNED_CONTEXT_LEN));
    appendRecord(openStore({ root: lane.env.storeRoot, device: "dev-a" }), {
      partition: "private",
      stream: "events",
      kind: SET,
      agent: "agent-1",
      body: { authority: "human", content: "x".repeat(200_000) },
    });
    const blobs = join(lane.env.storeRoot, "private", "blobs");
    expect(readdirSync(blobs).length).toBeGreaterThan(0);
    rmSync(blobs, { recursive: true });
    mkdirSync(blobs);
    expect(() => remotely(() => writePinnedContext(at(folder("alpha")), "x"))).toThrow(WITHHELD);
  });

  test.skipIf(CHMOD_CANNOT_DENY)("a write is refused while a private shard cannot be read", () => {
    writePinnedContext(at(folder("beta")), "of beta");
    const shards = listShards(join(lane.env.storeRoot, "private"), { stream: "events" });
    expect(shards.length).toBeGreaterThan(0);
    for (const shard of shards) chmodSync(shard.path, 0o000);
    try {
      expect(() => remotely(() => writePinnedContext(at(folder("alpha")), "x"))).toThrow(WITHHELD);
    } finally {
      for (const shard of shards) chmodSync(shard.path, 0o644);
    }
  });
});
