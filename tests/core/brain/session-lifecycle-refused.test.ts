/**
 * A signal the session capture cannot write (`session-lifecycle.ts`): with
 * a caller that counts refused writes (the capture hook's
 * `onWriteRefused`), a marker's or a fact's refused signal write is handed
 * to it, the signal is not counted as created, and the capture goes on to
 * the rest of the event instead of throwing out of it. The refusal here is
 * a held device clock lock in a process whose shared lock wait budget is
 * spent, as in a hook whose budget a busy lock used up.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { captureSessionLifecycleEvent } from "../../../src/core/brain/session-lifecycle.ts";
import { armLockWaitAllowance } from "../../../src/core/lock-wait-allowance.ts";
import { clockFilePath } from "../../../src/core/store/clock-store.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { switchDevice } from "./store-only/fixtures.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { stampReads, searchOperations } from "../../helpers/search-ports.ts";

let env: StoreEnv | undefined;
const undo: Array<() => void> = [];

afterEach(() => {
  for (const step of undo.splice(0).toReversed()) step();
  env?.cleanup();
  env = undefined;
});

describe("a refused signal write during the session capture", () => {
  test("is handed to the caller, not counted as created, and the capture goes on", async () => {
    const e = (env = makeStoreEnv("o2b-lifecycle-refused-"));
    switchDevice(e.storeRoot);
    const clock = clockFilePath(
      openStore({ root: e.storeRoot, device: "dev-a" }).deviceStateDir,
      "dev-a",
    );
    mkdirSync(dirname(clock), { recursive: true });
    undo.push(
      acquireDirLock(clock, {
        staleMs: STORE_LOCK_STALE_MS,
        budgetMs: 0,
        label: "store lock",
        remedy: "-",
      }),
    );
    undo.push(armLockWaitAllowance(0));
    const refused: unknown[] = [];
    const result = await captureSessionLifecycleEvent(
      e.vault,
      {
        hook_event_name: "UserPromptSubmit",
        session_id: "refused-session",
        prompt:
          "see https://example.com/some/page\n@o2b feedback positive topic=held principle=refused-marker-write",
      },
      {
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath: defaultConfigPath(),
        env: process.env,
        agent: "tester",
        onWriteRefused: (err) => refused.push(err),
      },
    );
    expect(result.event).toBe("UserPromptSubmit");
    expect(result.signals_created).toBe(0);
    expect(result.facts_extracted).toBe(0);
    // The marker's signal and the fact's signal.
    expect(refused.length).toBeGreaterThanOrEqual(2);
    expect(String((refused[0] as Error).message)).toContain("store lock busy");
  });
});
