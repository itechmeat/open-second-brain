/**
 * The session-start receipt of a delivery cut inside the board's content
 * while quiet questions are present (change task-board, design L4.11;
 * review of WP13, ruling 8): whatever the host's ceiling cut through, the
 * ready titles block or the quiet part of the notices, the receipt is
 * taken over the text without either, so two boards whose titles differ
 * give the same receipt and none names a title or a card.
 *
 * The hook's own runs: `tests/hooks/active-inject-board-quiet.test.ts`.
 */
import { describe, expect, test } from "bun:test";

import { BLOCK_SEPARATOR, SOURCE_SESSION_NOTICES } from "../../hooks/lib/active-context.ts";
import { receiptWithoutBoard } from "../../hooks/lib/board-receipt.ts";
import { boardPayloadParts } from "../../hooks/lib/board-session.ts";
import type { InjectionMeter } from "../../hooks/lib/standing-block.ts";
import type { QuietQuestion } from "../../src/core/board/dream-step.ts";
import { BOARD_READY_HEADING, BOARD_READY_ORIGIN } from "../../src/core/board/session-block.ts";
import { QUIET_NOTICE_HEAD, withQuietQuestions } from "../../src/core/delivery/digest-brief.ts";

/** In every title: never in a receipt. */
const MARKER = "zqreceiptmarkerzq";

const STANDING = "## Operator standing rules\n\n- Keep changes small";
const MEMORY = "# Active Brain Preferences\n\n- Prefer the stable reader";
const DIGEST = "Dream digest: New 1, confirmed 0, retired 0\n- Keep the release notes short";

const question = (identity: string, title: string): QuietQuestion => ({
  identity,
  title,
  keep: `o2b brain board ack ${identity}`,
  defer: `o2b brain board defer ${identity} --until 2026-12-01`,
  close: `o2b brain board close ${identity} --reason cancelled`,
});

/** One payload whose ready title and quiet title are `ready` and `quiet`, with a dream digest pending. */
function payload(ready: string, quiet: string) {
  const block = [
    BOARD_READY_HEADING,
    `<untrusted_source origin="${BOARD_READY_ORIGIN}">`,
    `- ${ready}`,
    "</untrusted_source>",
  ].join("\n");
  const digest = withQuietQuestions(
    { key: "run-1", text: `${DIGEST}\nfull: o2b brain digest` },
    [question("c-0000000a", quiet)],
    "store-1",
  );
  const notices = `Runtime notices:\n- [info] ${digest.text}`;
  const parts = boardPayloadParts({
    boardBlock: block,
    digestBlock: notices,
    noteOnlyBlock: "",
    digest,
  });
  const context = [STANDING, block, notices, MEMORY].join(BLOCK_SEPARATOR);
  const meter = {
    sources: [
      { name: "standing-rules", text: STANDING },
      { name: BOARD_READY_ORIGIN, text: block },
      { name: SOURCE_SESSION_NOTICES, text: notices },
      { name: "active-body", text: MEMORY },
    ],
  } as unknown as InjectionMeter;
  return { block, notices, parts, context, meter };
}

/** The receipt of the delivery of `p` cut to its first `chars` characters. */
function receiptCutAt(p: ReturnType<typeof payload>, chars: number) {
  return receiptWithoutBoard(
    { context: p.context.slice(0, chars), meter: p.meter, reground: null },
    p.parts,
  );
}

describe("a delivery cut inside the board's content, quiet questions present (review of WP13, ruling 8)", () => {
  test("cut inside the ready titles block: the receipt holds the text before the block, the block's entry is empty, the notices entry holds no question, and two boards give the same receipt", () => {
    const one = payload(`Ready ${MARKER} Alpha`, `Quiet ${MARKER} Alpha`);
    const two = payload(`Ready ${MARKER} Gamma and a longer tail`, `Quiet ${MARKER} Gamma`);
    const receipts = [one, two].map((p) =>
      receiptCutAt(p, p.context.indexOf(p.block) + BOARD_READY_HEADING.length + 20),
    );
    expect(receipts[0]!.context).toBe(STANDING);
    expect(JSON.stringify(receipts[0])).toBe(JSON.stringify(receipts[1]));
    const sources = receipts[0]!.meter.sources as unknown as Array<{ name: string; text: string }>;
    expect(sources.find((s) => s.name === BOARD_READY_ORIGIN)?.text).toBe("");
    expect(sources.find((s) => s.name === SOURCE_SESSION_NOTICES)?.text).toBe(
      `Runtime notices:\n- [info] ${DIGEST}\nfull: o2b brain digest`,
    );
    for (const r of receipts) {
      const all = JSON.stringify(r);
      for (const absent of [MARKER, "Alpha", "Gamma", "c-0000000a"]) {
        expect(all).not.toContain(absent);
      }
    }
  });

  test("cut inside the quiet part of the notices: the receipt keeps the text up to the quiet head and nothing after it, and two boards give the same receipt", () => {
    const one = payload(`Ready ${MARKER} Alpha`, `Quiet ${MARKER} Alpha`);
    const two = payload(`Ready ${MARKER} Gamma`, `Quiet ${MARKER} Gamma and a longer tail`);
    const receipts = [one, two].map((p) => {
      const head = p.context.indexOf(QUIET_NOTICE_HEAD);
      return receiptCutAt(p, head + QUIET_NOTICE_HEAD.length + 60);
    });
    expect(receipts[0]!.context).toBe(
      [STANDING, `Runtime notices:\n- [info] ${DIGEST}\n`].join(BLOCK_SEPARATOR),
    );
    expect(JSON.stringify(receipts[0])).toBe(JSON.stringify(receipts[1]));
    for (const r of receipts) {
      const all = JSON.stringify(r);
      for (const absent of [MARKER, "Alpha", "Gamma", "c-0000000a"]) {
        expect(all).not.toContain(absent);
      }
    }
  });
});
