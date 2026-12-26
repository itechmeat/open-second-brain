/**
 * A file an earlier release left where the store holds no page may be the
 * only copy of its text. A write session goes on over it only when an import
 * would pass it over for certain, because the store took that text in from a
 * file before. Otherwise the commit is refused with nothing written, and the
 * import it names settles the file, after which the same submit is answered.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openNotes, type WriteSessionEnvelope } from "../../../src/core/brain/notes/index.ts";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { STORE_DUAL_WRITE_ENV } from "../../../src/core/store/constants.ts";
import { fileTakenIn } from "../../../src/core/store/lane-entry-store.ts";
import { LaneEntryWithheldError } from "../../../src/core/store/lane-reach-guard.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import type { Machine } from "../store-migration/fixtures/fleet.ts";
import {
  asPerson,
  BY_PERSON,
  endFleet,
  file,
  HOUR,
  lateImport,
  migrate,
  MINUTE,
  onFiles,
  PAGE,
  read,
  remove,
  switched,
  switchedAndNext,
  sync,
  text,
  write,
} from "../store-migration/fixtures/left-files.ts";
import { filesBelow } from "../store-migration/fixtures/stopped-fs.ts";

const { WriteSessionRequestError, approveSession, dispatchSubmit, openArtifactSession } =
  await openNotes().session();

afterEach(endFleet);

const INTENTS = ["create", "merge", "overwrite"] as const;
type Intent = (typeof INTENTS)[number];
const LEFT = text("the north shore");
const NEW = text("the dunes");

const open = (m: Machine, intent: Intent = "create", requireReview = false): WriteSessionEnvelope =>
  openArtifactSession(m.vault, {
    readDeviceId,
    agent: "tester",
    targetPath: PAGE,
    intent,
    requireReview,
  });
const submit = (m: Machine, sessionId: string, artifact = NEW): WriteSessionEnvelope =>
  dispatchSubmit(m.vault, {
    sessionId,
    text: artifact,
    policy: testRulePolicy,
    configPath: defaultConfigPath(),
  });
const commit = (m: Machine, intent: Intent = "create", artifact = NEW): WriteSessionEnvelope =>
  submit(m, open(m, intent).session_id, artifact);
const left = (m: Machine): string => readFileSync(join(m.vault, PAGE), "utf8");
const pages = (m: Machine): number =>
  m.records().filter(({ body }) => body["lane"] === "notes").length;

/** Every intent is refused by name, the file and the store stay, and the first session is open still. */
function expectUnsettled(m: Machine): string {
  const before = [left(m), pages(m)];
  const sessions = INTENTS.map((intent) => open(m, intent).session_id);
  for (const id of sessions) {
    let refusal: unknown;
    try {
      submit(m, id);
    } catch (exc) {
      refusal = exc;
    }
    if (!(refusal instanceof WriteSessionRequestError))
      throw new Error("not refused", { cause: refusal });
    expect(refusal.errors.map(({ code }) => code)).toEqual(["target-unsettled"]);
    expect(refusal.message).toContain("o2b brain migrate-store");
  }
  expect([left(m), pages(m)]).toEqual(before);
  return sessions[0]!;
}

/** A machine whose page came from a file and was removed since. */
function importedAndRemoved(): Machine {
  const m = onFiles().machine("dev-a");
  file(m, PAGE, text("the pier"), -2 * HOUR);
  migrate(m);
  remove(m);
  return m;
}

function removedFromStore(by: (run: () => void) => void = (run) => run()): Machine {
  const m = switched();
  write(m, text("the pier"));
  by(() => remove(m));
  return m;
}

/** A page this machine wrote beside its file (`held`), and removed as it switched. */
function writtenBesideFile(held: string): Machine {
  const m = onFiles().machine("dev-a");
  process.env[STORE_DUAL_WRITE_ENV] = "1";
  write(m, held);
  remove(m);
  delete process.env[STORE_DUAL_WRITE_ENV];
  migrate(m);
  return m;
}

/** Each file of which the store did not certainly take the text in, and whether it is the page after the import. */
const UNSETTLED: ReadonlyArray<readonly [string, () => Machine, string, number, boolean]> = [
  ["of a page the store never held", switched, LEFT, -HOUR, true],
  ["older than the removal", removedFromStore, LEFT, -HOUR, false],
  ["later than the removal", removedFromStore, LEFT, MINUTE, true],
  ["below the removal of a person", () => removedFromStore(asPerson), LEFT, MINUTE, false],
  [
    "of a person below the removal of a person",
    () => removedFromStore(asPerson),
    text("the north shore", BY_PERSON),
    -HOUR,
    false,
  ],
  ["with the text the store alone held", removedFromStore, text("the pier"), -HOUR, false],
  ["changed since an import took it in", importedAndRemoved, LEFT, -HOUR, false],
  [
    "whose comment is not in the copy written beside it",
    () => writtenBesideFile(text("the pier", "# ours\n")),
    text("the pier", "# theirs\n"),
    MINUTE,
    true,
  ],
];

describe("a commit onto a file the store did not certainly take in is refused until an import", () => {
  test.each(UNSETTLED)("%s", (_, history, content, at, isPage) => {
    const m = history();
    file(m, PAGE, content, at);
    const session = expectUnsettled(m);
    lateImport(m);
    expect(read(m)).toBe(isPage ? content : null);
    // The same session goes on: the page is there, or its place is free now.
    const after = submit(m, session);
    if (isPage) expect(after.errors.map(({ code }) => code)).toEqual(["target-exists"]);
    else expect(after.status).toBe("done");
    const stands = isPage ? content : NEW;
    expect(read(m)).toBe(stands);
    lateImport(m);
    expect(read(m)).toBe(stands);
  });
});

describe("a page is created where the store took the left file in before", () => {
  const TAKEN: ReadonlyArray<readonly [string, () => Machine, string, number]> = [
    ["an import did", importedAndRemoved, text("the pier"), -HOUR],
    ["an import did, and the file was saved again", importedAndRemoved, text("the pier"), MINUTE],
    [
      "an import did, and a comment came since",
      importedAndRemoved,
      text("the pier", "# ours\n"),
      MINUTE,
    ],
    [
      "the page was written beside it",
      () => writtenBesideFile(text("the pier", "# ours\n")),
      text("the pier", "# ours\n"),
      -HOUR,
    ],
    [
      "the import of another machine did",
      () => {
        const [a, b] = switchedAndNext();
        file(b, PAGE, text("the pier"), -2 * HOUR);
        migrate(b);
        remove(b);
        sync(b, a);
        a.use();
        return a;
      },
      text("the pier"),
      MINUTE,
    ],
  ];
  test.each(TAKEN)("%s", (_, history, content, at) => {
    const m = history();
    file(m, PAGE, content, at);
    expect(open(m).existing).toBeNull();
    expect(commit(m).status).toBe("done");
    expect([read(m), left(m)]).toEqual([NEW, content]);
    lateImport(m);
    expect([read(m), left(m)]).toEqual([NEW, content]);
  });

  test("and stays what a session makes of it, also with the very text of the file", () => {
    const m = importedAndRemoved();
    file(m, PAGE, text("the pier"), MINUTE);
    expect(commit(m).status).toBe("done");
    expect(commit(m, "overwrite", text("the pier")).status).toBe("done");
    lateImport(m);
    expect(read(m)).toBe(text("the pier"));
  });
});

test("a file with a copy written beside it that is dated in the future waits", () => {
  const m = writtenBesideFile(text("the pier"));
  file(m, PAGE, text("the pier"), HOUR);
  expectUnsettled(m);
});

/** Break the first shard of `stream`; answers how to mend it. */
function breakShard(m: Machine, stream: string): () => void {
  const path = filesBelow(join(m.storeRoot, "shared", stream)).find((at) => at.endsWith(".jsonl"))!;
  const whole = readFileSync(path, "utf8");
  writeFileSync(path, `not json\n${whole}`);
  return () => writeFileSync(path, whole);
}
const takenIn = (m: Machine): boolean => fileTakenIn(m.vault, join(m.vault, PAGE));

describe("a file the store took in is no answer while something cannot be read", () => {
  test("a line of the pages", () => {
    const m = importedAndRemoved();
    file(m, PAGE, text("the pier"), -HOUR);
    const mend = breakShard(m, "events");
    const session = expectUnsettled(m);
    mend();
    expect(submit(m, session).status).toBe("done");
    expect(read(m)).toBe(NEW);
  });

  test("a line of the switch records, over which no session commits at all", () => {
    const m = importedAndRemoved();
    file(m, PAGE, text("the pier"), -HOUR);
    const session = open(m).session_id;
    expect(takenIn(m)).toBe(true);
    const mend = breakShard(m, "settings");
    const before = pages(m);
    expect(takenIn(m)).toBe(false);
    expect(() => submit(m, session)).toThrow("settings shard cannot be read");
    mend();
    expect([pages(m), read(m)]).toEqual([before, null]);
    expect(submit(m, session).status).toBe("done");
  });

  test.skipIf(CHMOD_CANNOT_DENY)("the file", () => {
    const m = importedAndRemoved();
    file(m, PAGE, text("the pier"), -HOUR);
    const session = open(m).session_id;
    chmodSync(join(m.vault, PAGE), 0o000);
    try {
      expect(() => submit(m, session)).toThrow("cannot be read");
    } finally {
      chmodSync(join(m.vault, PAGE), 0o644);
    }
    expect(submit(m, session).status).toBe("done");
  });
});

test("a file that changes while its page waits for review is not passed over", () => {
  const m = importedAndRemoved();
  file(m, PAGE, text("the pier"), -HOUR);
  const { session_id } = open(m, "create", true);
  expect(submit(m, session_id).status).toBe("needs-review");
  file(m, PAGE, LEFT, 0);
  const approve = (): WriteSessionEnvelope =>
    approveSession(m.vault, { sessionId: session_id, policy: testRulePolicy }, defaultConfigPath());
  expect(approve).toThrow("may be the only copy");
  expect([left(m), read(m)]).toEqual([LEFT, null]);
  lateImport(m);
  expect(approve().errors.map(({ code }) => code)).toEqual(["target-exists"]);
  expect(read(m)).toBe(LEFT);
});

test("below local reach an unsettled private file gets the answer of a withheld page", () => {
  const m = switched();
  const below = <T>(run: () => T): T => withPrivateWithheld(true, run);
  const first = below(() => open(m));
  const parked = below(() => open(m, "create", true));
  below(() => submit(m, parked.session_id));
  const kept = text("the cove", "visibility: private\n");
  file(m, PAGE, kept, -HOUR);
  const attempts = [
    () => submit(m, first.session_id),
    () =>
      approveSession(
        m.vault,
        { sessionId: parked.session_id, policy: testRulePolicy },
        defaultConfigPath(),
      ),
    () =>
      openArtifactSession(m.vault, {
        readDeviceId,
        agent: "tester",
        targetPath: PAGE,
        readable: () => false,
      }),
  ];
  for (const attempt of attempts) expect(() => below(attempt)).toThrow(LaneEntryWithheldError);
  expect(left(m)).toBe(kept);
  // An open file is refused by name there as well.
  file(m, PAGE, LEFT, -HOUR);
  expect(() => below(() => submit(m, first.session_id))).toThrow("may be the only copy");
});
