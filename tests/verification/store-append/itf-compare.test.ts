/**
 * The structured comparison of ITF traces (`itf.ts`): a difference in any
 * intermediate state, action, choice or step order fails even when the
 * last state agrees, while the document's line endings, its layout and the
 * non-semantic `#meta` annotations alone never do. A line ending inside a
 * string value is part of the value.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { assertSameTrace, ItfError, NON_SEMANTIC_META, parseItf } from "./itf.ts";
import { TRACES_DIR } from "./traces.ts";

const NAME = "restartStamps-witness.itf.json";
const TEXT = readFileSync(join(TRACES_DIR, NAME), "utf8");

type Doc = { "#meta": Record<string, unknown>; vars: string[]; states: Record<string, unknown>[] };

function doc(): Doc {
  return JSON.parse(TEXT) as Doc;
}

function compare(text: string): void {
  assertSameTrace(parseItf(TEXT, NAME), parseItf(text, "fresh"), NAME);
}

/** The key of the variable whose name ends with `suffix`. */
function key(state: Record<string, unknown>, suffix: string): string {
  const found = Object.keys(state).find((k) => k.endsWith(suffix));
  if (found === undefined) throw new Error(`no variable ${suffix}`);
  return found;
}

describe("two derivations of one trace compare equal", () => {
  test("for the same text", () => {
    expect(() => compare(TEXT)).not.toThrow();
  });

  test("with CRLF line endings, another layout and other non-semantic meta", () => {
    const d = doc();
    d["#meta"] = {
      ...d["#meta"],
      timestamp: 1,
      description: "Created at another time",
      source: "C:\\elsewhere\\model.qnt",
    };
    const text = JSON.stringify(d, null, 2).replaceAll("\n", "\r\n");
    expect(text).not.toBe(TEXT);
    expect(() => compare(text)).not.toThrow();
  });

  test("whose kept copy carries a byte-for-byte different but meaningless meta key", () => {
    for (const name of NON_SEMANTIC_META) {
      const d = doc();
      d["#meta"] = { ...d["#meta"], [name]: "changed" };
      expect(() => compare(JSON.stringify(d))).not.toThrow();
    }
  });
});

describe("a fresh derivation that differs fails", () => {
  test("in an intermediate state, though the last state agrees, naming that state", () => {
    const d = doc();
    const middle = 3;
    const state = d.states[middle]!;
    const env = key(state, "::env");
    state[env] = { ...(state[env] as Record<string, unknown>), wall: { "#bigint": "99" } };
    const last = d.states.at(-1)!;
    expect(JSON.stringify(last)).toBe(JSON.stringify(doc().states.at(-1)));
    expect(() => compare(JSON.stringify(d))).toThrow(new RegExp(`state ${middle} differs`));
  });

  test("in the action taken at a step", () => {
    const d = doc();
    d.states[2]!["mbt::actionTaken"] = "read";
    expect(() => compare(JSON.stringify(d))).toThrow(/state 2 differs at \/mbt::actionTaken/);
  });

  test("in a choice of a step", () => {
    const d = doc();
    const picks = d.states[1]!["mbt::nondetPicks"] as Record<string, unknown>;
    d.states[1]!["mbt::nondetPicks"] = { ...picks, w: { tag: "Some", value: { "#bigint": "2" } } };
    expect(() => compare(JSON.stringify(d))).toThrow(/state 1 differs at \/mbt::nondetPicks/);
  });

  test("in the initial state", () => {
    const d = doc();
    const state = d.states[0]!;
    const env = key(state, "::env");
    state[env] = { ...(state[env] as Record<string, unknown>), epoch: { "#bigint": "1" } };
    expect(() => compare(JSON.stringify(d))).toThrow(/state 0 differs/);
  });

  test("in the order of two steps", () => {
    const d = doc();
    [d.states[1], d.states[2]] = [d.states[2]!, d.states[1]!];
    expect(() => compare(JSON.stringify(d))).toThrow(/state 1 differs/);
  });

  test("in the number of states", () => {
    const d = doc();
    d.states.pop();
    expect(() => compare(JSON.stringify(d))).toThrow(/states kept/);
  });

  test("in a variable name", () => {
    const d = doc();
    d.vars = d.vars.map((v, i) => (i === 0 ? `${v}x` : v));
    expect(() => compare(JSON.stringify(d))).toThrow(/variables differ/);
  });

  test("in the status of the run, which is meaning, not metadata", () => {
    const d = doc();
    d["#meta"] = { ...d["#meta"], status: "ok" };
    expect(() => compare(JSON.stringify(d))).toThrow(/#meta differs at \/status/);
  });
});

/** A one-state trace whose only variable holds `payload`. */
const withPayload = (payload: string): string =>
  JSON.stringify({ vars: ["p"], states: [{ "#meta": { index: 0 }, p: payload }] });

describe("line endings inside values", () => {
  test("a payload's CRLF is not its LF", () => {
    const kept = parseItf(withPayload("a\r\nb"), "kept");
    expect(() => assertSameTrace(kept, parseItf(withPayload("a\nb"), "fresh"), "payload")).toThrow(
      ItfError,
    );
  });

  test("the document's CRLF leaves a payload's own line ending as it was", () => {
    const kept = parseItf(withPayload("a\r\nb"), "kept");
    const crlf = JSON.stringify(JSON.parse(withPayload("a\r\nb")), null, 1).replaceAll(
      "\n",
      "\r\n",
    );
    expect(() => assertSameTrace(kept, parseItf(crlf, "fresh"), "payload")).not.toThrow();
  });
});

describe("a text that is no trace is refused", () => {
  for (const [name, text] of [
    ["not JSON", "{"],
    ["without states", JSON.stringify({ vars: [], states: [] })],
    ["without a variable list", JSON.stringify({ states: [{}] })],
  ] as const) {
    test(name, () => {
      expect(() => parseItf(text, name)).toThrow(ItfError);
    });
  }
});
