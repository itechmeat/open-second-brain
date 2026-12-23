/**
 * The intake and the expiry refuse before they read (task-board WP8; design
 * L2, L3, D7.1, D7.4; review of WP8, finding 5 and its test gaps).
 *
 * Below local reach both answer `local-only` and read nothing at all: no
 * file, no store, no source. On a machine without the private partition
 * both answer `needs-private` after the held check alone: the view
 * setting, the device state, the session source and the note are never
 * touched. The view setting that cannot be read fails closed. Each
 * "nothing read" is a spy on the readers.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { boardStoreWith } from "../../../src/core/maintenance/board-store.ts";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { BOARD_NEEDS_PRIVATE } from "../../../src/core/board/constants.ts";
import { expireInbox } from "../../../src/core/board/expire.ts";
import {
  INTAKE_GENERATED_SOURCE,
  intakeCandidates,
  type IntakeContext,
  type IntakeSource,
} from "../../../src/core/board/intake.ts";
import * as provenance from "../../../src/core/board/provenance.ts";
import * as boardRead from "../../../src/core/board/read.ts";
import * as boardWrite from "../../../src/core/board/write.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { STORE_IDENTITY_FILE } from "../../../src/core/store-engine/index.ts";
import { StoreIdentityError } from "../../../src/core/store-engine/index.ts";
import * as streamRead from "../../../src/core/store/read/stream-read.ts";
import * as hostConfig from "../../../src/core/config.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { item, quote, transcriptPath, writeClaudeTranscript } from "./fixtures/intake.ts";
import { treeState } from "./fixtures/projection.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

let env: StoreEnv | undefined;
let lockedDir: string | null = null;
afterEach(() => {
  if (lockedDir !== null) chmodSync(lockedDir, 0o755);
  lockedDir = null;
  env?.cleanup();
  env = undefined;
});

const queue: IntakeContext = {
  source: OWN_STORE,
  channel: "queue",
  agent: "dream-agent",
  readable: () => true,
  boardHost: BOARD_HOST,
};
/** The item a source backs: a note's quote has no turn, a session's quotes its turn 0. */
const renewFrom = (src: IntakeSource) => [
  item("Renew the house policy", [
    src.kind === "note"
      ? quote("Renew the house policy", null, "user")
      : quote("renew the house policy", 0, "user"),
  ]),
];

/** The file functions a read goes through. */
const FS_READERS = [
  "readFileSync",
  "readdirSync",
  "statSync",
  "lstatSync",
  "existsSync",
  "realpathSync",
  "openSync",
] as const;

/** Spy on every file reader; the spies and a restore. */
function spyFs() {
  const spies = FS_READERS.map((name) => spyOn(fs, name));
  return {
    calls: () => spies.flatMap((spy) => spy.mock.calls.map((args) => String(args[0]))),
    restore: () => {
      for (const spy of spies) spy.mockRestore();
    },
  };
}

/** A note and a session transcript holding the quoted words, in the env's vault and temp folder. */
function sources(e: StoreEnv): { note: IntakeSource; session: IntakeSource; paths: string[] } {
  const notePath = join(e.vault, "notes", "plan.md");
  mkdirSync(join(e.vault, "notes"), { recursive: true });
  writeFileSync(notePath, "- [ ] Renew the house policy\n", "utf8");
  const transcript = writeClaudeTranscript(transcriptPath(e.parent, "s-1"), "s-1", [
    { role: "user", text: "Please renew the house policy." },
  ]);
  return {
    note: { kind: "note", note: "notes/plan.md" },
    session: {
      kind: "session",
      session: "s-1",
      path: transcript,
      turns: [{ index: 0, role: "user", text: "Please renew the house policy." }],
      lineageRoot: "root-1",
    },
    paths: [notePath, transcript],
  };
}

describe("the intake (review finding 5)", () => {
  test("below local reach: local-only, and nothing is read", () => {
    env = makeStoreEnv("o2b-intake-order-local-");
    const e = env;
    const { note, session } = sources(e);
    const stores = [
      spyOn(boardRead, "configuredBoardStore"),
      spyOn(boardRead, "lookAtConfiguredBoardStore"),
      spyOn(provenance, "generatedSourceReason"),
      spyOn(hostConfig, "configuredViewTargetDir"),
      spyOn(streamRead, "readStreamRecords"),
    ];
    const files = spyFs();
    try {
      for (const src of [note, session]) {
        const answer = withPrivateWithheld(true, () =>
          intakeCandidates(e.vault, src, renewFrom(src), queue),
        );
        expect(answer.refused?.reason).toBe("local-only");
      }
      expect(files.calls()).toEqual([]);
      for (const spy of stores) expect(spy).toHaveBeenCalledTimes(0);
    } finally {
      files.restore();
      for (const spy of stores) spy.mockRestore();
    }
  });

  test("without the private partition: needs-private before the view setting, the device state, the source or the note is read", () => {
    env = makeStoreEnv("o2b-intake-order-shared-", { partitions: ["shared"] });
    const e = env;
    const { note, session, paths } = sources(e);
    const before = treeState(e.storeRoot);
    // This device's state folder of the store, where the board's HTML page lives.
    const look = boardRead.lookAtConfiguredBoardStore(boardStoreWith(e.configPath, BOARD_FOLD));
    const deviceState = "store" in look ? look.store?.deviceStateDir : undefined;
    expect(typeof deviceState).toBe("string");
    const readers = [
      spyOn(provenance, "generatedSourceReason"),
      spyOn(hostConfig, "configuredViewTargetDir"),
      spyOn(streamRead, "readStreamRecords"),
      spyOn(boardWrite, "writeBoardRecords"),
    ];
    const files = spyFs();
    try {
      for (const src of [note, session]) {
        const answer = intakeCandidates(e.vault, src, renewFrom(src), queue);
        expect({
          reason: answer.refused?.reason,
          message: answer.refused?.message,
          item: answer.refused?.item,
          written: answer.written,
        }).toEqual({
          reason: "needs-private",
          message: BOARD_NEEDS_PRIVATE,
          item: null,
          written: [],
        });
      }
      const touched = files.calls().filter((path) => paths.some((p) => path.includes(p)));
      expect(touched).toEqual([]);
      const state = files.calls().filter((path) => path.startsWith(deviceState!));
      expect(state).toEqual([]);
      for (const spy of readers) expect(spy).toHaveBeenCalledTimes(0);
    } finally {
      files.restore();
      for (const spy of readers) spy.mockRestore();
    }
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("a view setting that cannot be read fails closed: the note is refused generated-source", () => {
    env = makeStoreEnv("o2b-intake-order-view-");
    const e = env;
    const { note } = sources(e);
    const store = boardRead.configuredBoardStore(boardStoreWith(e.configPath, BOARD_FOLD))!;
    // A machine config that is a folder cannot be read (`discoverConfig` refuses it).
    const unreadable = join(e.parent, "config-folder");
    mkdirSync(unreadable);
    const before = treeState(e.storeRoot);
    const answer = intakeCandidates(e.vault, note, renewFrom(note), {
      ...BOARD_FOLD,
      ...queue,
      store,
      source: undefined,
      configPath: unreadable,
    });
    expect({ reason: answer.refused?.reason, written: answer.written }).toEqual({
      reason: INTAKE_GENERATED_SOURCE,
      written: [],
    });
    expect(answer.refused?.message).toContain("cannot be read");
    expect(treeState(e.storeRoot)).toEqual(before);
  });
});

describe("the expiry (review finding 5)", () => {
  test("below local reach: local-only, and nothing is read", () => {
    env = makeStoreEnv("o2b-expire-order-local-");
    const e = env;
    const stores = [
      spyOn(boardRead, "configuredBoardStore"),
      spyOn(boardRead, "readBoardRecords"),
      spyOn(streamRead, "readStreamRecords"),
    ];
    const files = spyFs();
    try {
      const answer = withPrivateWithheld(true, () =>
        expireInbox(e.vault, Date.now(), { source: OWN_STORE, boardHost: BOARD_HOST }),
      );
      expect(answer).toEqual({ expired: [], deferred: [], refused: "local-only" });
      expect(files.calls()).toEqual([]);
      for (const spy of stores) expect(spy).toHaveBeenCalledTimes(0);
    } finally {
      files.restore();
      for (const spy of stores) spy.mockRestore();
    }
  });

  test("without the private partition: needs-private, and no board record or setting is read", () => {
    env = makeStoreEnv("o2b-expire-order-shared-", { partitions: ["shared"] });
    const e = env;
    const readers = [
      spyOn(boardRead, "readBoardRecords"),
      spyOn(streamRead, "readStreamRecords"),
      spyOn(boardWrite, "writeBoardRecords"),
    ];
    try {
      expect(
        expireInbox(e.vault, Date.now(), { source: OWN_STORE, boardHost: BOARD_HOST }),
      ).toEqual({
        expired: [],
        deferred: [],
        refused: "needs-private",
      });
      for (const spy of readers) expect(spy).toHaveBeenCalledTimes(0);
    } finally {
      for (const spy of readers) spy.mockRestore();
    }
  });
});

describe("a store that exists and cannot be inspected is not 'no store' (lead ruling on the review of WP2, finding 3)", () => {
  test("the intake and the expiry throw the store's own error, never the needs-private answer", () => {
    env = makeStoreEnv("o2b-intake-order-broken-store-", { legacyTree: false });
    const e = env;
    const { note } = sources(e);
    // A corrupt identity file: the partitions can no longer be told apart.
    writeFileSync(join(e.storeRoot, "private", STORE_IDENTITY_FILE), "{ not json");
    const before = treeState(e.storeRoot);
    expect(() => intakeCandidates(e.vault, note, renewFrom(note), queue)).toThrow(
      StoreIdentityError,
    );
    expect(() =>
      expireInbox(e.vault, Date.now(), { source: OWN_STORE, boardHost: BOARD_HOST }),
    ).toThrow(StoreIdentityError);
    expect(treeState(e.storeRoot)).toEqual(before);
  });
});

/*
 * Lead ruling 8 on the review of the WP8 fixes (finding 9): a note's
 * `readable` is asked before its real path is resolved, and a device
 * identity that cannot be resolved throws its own error.
 */
/** The caller's reach withholds the two notes of the test. */
const withheld = (rel: string) => !rel.startsWith("notes/hidden") && rel !== "notes/missing.md";

describe("a withheld note and an unresolvable device (ruling 8)", () => {
  test("a note the caller's reach withholds answers the same whether it exists or not, and no file call names it", () => {
    env = makeStoreEnv("o2b-intake-order-withheld-note-");
    const e = env;
    sources(e);
    writeFileSync(join(e.vault, "notes", "hidden.md"), "- [ ] Renew the house policy\n", "utf8");
    const answers: Array<{ reason?: string; message?: string }> = [];
    const watch = spyFs();
    let named: string[];
    try {
      for (const note of ["notes/hidden.md", "notes/missing.md"]) {
        const src: IntakeSource = { kind: "note", note };
        const answer = intakeCandidates(e.vault, src, renewFrom(src), {
          ...queue,
          readable: withheld,
        });
        answers.push({
          reason: answer.refused?.reason,
          message: answer.refused?.message.replace(note, "<note>"),
        });
      }
      named = watch.calls().filter((p) => p.includes("hidden.md") || p.includes("missing.md"));
    } finally {
      watch.restore();
    }
    expect(named).toEqual([]);
    expect(answers[0]).toEqual(answers[1]!);
    expect(answers[0]!.reason).toBe("quote-missing");
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a device identity that cannot be resolved throws its own error, never the needs-private answer (POSIX only)",
    () => {
      env = makeStoreEnv("o2b-intake-order-no-device-");
      const e = env;
      const { note } = sources(e);
      // No usable device id: the config is read for one, and the folder it would be written to is read-only.
      process.env["O2B_DEVICE_ID"] = "not a device id";
      chmodSync(e.parent, 0o555);
      lockedDir = e.parent;
      expect(
        Object.keys(boardRead.lookAtConfiguredBoardStore(boardStoreWith(e.configPath, BOARD_FOLD))),
      ).toEqual(["error"]);
      expect(() => intakeCandidates(e.vault, note, renewFrom(note), queue)).toThrow();
      expect(() =>
        expireInbox(e.vault, Date.now(), { source: OWN_STORE, boardHost: BOARD_HOST }),
      ).toThrow();
    },
  );
});
