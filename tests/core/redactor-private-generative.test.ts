/**
 * Secrets with private regions anywhere in and around them. Two readings are
 * the floor: the rules over the text with its region tags read as plain words,
 * and the rules over the text without its regions. What either hides, the
 * redactor hides, and never a word of a region.
 *
 * Not covered: a label, or the quote that closes a value, in a region while the
 * secret stands outside; a list behind a header on one line; a second header
 * glued to the word behind a private name, which is read as part of that word.
 */
import { describe, expect, test } from "bun:test";

import {
  type RedactRawOutputOptions,
  redactRawOutput,
  redactStructured,
  stripPrivateRegions,
} from "../../src/core/redactor.ts";
import { Draw } from "../helpers/redactor-corpus.ts";

const SEED = 0x9e_0251;
const TEXTS = 4000;

const LETTERS = "abcdefghijkmnopqrstuvwxyz";
const WORD_RE = /[SP]q\d+Zx9K[a-z]{4}e/g;

/** Texts whose secrets (`Sq...`) and words of a region (`Pq...`) occur once each. */
class Texts {
  private readonly draw = new Draw(SEED);
  private count = 0;

  private word(kind: "S" | "P"): string {
    this.count += 1;
    return `${kind}q${this.count}Zx9K${this.draw.chars(LETTERS, 4, 4)}e`;
  }

  /** What names a secret, the text with it, and what closes the two. */
  private secret(): readonly [string, string, string] {
    const value = (): string => this.word("S");
    return this.draw.pick<() => readonly [string, string, string]>([
      () => ["Cookie: ", `sid=${value()}`, ""],
      () => ["Cookie: ", `sid=${value()}; theme=${value()}`, ""],
      () => ["Set-Cookie: ", `a=${value()}; Path=/`, ""],
      () => ["curl -b '", `sid=${value()}`, "' https://x.example/a"],
      () => ["curl --cookie ", `sid=${value()}`, " u"],
      () => ['{"Cookie":"', `sid=${value()}`, '"}'],
      () => ['{"cookies":[{"name":"a","value":"', value(), '"}]}'],
      () => ["password: ", value(), ""],
      () => ["password=", `${value()}/${value()}`, ""],
      () => ['API_KEY="', value(), '"'],
      () => ["Authorization: Bearer ", value(), ""],
      () => ["", `sid=${value()}; theme=${value()}`, ""],
    ])();
  }

  private plain(): string {
    return this.draw.pick(["/login with", "~/notes:", "notes/a.md", "see me@x.example", "words"]);
  }

  /** `text` with a region over a random part of it, which may also hold words of its own. */
  private withRegion(text: string): string {
    const from = this.draw.int(0, text.length);
    const to = this.draw.int(from, text.length);
    const own = this.draw.pick(["", this.word("P"), ` ${this.word("P")} https://x.example/a `]);
    return `${text.slice(0, from)}<private>${text.slice(from, to)}${own}</private>${text.slice(to)}`;
  }

  next(): string {
    const lines = Array.from({ length: this.draw.int(1, 3) }, () => {
      const [label, text, end] = this.secret();
      const before = this.draw.int(0, 1) === 0 ? "" : `${this.plain()} `;
      const after = this.draw.int(0, 2) === 0 ? ` ${this.withRegion(this.plain())}` : "";
      const inside = this.draw.int(0, 2) === 0 ? text : this.withRegion(text);
      return before + label + inside + end + after;
    });
    return lines.join("\n");
  }
}

const CORPUS = ((): ReadonlyArray<string> => {
  const texts = new Texts();
  return Array.from({ length: TEXTS }, () => texts.next());
})();

const TAGS_AS_WORDS_RE = /(<\/?)private(?=>)/g;

const READERS: ReadonlyArray<
  readonly [string, (text: string, opts: RedactRawOutputOptions) => string]
> = [
  ["a text", redactRawOutput],
  ["a member", (text, opts) => JSON.stringify(redactStructured({ note: text }, opts).value)],
  ["a cookie", (text, opts) => JSON.stringify(redactStructured({ cookie: text }, opts).value)],
];

/** The words the redactor shows in `text` though a reading hides them, or a region holds them. */
function shownWrongly(
  text: string,
  read: (text: string, opts: RedactRawOutputOptions) => string,
  opts: RedactRawOutputOptions,
): ReadonlyArray<string> {
  const shown = read(text, opts);
  const withTags = read(text.replace(TAGS_AS_WORDS_RE, "$1prjvate"), opts);
  const without = read(stripPrivateRegions(text), opts);
  return (text.match(WORD_RE) ?? []).filter(
    (word) =>
      shown.includes(word) &&
      (word.startsWith("P") || !withTags.includes(word) || !without.includes(word)),
  );
}

describe.each([...READERS])(
  "%s with private regions hides what either reading hides",
  (_, read) => {
    test.each([
      ["defaults", {}],
      ["tokens", { redactTokens: true }],
    ] as const)("%s", (_name, opts) => {
      const failing = CORPUS.filter((text) => shownWrongly(text, read, opts).length > 0);
      expect(failing.toSorted((a, b) => a.length - b.length).slice(0, 5)).toEqual([]);
    });
  },
);
