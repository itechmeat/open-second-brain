/**
 * The snapshot export (task-board WP5, task 5.5; design D9.7, L1, L3, D26
 * `exportSlice`; spec board-views "A snapshot export").
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript-api";

import type { BoardActionAnswer } from "../../../src/core/board/actions.ts";
import { EXPORT_NOTE, exportSlice } from "../../../src/core/board/export.ts";
import { addPledge } from "../../../src/core/commitments/pledges.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { appendStoreRecords } from "../../../src/core/store/dual-write.ts";
import * as streamRead from "../../../src/core/store/read/stream-read.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { dayFromToday, humanContext, ok, run } from "./fixtures/actions.ts";
import { card, SOURCE_REL, writeSource } from "./fixtures/projection.ts";

const REPO = join(import.meta.dir, "..", "..", "..");

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string): StoreEnv {
  env = makeStoreEnv(prefix);
  writeSource(env.vault);
  return env;
}

/** An RFC 4180 reader: quoted fields, doubled quotes, line breaks inside quotes, CRLF rows. */
function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" && text[i + 1] === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += 1;
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const content = (answer: BoardActionAnswer): string =>
  String((answer.answer as { content: string }).content);

describe("export", () => {
  test("text, JSON and CSV of a slice come from the same answer, and say they hold this machine's private cards", () => {
    const e = setup("o2b-export-formats-");
    const a = card(e.vault, "Pay the bill", { due: dayFromToday(-1) });
    const b = card(e.vault, "File the taxes", { due: dayFromToday(-1) });
    const context = humanContext();
    const shown = ok(e.vault, { action: "show", slice: "stuck" }, context);
    const ids = (shown.answer as { items: Array<{ identity: string }> }).items.map(
      (i) => i.identity,
    );
    expect(ids.toSorted()).toEqual([a, b].toSorted());
    for (const format of ["text", "json", "csv"] as const) {
      const answer = ok(e.vault, { action: "export", slice: "stuck", format }, context);
      expect(answer.answer).toMatchObject({ format, note: EXPORT_NOTE, count: 2 });
      expect(answer.text).toContain(EXPORT_NOTE);
      for (const id of ids) expect(content(answer)).toContain(id);
    }
    expect(EXPORT_NOTE).toContain("private");
    const json = JSON.parse(
      content(ok(e.vault, { action: "export", slice: "stuck", format: "json" }, context)),
    );
    expect(json.items.map((i: { identity: string }) => i.identity)).toEqual(ids);
    // Both are due that day: each carries the collision note.
    expect(json.items[0].conflict.note).toBe("also due that day");
  });

  test("CSV: fixed columns; a title with a comma, a quote and a line break reads back unchanged", () => {
    const title = 'a, "b"\nc';
    const csv = exportSlice(
      {
        computedAt: "2026-11-27T00:00:00.000Z",
        items: [
          {
            identity: "c-0000abcd",
            kind: "card",
            title,
            column: "todo",
            project: null,
            topic: null,
            due: null,
            overdue: false,
            waitingFor: null,
            waitingOn: null,
            debtor: "user",
            marks: [],
            claims: [],
            conflict: null,
          },
        ],
      },
      "csv",
    ).content;
    const rows = readCsv(csv);
    expect(rows[0]).toEqual([
      "identity",
      "kind",
      "column",
      "title",
      "project",
      "topic",
      "due",
      "overdue",
      "waiting_for",
      "waiting_on",
      "debtor",
      "marks",
      "claims",
      "conflict",
    ]);
    expect(rows[1]![3]).toBe(title);
    expect(rows.length).toBe(2);
    // Every field is quoted.
    expect(csv.split("\r\n")[0]!.startsWith('"identity","kind"')).toBe(true);
  });

  test("CSV: a cell that begins with =, +, - or @ is prefixed with a quote; JSON keeps the text (review of WP3 and WP5, finding 3)", () => {
    const formulas = ['=HYPERLINK("http://x","Pay")', "+1+2", "-3+4", "@SUM(A1)"];
    const plain = ["a=b", " =spaced", "Pay the bill"];
    const item = (title: string, i: number) => ({
      identity: `c-0000abc${i}`,
      kind: "card",
      title,
      column: "waiting",
      waitingFor: title,
      debtor: "user",
    });
    const answer = { items: [...formulas, ...plain].map(item) };
    const rows = readCsv(exportSlice(answer, "csv").content).slice(1);
    const titles = rows.map((row) => row[3]!);
    const waiting = rows.map((row) => row[8]!);
    expect(titles).toEqual([...formulas.map((t) => `'${t}`), ...plain]);
    expect(waiting).toEqual(titles);
    // The reader gets the original text back by stripping the quote before one of the four.
    const strip = (cell: string): string => (/^'[=+\-@]/u.test(cell) ? cell.slice(1) : cell);
    expect(titles.map(strip)).toEqual([...formulas, ...plain]);
    const json = JSON.parse(exportSlice(answer, "json").content) as {
      items: Array<{ title: string }>;
    };
    expect(json.items.map((i) => i.title)).toEqual([...formulas, ...plain]);
  });

  test("the export holds no item of another device's board shard", () => {
    const e = setup("o2b-export-device-");
    const id = card(e.vault, "Pay the bill");
    const slug = addPledge(e.vault, {
      title: "Send the draft",
      due: dayFromToday(2),
      source: SOURCE_REL,
      evidence: ["I will send the draft by Thursday"],
      agent: "a",
    }).slug;
    const context = humanContext();
    const exports = () =>
      (["text", "json", "csv"] as const).map((format) =>
        content(ok(e.vault, { action: "export", format }, context)),
      );
    const before = exports();
    const other = openStore({ root: e.storeRoot, device: "dev-b" });
    const theirs = (kind: string, body: Record<string, unknown>) =>
      appendStoreRecords(
        other,
        [
          {
            stream: "board",
            kind,
            agent: "agent-b",
            body: { ...body, authority: "human" },
            private: true,
          },
        ],
        { vault: null },
      );
    theirs("board-placement", {
      identity: `pledge:${slug}`,
      column: "doing",
      claim: true,
      seen: {},
    });
    theirs("board-done", {
      identity: `pledge:${slug}`,
      actor: "human",
      evidence: "sent",
      seen: {},
    });
    const full = [...exports()];
    void id;
    expect(full).toEqual(before);
  });

  test("inside a withheld scope the export answers local-only before any read", () => {
    const e = setup("o2b-export-local-");
    card(e.vault, "Pay the bill");
    const spy = spyOn(streamRead, "readStreamRecords");
    try {
      const answer = withPrivateWithheld(true, () =>
        run(e.vault, { action: "export", format: "csv" }),
      );
      expect(answer.refusal).toMatchObject({ code: "local-only" });
      expect(answer.answer).toBeNull();
      expect(spy).toHaveBeenCalledTimes(0);
    } finally {
      spy.mockRestore();
    }
  });

  test("census: the request type has no includePrivate", () => {
    const path = join(REPO, "src", "core", "board", "actions.ts");
    const file = ts.createSourceFile(
      path,
      readFileSync(path, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    const properties: string[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isInterfaceDeclaration(node) && node.name.text === "BoardActionRequest") {
        for (const member of node.members) {
          if (member.name !== undefined) properties.push(member.name.getText(file));
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    expect(properties).toContain("format");
    expect(properties.filter((name) => /private/i.test(name))).toEqual([]);
  });
});
