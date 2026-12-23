/**
 * The status answers below local reach: `second_brain_status`, the
 * `o2b://status` resource, the overdue flag of `brain_context` and the
 * `brain_sources` dashboard. A private record, and a log event that names
 * one, moves no count, no time and no flag; the complete answers of a
 * vault with and without them are the same.
 */

import { afterEach, describe, expect, test } from "bun:test";

import { appendLogEvent } from "../../src/core/brain/log.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../src/core/brain/types.ts";
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { readResource } from "../../src/mcp/resources.ts";
import {
  notePage,
  type Pages,
  preferencePage,
  type PrivateEntryPair,
  privateEntryPair,
  remoteAnswers,
  signalPage,
  toolAnswer,
} from "../helpers/private-entry-pair.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { maskVolatile, type ReachLogFixture } from "../helpers/reach-log-fixture.ts";

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
let pair: PrivateEntryPair | null = null;

afterEach(() => {
  pair?.remove();
  pair = null;
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
});

const reserved = true;
const old = "2026-01-01T00:00:00Z";

const SHARED: Pages = {
  "Brain/inbox/sig-2026-01-01-a.md": signalPage("sig-2026-01-01-a", { createdAt: old }),
  "Brain/preferences/pref-aa.md": preferencePage("pref-aa"),
};

const PAGES: Readonly<Record<string, Pages>> = {
  "a private signal": {
    "Brain/inbox/sig-2026-01-01-hidden.md": signalPage("sig-2026-01-01-hidden", {
      reserved,
      createdAt: old,
      topic: "reserved-topic",
    }),
  },
  "a private processed signal": {
    "Brain/inbox/processed/sig-2026-01-01-hidden.md": signalPage("sig-2026-01-01-hidden", {
      reserved,
      createdAt: old,
      topic: "reserved-topic",
    }),
  },
  "a private preference": {
    "Brain/preferences/pref-hidden.md": preferencePage("pref-hidden", { reserved }),
  },
  "a private note alone in its folder": {
    "Plans/hidden/note.md": notePage("Text.", { reserved }),
  },
};

const statusResource = async (fixture: ReachLogFixture, local = false): Promise<string> => {
  const { text } = await readResource(
    {
      vault: fixture.vault,
      configPath: fixture.configPath,
      policy: testRulePolicy,
      ...(local ? { reach: TRANSPORT_REACH.local } : {}),
    },
    "o2b://status",
  );
  return maskVolatile(fixture, text);
};

describe("status answers below local reach", () => {
  for (const [title, pages] of Object.entries(PAGES)) {
    test(`${title} moves no status count`, async () => {
      pair = privateEntryPair(SHARED, pages);
      const tool = await remoteAnswers(pair, "second_brain_status");
      expect(tool.withEntry).toBe(tool.withoutEntry);
      expect(await statusResource(pair.withEntry)).toBe(await statusResource(pair.withoutEntry));
      // The operator's own answer counts it.
      expect(await toolAnswer(pair.withEntry, "second_brain_status", {}, true)).not.toBe(
        await toolAnswer(pair.withoutEntry, "second_brain_status", {}, true),
      );
    });
  }

  test("private signals add no source, topic or total to the sources dashboard", async () => {
    pair = privateEntryPair(SHARED, {
      ...PAGES["a private signal"],
      ...PAGES["a private processed signal"],
    });
    const remote = await remoteAnswers(pair, "brain_sources");
    expect(remote.withEntry).toBe(remote.withoutEntry);
    expect(remote.withEntry).toContain('"total_active":1');
    expect(await toolAnswer(pair.withEntry, "brain_sources", {}, true)).toContain(
      '"total_active":2',
    );
  });

  test("a log day the caller may read something of stays a file of the vault", async () => {
    pair = privateEntryPair(SHARED, PAGES["a private preference"]!);
    const files = async (): Promise<number> =>
      (
        JSON.parse(await toolAnswer(pair!.withEntry, "second_brain_status", {}, false)) as {
          vault: { included: { files: number } };
        }
      ).vault.included.files;
    const log = (preference: string): unknown =>
      appendLogEvent(pair!.withEntry.vault, {
        timestamp: "2026-02-03T10:00:00.000Z",
        eventType: BRAIN_LOG_EVENT_KIND.applyEvidence,
        body: { preference, artifact: "[[pref-aa]]", agent: "tester", result: "applied" },
      });
    const before = await files();
    log("[[pref-hidden]]");
    expect(await files()).toBe(before);
    log("[[pref-aa]]");
    expect(await files()).toBeGreaterThan(before);
  });

  test("evidence for a private preference moves no log day, time or debt", async () => {
    pair = privateEntryPair(SHARED, PAGES["a private preference"]!);
    // Newer than every shared event, on days of its own.
    for (const day of [1, 2]) {
      appendLogEvent(pair.withEntry.vault, {
        timestamp: new Date(Date.now() + day * 24 * 60 * 60 * 1000).toISOString(),
        eventType: BRAIN_LOG_EVENT_KIND.applyEvidence,
        body: {
          preference: "[[pref-hidden]]",
          artifact: "[[Notes/x.md]]",
          agent: "tester",
          result: "applied",
        },
      });
    }
    // The scope counts files of the log folder, by the events they hold.
    const tool = await remoteAnswers(pair, "second_brain_status");
    expect(tool.withEntry).toBe(tool.withoutEntry);
    expect(await statusResource(pair.withEntry)).toBe(await statusResource(pair.withoutEntry));
    const brain = async (fixture: ReachLogFixture, local: boolean): Promise<string> =>
      JSON.stringify(
        (
          JSON.parse(await toolAnswer(fixture, "second_brain_status", {}, local)) as {
            brain: unknown;
          }
        ).brain,
      );
    expect(await brain(pair.withEntry, false)).toBe(await brain(pair.withoutEntry, false));
    expect(await brain(pair.withEntry, true)).not.toBe(await brain(pair.withoutEntry, true));
    const context = await remoteAnswers(pair, "brain_context");
    expect(context.withEntry).toBe(context.withoutEntry);
  });
});
