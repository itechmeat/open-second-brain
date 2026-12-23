/**
 * The device id in the names a machine mints. A machine that keeps its
 * records in the store puts a tag of its device id into the name of a signal
 * and of a write session; a vault that keeps files takes the plain name. The
 * id arrives from the caller as a reader, which is asked only where the id is
 * needed, and `null` is an answer: this machine has none.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

import { readDeviceId } from "../../../src/core/config.ts";
import { captureSessionLifecycleEvent } from "../../../src/core/brain/session-lifecycle.ts";
import { saveSessionCheckpoint } from "../../../src/core/brain/session-checkpoint.ts";
import { importSession } from "../../../src/core/brain/sessions/index.ts";
import { openClaims } from "../../../src/core/claims/index.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import { openUpkeep } from "../../../src/core/upkeep/index.ts";
import { openNotes } from "../../../src/core/brain/notes/index.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { host } from "../../helpers/host-inputs.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { treeSnapshot } from "../../helpers/vault-digest.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { switchDevice } from "./store-only/fixtures.ts";

const { writeSignal } = await openRules().signals();
const { openArtifactSession, openPanelSession } = await openNotes().session();

const DEVICE = "dev-a";
const TAG = createHash("sha256").update(DEVICE).digest("hex").slice(0, 6);
const NOW = "2026-11-06T10:00:00.000Z";

let env: StoreEnv | undefined;

afterEach(() => {
  env?.cleanup();
  env = undefined;
});

/** A vault whose records are files, or one of a machine that switched to the store. */
function machine(kind: "files" | "store"): StoreEnv {
  env = makeStoreEnv("o2b-device-name-", { dualWrite: false, device: DEVICE });
  if (kind === "store") switchDevice(env.storeRoot, DEVICE);
  return env;
}

type Reader = () => string | null;

const OPERATIONS: ReadonlyArray<{
  readonly name: string;
  readonly plain: string;
  readonly run: (vault: string, reader: Reader) => string;
}> = [
  {
    name: "a signal",
    plain: "sig-2026-11-06-tabs",
    run: (vault, reader) =>
      writeSignal(
        vault,
        {
          topic: "tabs",
          signal: "positive",
          agent: "claude",
          principle: "Use tabs",
          created_at: "2026-11-06T10:00:00Z",
          date: "2026-11-06",
          slug: "tabs",
        },
        { policy: testRulePolicy, platformDirsEnv: host().platformDirsEnv, readDeviceId: reader },
      ).id,
  },
  {
    name: "a write session",
    plain: "ws-20261106-100000",
    run: (vault, reader) =>
      openArtifactSession(vault, {
        agent: "claude",
        targetPath: "Brain/notes/adr.md",
        now: NOW,
        readDeviceId: reader,
      }).session_id,
  },
  {
    name: "a panel",
    plain: "ws-20261106-100000",
    run: (vault, reader) =>
      openPanelSession(vault, {
        agent: "claude",
        topic: "Adopt sessions",
        now: NOW,
        readDeviceId: reader,
      }).session_id,
  },
];

for (const { name, plain, run } of OPERATIONS) {
  describe(`the name of ${name}`, () => {
    test("carries the tag of the device on a machine that keeps records in the store", () => {
      expect(run(machine("store").vault, readDeviceId)).toBe(`${plain}-${TAG}`);
    });

    test("is plain in a vault of files, with a device id and without one", () => {
      const { vault, configPath } = machine("files");
      expect(run(vault, readDeviceId)).toBe(plain);
      process.env["O2B_DEVICE_ID"] = "";
      expect(run(vault, readDeviceId)).toBe(`${plain}-2`);
      delete process.env["O2B_DEVICE_ID"];
      writeFileSync(configPath, `vault: ${JSON.stringify(vault)}\n`);
      expect(run(vault, readDeviceId)).toBe(`${plain}-3`);
    });

    test("is plain on a machine that switched to the store and opted out of an id", () => {
      const { vault } = machine("store");
      process.env["O2B_DEVICE_ID"] = "";
      expect(run(vault, readDeviceId)).toBe(plain);
    });

    test("a reader that answers null leaves the name plain in the store too", () => {
      expect(run(machine("store").vault, () => null)).toBe(plain);
    });

    test("the reader is not asked in a vault of files", () => {
      const reader = (): never => {
        throw new Error("the device id was read");
      };
      expect(run(machine("files").vault, reader)).toBe(plain);
    });

    for (const kind of ["files", "store"] as const) {
      test(`a missing reader is refused by name before any write (${kind})`, () => {
        const { vault, parent } = machine(kind);
        const before = treeSnapshot(parent);
        for (const missing of [undefined, null, "dev-a"]) {
          expect(() => run(vault, missing as never)).toThrow(
            expect.objectContaining({ message: expect.stringContaining("readDeviceId") }),
          );
          expect(() => run(vault, missing as never)).toThrow(TypeError);
        }
        expect(treeSnapshot(parent)).toEqual(before);
      });
    }

    test("an empty id is refused and nothing is written", () => {
      const { vault, storeRoot } = machine("store");
      const trees = (): string[][] => [treeSnapshot(vault), treeSnapshot(storeRoot)];
      const before = trees();
      expect(() => run(vault, () => "")).toThrow(TypeError);
      expect(trees()).toEqual(before);
    });
  });
}

describe("a signal written without a vault", () => {
  const written = (reader: Reader): string => OPERATIONS[0]!.run(null as never, reader);

  test("carries the tag, and is plain when the reader answers null", () => {
    env = makeStoreEnv("o2b-device-name-", {
      dualWrite: false,
      device: DEVICE,
      legacyTree: false,
      configureVault: false,
    });
    expect(written(readDeviceId)).toBe(`sig-2026-11-06-tabs-${TAG}`);
    expect(written(() => null)).toBe("sig-2026-11-06-tabs");
  });

  test("is refused by name without the reader", () => {
    const { storeRoot } = machine("store");
    const before = treeSnapshot(storeRoot);
    expect(() => written(undefined as never)).toThrow("readDeviceId");
    expect(treeSnapshot(storeRoot)).toEqual(before);
  });
});

/** A caller's policy that holds every operation; none may run before the refusal. */
const POLICY = new Proxy({}, { get: () => () => expect.unreachable("an operation ran") }) as never;

/** The operations that write a signal for their caller, each without the reader. */
const FORWARDING: ReadonlyArray<{
  readonly name: string;
  readonly run: (vault: string) => unknown;
}> = [
  {
    name: "saveSessionCheckpoint",
    run: (vault) => saveSessionCheckpoint(vault, { policy: POLICY } as never),
  },
  {
    name: "captureSessionLifecycleEvent",
    run: (vault) => captureSessionLifecycleEvent(vault, {} as never, { policy: POLICY } as never),
  },
  {
    name: "importSession",
    run: (vault) => importSession(vault, "absent.jsonl", { policy: POLICY } as never),
  },
  {
    name: "scanInline",
    run: async (vault) =>
      (await openNotes().markerScan()).scanInline(vault, {
        policy: POLICY,
        skillProposals: POLICY,
      } as never),
  },
  {
    name: "commitExtractedSignals",
    run: async (vault) =>
      (await openRules().extraction()).commitExtractedSignals(
        vault,
        "s-1",
        {},
        { policy: POLICY } as never,
        "unused",
      ),
  },
  {
    name: "mirrorSignal",
    run: async (vault) =>
      (await openRules().mirror()).mirrorSignal(
        vault,
        vault,
        {} as never,
        {
          policy: POLICY,
        } as never,
      ),
  },
  {
    name: "routeExtractedFacts",
    run: async (vault) =>
      (await openClaims().extraction()).routeExtractedFacts(
        vault,
        { policy: POLICY, facts: [], host: POLICY } as never,
        "unused",
      ),
  },
  {
    name: "applyRecovery",
    run: async (vault) =>
      (await openUpkeep().deadLetters()).applyRecovery(
        vault,
        {} as never,
        { policy: POLICY } as never,
        "unused",
      ),
  },
];

describe("an operation that writes a signal for its caller", () => {
  for (const { name, run } of FORWARDING) {
    test(`${name} refuses a missing reader by name before any write`, async () => {
      const { vault, parent } = machine("files");
      const before = treeSnapshot(parent);
      let refusal: unknown;
      try {
        await run(vault);
      } catch (error) {
        refusal = error;
      }
      expect(refusal).toBeInstanceOf(MissingOperationError);
      expect((refusal as Error).message).toBe(
        `${name} requires readDeviceId from host or entry code`,
      );
      expect(treeSnapshot(parent)).toEqual(before);
    });
  }
});
