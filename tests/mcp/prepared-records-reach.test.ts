/**
 * What this machine prepared about a page is judged when it is read from
 * elsewhere: a receipt, a queued trigger or a report written while the page was
 * open says nothing about it once the page is private, and the same holds for
 * a page that was private all along and for one whose mark cannot be read.
 */

import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { emitContextReceipt } from "../../src/core/audit/context-receipts.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../src/core/paths/index.ts";
import { pinHome, tempDirs } from "../helpers/temp-dir.ts";
import {
  ABSENT,
  MARK_KINDS,
  MARKS,
  callTool,
  seedRemoteReaderVault,
  type RemoteReaderVault,
} from "./remote-reader-fixture.ts";

pinHome("o2b-prepared-home-");
setDefaultTimeout(60_000);
const temp = tempDirs();
const { local, remote } = TRANSPORT_REACH;

let at: RemoteReaderVault;
beforeAll(async () => {
  at = await seedRemoteReaderVault(temp("o2b-prepared-"));
});

type Answer = Record<string, unknown>;

/** The structured answer, followed through the preview a long one is cut to. */
async function ask(reach: TransportReach, tool: string, args: Answer): Promise<Answer> {
  const text = await callTool(at, reach, tool, args);
  const reply = JSON.parse(text) as { result?: { structuredContent?: Answer } };
  if (reply.result?.structuredContent === undefined) throw new Error(`${tool}: ${text}`);
  const answer = reply.result.structuredContent;
  if (answer["preview_truncated"] !== true) return answer;
  const full = await ask(reach, "brain_artifact_get", { artifact_id: answer["artifact_id"] });
  return JSON.parse(String(full["content"])) as Answer;
}

const marked = (answer: unknown): ReadonlyArray<string> =>
  MARK_KINDS.filter((kind) => JSON.stringify(answer).includes(MARKS[kind]));

/** Ask both ways: all three pages are met here, none of them is named elsewhere. */
async function onlyHere(tool: string, args: Answer): Promise<Answer> {
  const elsewhere = await ask(remote, tool, args);
  expect(marked(elsewhere), `${tool} ${JSON.stringify(args)}`).toEqual([]);
  expect(marked(await ask(local, tool, args)), `${tool} at local reach`).toEqual([...MARK_KINDS]);
  return elsewhere;
}

describe("receipts of a pack", () => {
  for (const which of ["pack", "preCompress"] as const) {
    test(`show leaves out the items of a withheld page (${which})`, async () => {
      const shown = await onlyHere("brain_context_receipts", {
        operation: "show",
        id: at.prepared[which],
      });
      const payload = shown["payload"] as Answer;
      const items = payload["items"] as ReadonlyArray<{ id: string; original_rank: number }>;
      // The readable items stay, counted and numbered as if they were all.
      expect(items.map((item) => item.id)).toContain("pref-shared");
      expect(payload["item_count"]).toBe(items.length);
      expect(items.map((item) => item.original_rank)).toEqual(items.map((_, i) => i + 1));
      // What measured the text of the withheld pages too has left with them.
      for (const field of ["final_text_hash", "final_text_chars", "budget", "skipped_count"]) {
        expect(payload, field).not.toHaveProperty(field);
      }
    });
  }

  test("the summary counts none of them", async () => {
    const summary = await onlyHere("brain_context_receipts", { operation: "summary" });
    expect(JSON.stringify(summary)).toContain("pref-shared");
  });

  test("an item is judged by its path, its id and the pages it rests on", async () => {
    const shared = "Brain/preferences/pref-shared.md";
    const { id } = emitContextReceipt(at.vault, {
      options: { host: "test", trigger: "context_pack", createdAt: "2026-07-01T00:00:00.000Z" },
      items: [
        { id: "by-path", path: `notes/${MARKS.reserved}.md`, text: "one" },
        { id: `pref-${MARKS.unclear}`, text: "two" },
        {
          id: "pref-shared",
          path: shared,
          text: "three",
          evidenceRefs: [`[[${MARKS.reservedLater}]]`, "[[pref-shared]]"],
          dedupedFrom: `pref-${MARKS.reservedLater}`,
        },
      ],
      finalText: "one two three",
    });
    const shown = await onlyHere("brain_context_receipts", { operation: "show", id });
    const { items } = shown["payload"] as { items: ReadonlyArray<Answer> };
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: "pref-shared",
      path: shared,
      original_rank: 1,
      evidence_refs: ["[[pref-shared]]"],
    });
    expect(items[0]).not.toHaveProperty("deduped_from");

    // A claim made with this pack unfolds it by the same rule.
    const names = ["Alice Mason", "Project Atlas"];
    await ask(local, "brain_intake_entities", {
      entities: names.map((name) => ({ category: "projects", name })),
      source: "notes/shared.md",
    });
    await ask(local, "brain_truth", {
      operation: "state",
      claims: [{ subject: names[0], relation: "extends", object: names[1] }],
      text: "Alice Mason said the plan refines Project Atlas scope.",
      source: "[[notes/shared.md]]",
      sample_id: id,
    });
    const events = await ask(remote, "brain_truth", { operation: "events", limit: 500 });
    expect(JSON.stringify(events)).toContain(id);
    expect(marked(events)).toEqual([]);
  });

  test("an outcome does not confirm the figures of a pack that held one", async () => {
    const { payload } = (await ask(local, "brain_context_receipts", {
      operation: "show",
      id: at.prepared.pack,
    })) as { payload: Answer };
    const post = {
      operation: "post",
      sample_id: at.prepared.pack,
      first_pass_success: true,
      evidence_claim: {
        item_count: payload["item_count"],
        final_text_hash: payload["final_text_hash"],
      },
    };
    const verdict = async (reach: TransportReach): Promise<unknown> =>
      ((await ask(reach, "brain_context_pack_outcome", post))["evidence"] as Answer)["verdict"];
    expect(await verdict(remote)).not.toBe("match");
    expect(await verdict(local)).toBe("match");
  });
});

describe("a page that goes by another id than its file name", () => {
  test("is not told by the agent queries", async () => {
    await onlyHere("brain_agent_query", { kind: "preference" });
    await onlyHere("brain_agent_query", { kind: "signal" });
    await onlyHere("brain_agent_diff", { mode: "browse" });
    // The page a contribution was read from is asked about and not told.
    for (const kind of ["preference", "signal"]) {
      const answer = await ask(local, "brain_agent_query", { kind });
      expect(JSON.stringify(answer)).not.toContain("readFrom");
    }
  });

  test("is not told by a trigger queued here", async () => {
    await ask(local, "brain_trigger", { operation: "scan" });
    await onlyHere("brain_trigger", { operation: "list" });
  });
});

describe("the links of an open page", () => {
  const OPEN = "Brain/preferences/pref-hub.md";
  const BODY = [
    `Wiki [[pref-${MARKS.reserved}|its label]], ![[${MARKS.unclear}]].`,
    `Markdown [its label](../../notes/${MARKS.reservedLater}.md) and [a](<../../notes/${MARKS.reserved}.md>).`,
    `Defined [a][d]. Gone [[pref-nowhere]]. Kept [[pref-shared]] and [web](https://example.org/a_(b)).`,
    "",
    `[d]: ../../notes/${MARKS.unclear}.md`,
  ].join("\n");
  const packs: ReadonlyArray<readonly [string, Answer]> = [
    ["brain_context_pack", { max_tokens: 20_000 }],
    ["brain_anticipatory_context", { session_id: "sess-2" }],
  ];

  test.each(packs)("%s names no withheld page through them", async (tool, args) => {
    writeFileSync(
      join(at.vault, OPEN),
      `---\nid: pref-hub\ntopic: "hub [[${MARKS.reservedLater}]]"\nprinciple: "See [[pref-${MARKS.reserved}]]"\n_evidenced_by: ["[[${MARKS.unclear}]]", "[[pref-shared]]"]\ntier: core\ncreated_at: 2026-05-01T00:00:00Z\n---\n\n${BODY}\n`,
    );
    const items = async (reach: TransportReach) =>
      (await ask(reach, tool, args))["items"] as ReadonlyArray<Answer>;
    const elsewhere = await items(remote);
    expect(marked(elsewhere)).toEqual([]);
    const hub = elsewhere.find((item) => item["id"] === "pref-hub")!;
    const text = JSON.stringify(hub);
    // One word stands for each, for a page that is nowhere too, and no label stays.
    expect(text).not.toContain("its label");
    expect(text).not.toContain("pref-nowhere");
    expect(text).toContain("(link withheld)");
    expect(text).toContain("[[pref-shared]]");
    expect(text).toContain("[web](https://example.org/a_(b))");
    const here = (await items(local)).find((item) => item["id"] === "pref-hub")!;
    expect(marked(here)).toEqual([...MARK_KINDS]);
    if ("evidence_refs" in here) expect(hub["evidence_refs"]).toEqual(["[[pref-shared]]"]);
    // The estimate is of the text that was handed over.
    expect(Number(hub["tokens"])).toBeLessThan(Number(here["tokens"]));
  });

  test("a query finds nothing by the name of a page behind a link", async () => {
    const named = "zzquerynamezz";
    for (const [id, topic] of [
      ["pref-asked", `asked [[${named}]]`],
      ["pref-other", "other words"],
    ] as const) {
      writeFileSync(
        join(at.vault, "Brain", "preferences", `${id}.md`),
        `---\nid: ${id}\ntopic: "${topic}"\nprinciple: Same words\ntier: core\ncreated_at: 2026-05-01T00:00:00Z\n---\n`,
      );
    }
    const order = async (reach: TransportReach, query: string): Promise<ReadonlyArray<unknown>> => {
      const pack = await ask(reach, "brain_context_pack", { max_tokens: 20_000, query });
      return (pack["items"] as ReadonlyArray<Answer>).map((item) => item["id"]);
    };
    const nowhere = "zzquerywordzz";
    expect(await order(remote, named)).toEqual(await order(remote, nowhere));
    expect(await order(local, named)).not.toEqual(await order(local, nowhere));
  });

  test("the list of links without a page keeps only those that lead nowhere", async () => {
    const list = await onlyHere("brain_scaffold_stub", { action: "list", limit: 500 });
    expect(JSON.stringify(list)).toContain(ABSENT[0]!);
  });
});
