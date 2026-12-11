/**
 * Two decisions as the release before decision events carried a title
 * wrote them (in a linked project directory named in a non-Latin script,
 * `θέμα-τέσσερα`): the legacy decision pages and log lines byte for byte
 * as that build writes them, and the store records its dual write kept
 * beside them on an unswitched machine. The events name only the page and
 * the option chosen; the pages hold the titles, one of them with no Latin
 * letter at all and so stored under the hashed fallback slug that release
 * gave such a title.
 */
import { appendRecord } from "../../../../src/core/store/appender.ts";
import { logEventRecord } from "../../../../src/core/store/dual-write-records.ts";
import { laneEntryRecord } from "../../../../src/core/store/lane-records.ts";
import type { StoreHandle } from "../../../../src/core/store/store-open.ts";

export const OLD_PROJECT = "θέμα-τέσσερα";

export interface OldDecision {
  readonly slug: string;
  readonly title: string;
  readonly chosen: string;
  readonly timestamp: string;
}

export const OLD_DECISIONS: ReadonlyArray<OldDecision> = [
  {
    slug: "release-format-t4",
    title: "Θέμα-τέσσερα release format t4",
    chosen: "μία σελίδα",
    timestamp: "2026-11-21T09:00:00Z",
  },
  {
    slug: "unnamed-21ca2fef",
    title: "Μορφή σημειώσεων έκδοσης",
    chosen: "πίνακας",
    timestamp: "2026-11-21T09:05:00Z",
  },
];

/** The page fields that release wrote, in its order. */
function pageFields(d: OldDecision, assumption: string): Record<string, string> {
  return {
    type: "decision",
    id: `decision-${d.slug}`,
    title: d.title,
    chosen: d.chosen,
    assumption,
    review_date: "2027-01-01",
    outcome: "",
    created_at: d.timestamp,
    agent: "t4",
  };
}

const ASSUMPTIONS = ["a", "b"] as const;

/** `Brain/decisions/decision-<slug>.md` as that release wrote it. */
function legacyPage(d: OldDecision, assumption: string): string {
  return [
    "---",
    "type: decision",
    `id: decision-${d.slug}`,
    `title: ${JSON.stringify(d.title)}`,
    `chosen: ${JSON.stringify(d.chosen)}`,
    `assumption: ${JSON.stringify(assumption)}`,
    "review_date: 2027-01-01",
    'outcome: ""',
    `created_at: ${d.timestamp}`,
    'agent: "t4"',
    "---",
    "",
    "",
    "",
  ].join("\n");
}

/** The event payload that release logged: no `title`. */
function eventPayload(d: OldDecision): Record<string, string> {
  return {
    decision: `[[decision-${d.slug}]]`,
    chosen: d.chosen,
    review_date: "2027-01-01",
    obligation: d.slug === "unnamed-21ca2fef" ? "review-decision" : `review-decision-${d.slug}`,
    agent: "t4",
    project: OLD_PROJECT,
    origin_channel: "unset",
  };
}

/**
 * That release's log of the day, line for line: each `decision-record`
 * with the change receipt it chained after it.
 */
const LEGACY_LOG_LINES = [
  '{"ts":"2026-11-21T09:00:00Z","kind":"decision-record","payload":{"decision":"[[decision-release-format-t4]]","chosen":"μία σελίδα","review_date":"2027-01-01","obligation":"review-decision-release-format-t4","agent":"t4","project":"θέμα-τέσσερα","origin_channel":"unset"},"prev":null,"h":"69b1c930d19ccbea5f99866b74e498e5a89e583ae4e2e67f1a5175be6acf2ed7"}',
  '{"ts":"2026-11-21T09:00:00Z","kind":"decision-change-receipt","payload":{"subject":"[[decision-release-format-t4]]","reason_code":"decision-record","idempotency_key":"b4ba010cc2fc2e3b0faa39d44c4e3c579a758eeb43b9258db1afb4831dd14b19","agent":"t4","origin_channel":"unset"},"prev":"69b1c930d19ccbea5f99866b74e498e5a89e583ae4e2e67f1a5175be6acf2ed7","h":"11bfb8c76547fc0b41fe97b5ab0e0dbeb8909fe9965082231f455cfa2050e5aa"}',
  '{"ts":"2026-11-21T09:05:00Z","kind":"decision-record","payload":{"decision":"[[decision-unnamed-21ca2fef]]","chosen":"πίνακας","review_date":"2027-01-01","obligation":"review-decision","agent":"t4","project":"θέμα-τέσσερα","origin_channel":"unset"},"prev":"11bfb8c76547fc0b41fe97b5ab0e0dbeb8909fe9965082231f455cfa2050e5aa","h":"6623a9b5d8b16fed57a8bb68a573e96b43e605e5dd69cea13bd50bbf3c7922a2"}',
  '{"ts":"2026-11-21T09:05:00Z","kind":"decision-change-receipt","payload":{"subject":"[[decision-unnamed-21ca2fef]]","reason_code":"decision-record","idempotency_key":"316c861038c1b031d95a673a4aa1a7a580138c2c9b8f97c5f91de520f96f07b6","agent":"t4","origin_channel":"unset"},"prev":"6623a9b5d8b16fed57a8bb68a573e96b43e605e5dd69cea13bd50bbf3c7922a2","h":"5d21026212f106a734c6be0415ae06421b06ff7ad303a020361a0994c704ed84"}',
];

/** The device whose legacy log day file holds the two events. */
export const OLD_DEVICE = "dev-old";

/**
 * The legacy files that release wrote for both decisions, by vault-relative
 * path: the two pages and that day's log file of the device that recorded them.
 */
export function oldLegacyFiles(): Record<string, string> {
  return {
    [`Brain/decisions/decision-${OLD_DECISIONS[0]!.slug}.md`]: legacyPage(OLD_DECISIONS[0]!, "a"),
    [`Brain/decisions/decision-${OLD_DECISIONS[1]!.slug}.md`]: legacyPage(OLD_DECISIONS[1]!, "b"),
    [`Brain/log/2026-11-21.${OLD_DEVICE}.jsonl`]: `${LEGACY_LOG_LINES.join("\n")}\n`,
  };
}

/** The records that release's dual write appended on an unswitched machine. */
export function appendOldDualWrites(store: StoreHandle): void {
  OLD_DECISIONS.forEach((d, i) => {
    for (const record of [
      laneEntryRecord({
        lane: "decisions",
        entry: `decision-${d.slug}`,
        fields: pageFields(d, ASSUMPTIONS[i]!),
        text: "",
        authority: "agent",
        agent: "t4",
        private: false,
      }),
      logEventRecord({
        timestamp: d.timestamp,
        eventType: "decision-record",
        body: eventPayload(d),
      }),
    ]) {
      appendRecord(store, {
        partition: "shared",
        stream: record.stream,
        kind: record.kind,
        agent: record.agent ?? "t4",
        scope: record.scope ?? null,
        body: record.body,
      });
    }
  });
}

/** Each decision as every surface must name it: its title with the option chosen. */
export const OLD_DECISION_LINES = OLD_DECISIONS.map((d) => `${d.title}: ${d.chosen}`);
