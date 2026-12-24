/**
 * Two decisions as the release before decision events carried a title
 * wrote them (in a linked project directory named in two words of cased
 * letters outside the Latin script): the legacy decision pages and log
 * lines byte for byte as that build writes them, and the store records its
 * dual write kept beside them on an unswitched machine. The events name
 * only the page and the option chosen; the pages hold the titles, one of
 * them with no Latin letter at all and so stored under the hashed fallback
 * slug that release gave such a title.
 *
 * The words are built from Unicode properties (lowercase forms of cased
 * letters outside the Latin script), so the slug, the chain hashes and the
 * receipt keys below are pinned values computed once over them.
 */
import { appendRecord } from "../../../../src/core/store/appender.ts";
import { logEventRecord } from "../../../../src/core/store/dual-write-records.ts";
import { laneEntryRecord } from "../../../../src/core/store/lane-records.ts";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import { capitalised, wordsOutsideLatin } from "../../../helpers/unicode-samples.ts";

const [PROJECT_ONE, PROJECT_TWO, TITLE_ONE, TITLE_TWO, TITLE_THREE, OPTION_ONE, OPTION_TWO, TABLE] =
  wordsOutsideLatin(8, 5, "lower") as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];

export const OLD_PROJECT = `${PROJECT_ONE}-${PROJECT_TWO}`;

/** The hashed fallback slug that release gave the second title, which has no Latin letter. */
const UNNAMED_SLUG = "unnamed-74846465";

export interface OldDecision {
  readonly slug: string;
  readonly title: string;
  readonly chosen: string;
  readonly timestamp: string;
}

export const OLD_DECISIONS: ReadonlyArray<OldDecision> = [
  {
    slug: "release-format-t4",
    title: `${capitalised(PROJECT_ONE)}-${PROJECT_TWO} release format t4`,
    chosen: `${OPTION_ONE} ${OPTION_TWO}`,
    timestamp: "2026-11-21T09:00:00Z",
  },
  {
    slug: UNNAMED_SLUG,
    title: `${capitalised(TITLE_ONE)} ${TITLE_TWO} ${TITLE_THREE}`,
    chosen: TABLE,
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
    obligation: d.slug === UNNAMED_SLUG ? "review-decision" : `review-decision-${d.slug}`,
    agent: "t4",
    project: OLD_PROJECT,
    origin_channel: "unset",
  };
}

/**
 * The chain hashes (`h`, sha256 over each line's link and projection) and
 * the change receipts' idempotency keys that release wrote for the two
 * decisions, in log order.
 */
const CHAIN = [
  {
    record: "867f7cb04d63be4697c5ba000721dcd7e13fcd17a05a5a9de399d504ce62fe00",
    key: "28716a3fe4722fd09ea61410c296e9cc0e5dd4b2fa87b475dc5b445924212d3d",
    receipt: "15764fe1164ad628fdc9e01a841fd4a1f43f5e5cbf13c0b97eae78ef3d8a361c",
  },
  {
    record: "b62b78f2c661d425cc2655b317b602744d4bcb8180ea4b9269e2b9f84f59eb5a",
    key: "af832a7ccc9f014aabc687db893d196f79f5534c89588256aeadd2258bef1bdf",
    receipt: "40291f36224ad343798ef40bf314a531db87654b8db25b8846f78c0138d79e87",
  },
] as const;

/**
 * That release's log of the day, line for line: each `decision-record`
 * with the change receipt it chained after it.
 */
const LEGACY_LOG_LINES = OLD_DECISIONS.flatMap((d, i) => {
  const chain = CHAIN[i]!;
  const prev = i === 0 ? null : CHAIN[i - 1]!.receipt;
  return [
    JSON.stringify({
      ts: d.timestamp,
      kind: "decision-record",
      payload: eventPayload(d),
      prev,
      h: chain.record,
    }),
    JSON.stringify({
      ts: d.timestamp,
      kind: "decision-change-receipt",
      payload: {
        subject: `[[decision-${d.slug}]]`,
        reason_code: "decision-record",
        idempotency_key: chain.key,
        agent: "t4",
        origin_channel: "unset",
      },
      prev: chain.record,
      h: chain.receipt,
    }),
  ];
});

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
