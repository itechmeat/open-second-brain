/**
 * The policy handle of the retrieval corpus probe. The probe composes the
 * value the note roots are read with from a handle it opens itself, so it
 * closes that handle on every path. A value composed without an operation
 * the roots read is a fault of the probe and surfaces by name; a failed
 * read stays what it was, a corpus reported as unknown.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { PolicyHandle } from "../../../src/core/brain/policy/index.ts";
import { NEGATIVE_RECALL_UNKNOWN_REASON } from "../../../src/core/search/negative-recall.ts";
import { probeRetrievalCorpus } from "../../../src/core/search/pipeline/outcome.ts";
import type { ResolvedSearchConfig } from "../../../src/core/search/types.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { makeConfig } from "../../helpers/search-fixtures.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const POLICY_DOOR = "../../../src/core/brain/policy/index.ts";

const mint = tempDirs();
type Door = typeof import("../../../src/core/brain/policy/index.ts");
type RulePolicy = Awaited<ReturnType<PolicyHandle["rulePolicy"]>>;

let real: Door;
let config: ResolvedSearchConfig;
let opened: number;
let closed: number;

beforeEach(async () => {
  real = { ...((await import(POLICY_DOOR)) as Door) };
  const root = mint("o2b-corpus-probe-");
  const vault = join(root, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  writeFileSync(join(root, "config.yaml"), `vault: ${vault}\n`);
  config = makeConfig({
    vault,
    dbPath: join(root, "index.sqlite"),
    configPath: join(root, "config.yaml"),
  });
  opened = 0;
  closed = 0;
});
afterEach(() => {
  // The runner keeps a module mock past the file: the real module goes back in its place.
  mock.module(POLICY_DOOR, () => real);
  mock.restore();
});

/** Count the opens and closes of the door's handle, and pass its rule policy through `change`. */
function watchHandle(change: (policy: RulePolicy) => RulePolicy = (policy) => policy): void {
  mock.module(POLICY_DOOR, () => ({
    ...real,
    openPolicy: (context: Parameters<Door["openPolicy"]>[0]): PolicyHandle => {
      const handle = real.openPolicy(context);
      opened += 1;
      return {
        ...handle,
        rulePolicy: async () => change(await handle.rulePolicy()),
        close: () => {
          closed += 1;
          handle.close();
        },
      };
    },
  }));
}

const probe = () => probeRetrievalCorpus(() => config, TRANSPORT_REACH.local);

describe("the policy handle of the corpus probe", () => {
  test("is closed once after a probe that answers", async () => {
    watchHandle();
    const verdict = await probe();
    expect(verdict).toMatchObject({ unknown_reason: NEGATIVE_RECALL_UNKNOWN_REASON.indexAbsent });
    expect([opened, closed]).toEqual([1, 1]);
  });

  test("is closed once when a read fails, and the failure stays an unknown corpus", async () => {
    watchHandle((policy) => ({
      ...policy,
      loadNotesConfigSafe: () => {
        throw new TypeError("a read that failed");
      },
    }));
    const verdict = await probe();
    expect(verdict).toMatchObject({
      unknown_reason: NEGATIVE_RECALL_UNKNOWN_REASON.coverageUnavailable,
    });
    expect([opened, closed]).toEqual([1, 1]);
  });

  test("a value without an operation the roots read fails by name", async () => {
    watchHandle((policy) => {
      const { loadNotesConfigSafe: _absent, ...rest } = policy;
      return rest as RulePolicy;
    });
    await expect(probe()).rejects.toThrow(
      new TypeError(
        "probeRetrievalCorpus requires the policy operation loadNotesConfigSafe from the caller",
      ),
    );
    expect([opened, closed]).toEqual([1, 1]);
  });
});
