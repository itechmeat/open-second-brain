/**
 * Secrets with private regions anywhere in and around them, against two floors.
 *
 * The readings: the rules over the text with its region tags read as plain
 * words, and over the text without its regions. What either hides, the redactor
 * hides. Not covered: a label, or the quote that closes a value, in a region
 * while the secret stands outside; a list behind a header on one line.
 *
 * The rules that know nothing of private names, over the text without its
 * regions: what they hide stays hidden wherever the regions stand and whatever
 * is glued to what.
 *
 * Neither ever shows a word of a region.
 */
import { describe, expect, test } from "bun:test";

import {
  PRIVATE_REGION_PLACEHOLDER,
  type RedactRawOutputOptions,
  redactRawOutput,
  redactStructured,
  stripPrivateRegions,
} from "../../src/core/redactor.ts";
import { Draw } from "../helpers/redactor-corpus.ts";

const SEED = 0x9e_0251;
const LINES = 4000;
const GLUED = 8000;

const LETTERS = "abcdefghijkmnopqrstuvwxyz";
const WORD_RE = /[SP]q\d+Zx9K[a-z]{4}e/g;

/** What names a secret, the text with it, and what closes the two. */
type Secret = readonly [string, string, string];

/** Texts whose secrets (`Sq...`) and words of a region (`Pq...`) occur once each. */
class Texts {
  private readonly draw = new Draw(SEED);
  private count = 0;

  /** `glued`: pieces stand right behind one another, and a region may hold a label or a quote. */
  constructor(private readonly glued: boolean) {}

  private word(kind: "S" | "P"): string {
    this.count += 1;
    return `${kind}q${this.count}Zx9K${this.draw.chars(LETTERS, 4, 4)}e`;
  }

  private secret(): Secret {
    const value = (): string => this.word("S");
    const cookies: ReadonlyArray<() => Secret> = [
      () => ["Cookie: ", `sid=${value()}`, ""],
      () => ["Cookie: ", `sid=${value()}; theme=${value()}`, ""],
      () => ["Set-Cookie: ", `a=${value()}; Path=/`, ""],
      () => ["curl -b '", `sid=${value()}`, "' https://x.example/a"],
      () => ["curl --cookie ", `sid=${value()}`, ""],
      () => ['{"Cookie":"', `sid=${value()}`, '"}'],
      () => ['{"cookies":[{"name":"a","value":"', value(), '"}]}'],
      () => ["", `sid=${value()}; theme=${value()}`, ""],
    ];
    if (this.glued) return this.draw.pick(cookies)();
    return this.draw.pick([
      ...cookies,
      (): Secret => ["password: ", value(), ""],
      (): Secret => ["password=", `${value()}/${value()}`, ""],
      (): Secret => ['API_KEY="', value(), '"'],
      (): Secret => ["Authorization: Bearer ", value(), ""],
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

  private line(): string {
    const [label, text, end] = this.secret();
    const before = this.draw.int(0, 1) === 0 ? "" : `${this.plain()} `;
    const after = this.draw.int(0, 2) === 0 ? ` ${this.withRegion(this.plain())}` : "";
    const inside = this.draw.int(0, 2) === 0 ? text : this.withRegion(text);
    return before + label + inside + end + after;
  }

  private piece(): string {
    if (this.draw.int(0, 2) === 0) return `<private>${this.word("P")}</private>`;
    const text = this.draw.int(0, 3) === 0 ? this.plain() : this.secret().join("");
    return this.draw.int(0, 1) === 0 ? text : this.withRegion(text);
  }

  next(): string {
    const count = this.draw.int(1, this.glued ? 6 : 3);
    if (!this.glued) return Array.from({ length: count }, () => this.line()).join("\n");
    let out = this.piece();
    for (let n = 1; n < count; n += 1) out += this.draw.pick(["", "/", "; ", " "]) + this.piece();
    return out;
  }
}

const corpus = (glued: boolean): ReadonlyArray<string> => {
  const texts = new Texts(glued);
  return Array.from({ length: glued ? GLUED : LINES }, () => texts.next());
};

const TAGS_AS_WORDS_RE = /(<\/?)private(?=>)/g;

const READERS: ReadonlyArray<readonly [string, Read]> = [
  ["a text", redactRawOutput],
  ["a member", (text, opts) => JSON.stringify(redactStructured({ note: text }, opts).value)],
  ["a cookie", (text, opts) => JSON.stringify(redactStructured({ cookie: text }, opts).value)],
];

type Read = (text: string, opts: RedactRawOutputOptions) => string;

/** A word the rules know nothing of, of the same letters and marks as what stands for a region. */
const UNKNOWN_NAME = PRIVATE_REGION_PLACEHOLDER.replace("PRIVATE", "PRJVATE");

const withTagsAsWords = (text: string): string => text.replace(TAGS_AS_WORDS_RE, "$1prjvate");
const withoutPrivateNames = (text: string): string =>
  stripPrivateRegions(text).replaceAll(PRIVATE_REGION_PLACEHOLDER, UNKNOWN_NAME);

/** The shortest texts in which a word of a region is shown, or a secret that `read` hides in one of `floors`. */
function shownWrongly(
  texts: ReadonlyArray<string>,
  read: Read,
  opts: RedactRawOutputOptions,
  floors: ReadonlyArray<(text: string) => string>,
): ReadonlyArray<string> {
  const failing = texts.filter((text) => {
    const shown = read(text, opts);
    const least = floors.map((floor) => read(floor(text), opts));
    return (text.match(WORD_RE) ?? []).some(
      (word) =>
        shown.includes(word) &&
        (word.startsWith("P") || least.some((floor) => !floor.includes(word))),
    );
  });
  return failing.toSorted((a, b) => a.length - b.length).slice(0, 5);
}

const lines = corpus(false);
const glued = corpus(true);

describe.each([...READERS])("%s with private regions", (_, read) => {
  test.each([
    ["defaults", {}],
    ["tokens", { redactTokens: true }],
  ] as const)("hides what either reading and the plain rules hide: %s", (_name, opts) => {
    expect(shownWrongly(lines, read, opts, [withTagsAsWords, stripPrivateRegions])).toEqual([]);
    expect(shownWrongly(glued, read, opts, [withoutPrivateNames])).toEqual([]);
  });
});
