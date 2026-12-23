import { scanBrain } from "../../helpers/dream-operations.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildIntentReview } from "../../../src/core/brain/intent-review.ts";
import { createWindowContext } from "../../../src/core/dream/replay/window.ts";
import { writeSignal } from "../../../src/core/rules/signal.ts";
import { buildReachLogFixture } from "../../helpers/reach-log-fixture.ts";

const bases: string[] = [];

afterEach(() => {
  for (const base of bases.splice(0)) rmSync(base, { recursive: true, force: true });
});

describe("dream window intent review", () => {
  test("keeps readable signals when using the scanned window", () => {
    const base = join(tmpdir(), `o2b-window-intent-${crypto.randomUUID()}`);
    bases.push(base);
    const fixture = buildReachLogFixture(base, false);
    const day = new Date().toISOString().slice(0, 10);
    writeSignal(
      fixture.vault,
      {
        topic: "readable-topic",
        signal: "positive",
        agent: "test",
        principle: "Prefer readable topic.",
        created_at: `${day}T00:00:00Z`,
        date: day,
        slug: "readable-topic",
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    );

    const window = createWindowContext(new Date(), scanBrain(fixture.vault));
    const report = buildIntentReview(
      fixture.vault,
      {
        now: window.instant,
        signals: window.signals.signals,
        readable: (path) => path.startsWith("Brain/inbox/"),
      },
      defaultConfigPath(),
    );

    expect(report.reviews.map((review) => review.topic)).toEqual(["readable-topic"]);
  });
});
