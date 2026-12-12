/**
 * Seeded text corpus for the redactor tests: ordinary words with secrets of
 * every shape the redactor reads, in random order and with random
 * separators. Every secret is invented at run time.
 *
 * The corpus is wide on purpose: values of several words, values holding
 * token-shaped words, labels with identifier parts in front (some with
 * digits and dashes) and with a suffix, quoted values with escapes and line
 * breaks, block scalars with blank lines, command-line flags whose value
 * starts with a dash. A value never holds a credential word, because a
 * quoted value that does is read the shorter way on purpose (see
 * `keyFreeQuoted` in the redactor).
 */

import { SECRET_KEYS } from "../../src/core/redactor.ts";
import { fakeCredential } from "./fake-credentials.ts";

/** mulberry32: small, fast and good enough for test data. */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Draw {
  private readonly next: () => number;
  constructor(seed: number) {
    this.next = prng(seed);
  }
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }
  pick<T>(items: ReadonlyArray<T>): T {
    const item = items[this.int(0, items.length - 1)];
    if (item === undefined) throw new Error("empty table");
    return item;
  }
  chars(alphabet: string, min: number, max: number): string {
    let out = "";
    const length = this.int(min, max);
    for (let i = 0; i < length; i += 1) out += alphabet[this.int(0, alphabet.length - 1)];
    return out;
  }
}

const LOWER = "abcdefghijklmnopqrstuvwxyz";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS = "0123456789";
const ALNUM = LOWER + UPPER + DIGITS;

/** Any credential word, anywhere: a generated value must not hold one. */
const CREDENTIAL_WORD_RE = new RegExp(
  SECRET_KEYS.map((k) => k.replace(/[-_]/g, "[-_]?")).join("|"),
  "i",
);

function keyFree(d: Draw, make: (draw: Draw) => string): string {
  for (;;) {
    const value = make(d);
    if (!CREDENTIAL_WORD_RE.test(value)) return value;
  }
}

/** Words no detector claims: no digits, no credential word, no assignment sign. */
export const ORDINARY = [
  "the",
  "build",
  "passed",
  "deploy",
  "log",
  "note",
  "said",
  "with",
  "after",
  "check",
  "done",
  "and",
  "for",
  "run",
  "step",
  "ok",
  "line",
  "cache",
  "user",
  "then",
];

export const SEPARATORS = [" ", "  ", "\t", ", ", "; ", " | ", " -- ", " and ", " / "];

/** Every spelling the key table admits for one canonical name. */
function spell(d: Draw, canonical: string): string {
  const parts = canonical.split("_");
  const joiner = d.pick(["_", "-", ""]);
  const style = d.pick(["lower", "upper", "title"] as const);
  return parts
    .map((part) =>
      style === "lower"
        ? part
        : style === "upper"
          ? part.toUpperCase()
          : `${part.charAt(0).toUpperCase()}${part.slice(1)}`,
    )
    .join(joiner);
}

const LABEL_PREFIXES = ["", "", "", "DB_", "tenant-12345678-", "app.", "MY-"];
const LABEL_SUFFIXES = ["", "", "", "_KEY", "-key", "_ACCESS_KEY"];

/** A label: a credential word, maybe with identifier parts in front and a suffix. */
function label(d: Draw, plain = false): string {
  const word = spell(d, d.pick(SECRET_KEYS));
  if (plain) return word;
  return `${d.pick(LABEL_PREFIXES)}${word}${d.pick(LABEL_SUFFIXES)}`;
}

/** A value part that carries a digit, so no ordinary word or label contains it. */
function valueWord(d: Draw): string {
  return keyFree(
    d,
    (draw) => `${draw.chars(LOWER, 2, 5)}${draw.chars(DIGITS, 1, 3)}${draw.chars(LOWER, 1, 4)}`,
  );
}

/** One shape per alternative of the vendor table, plus the two bare shapes. */
const TOKEN_SHAPES: ReadonlyArray<(d: Draw) => string> = [
  (d) => fakeCredential(d.pick(["sk", "rk", "pk"]), d.pick(["-", "_"]), d.chars(ALNUM, 10, 30)),
  (d) => fakeCredential(d.pick(["ghp", "gho", "ghu", "ghs", "ghr"]), "_", d.chars(ALNUM, 20, 36)),
  (d) => fakeCredential("github", "_pat_", d.chars(`${ALNUM}_`, 20, 40)),
  (d) => fakeCredential("xox", d.pick([..."baprs"]), "-", d.chars(`${ALNUM}-`, 10, 30)),
  (d) => fakeCredential("AK", "IA", d.chars(UPPER + DIGITS, 16, 16)),
  (d) => fakeCredential("AI", "za", d.chars(`${ALNUM}._-`, 20, 35)),
  (d) => fakeCredential("glpat", "-", d.chars(`${ALNUM}_-`, 20, 30)),
  // A base64 run of 34 to 48 characters: mixed case, a digit, `+` and `/`
  // inside, padding at the end.
  (d) =>
    `${d.chars(UPPER, 4, 6)}${d.chars(LOWER, 4, 6)}${d.chars(DIGITS, 2, 4)}+${d.chars(ALNUM, 10, 14)}/${d.chars(ALNUM, 10, 14)}==`,
  // A long mixed run that is neither hexadecimal nor a signal id.
  (d) =>
    `${d.chars("ghijklmnopqrstuvwxyz", 6, 10)}${d.chars(DIGITS, 4, 8)}${d.chars(ALNUM, 14, 30)}`,
];

function tokenWord(d: Draw): string {
  return keyFree(d, (draw) => draw.pick(TOKEN_SHAPES)(draw));
}

const B64URL = `${ALNUM}_-`;

function jwtWord(d: Draw): string {
  return keyFree(d, (draw) => {
    const header = `${draw.pick(["eyJ", "eyA", "ewo", "ew0", "ewk"])}${draw.chars(B64URL, 9, 30)}`;
    return `${header}.${draw.chars(B64URL, 4, 40)}.${draw.chars(B64URL, 4, 40)}`;
  });
}

function bearerToken(d: Draw): string {
  return keyFree(
    d,
    (draw) =>
      `${draw.chars(ALNUM, 1, 1)}${draw.chars(`${ALNUM}._-+/=`, 7, 28)}${draw.chars(DIGITS, 1, 1)}`,
  );
}

/** A secret in the corpus and the substrings of it that must not survive. */
export interface CorpusSecret {
  readonly text: string;
  readonly values: ReadonlyArray<string>;
  /** Hidden only when the bare-token pass runs. */
  readonly needsTokens?: boolean;
}

function words(d: Draw, min: number, max: number, tokens: boolean): string[] {
  return Array.from({ length: d.int(min, max) }, () =>
    tokens && d.int(0, 3) === 0 ? tokenWord(d) : valueWord(d),
  );
}

/** A double-quoted value holding a credential word that is no label: no sign after it. */
function wordInsideQuoted(d: Draw): { text: string; values: string[] } {
  const parts = [valueWord(d), valueWord(d)];
  const word = spell(d, d.pick(SECRET_KEYS));
  return { text: `"${parts[0]} ${word} ${parts[1]}"`, values: parts };
}

/** A double-quoted value: spaces, maybe an escaped quote, maybe a line break. */
function doubleQuoted(d: Draw): { text: string; values: string[] } {
  const parts = [valueWord(d), valueWord(d), valueWord(d)];
  const joints = [d.pick([" ", ' \\"', "\n", " ", '\\"']), d.pick([" ", "\\\\ ", "\n"])];
  return { text: `"${parts[0]}${joints[0]}${parts[1]}${joints[1]}${parts[2]}"`, values: parts };
}

function envSecret(d: Draw): CorpusSecret {
  const pre = d.pick(["", "", "export ", "--", "$"]);
  const sep = d.pick(["=", " = ", "= "]);
  const head = `${pre}${label(d)}${sep}`;
  switch (d.int(0, 6)) {
    case 0: {
      const q = doubleQuoted(d);
      return { text: `${head}${q.text}`, values: q.values };
    }
    case 6: {
      const q = wordInsideQuoted(d);
      return { text: `${head}${q.text}`, values: q.values };
    }
    case 1: {
      const parts = [valueWord(d), valueWord(d)];
      return { text: `${head}'${parts.join(d.pick([" ", "\n"]))}'`, values: parts };
    }
    case 2: {
      const token = bearerToken(d);
      return { text: `${head}${d.pick(["Bearer", "bearer"])} ${token}`, values: [token] };
    }
    case 3: {
      const token = tokenWord(d);
      return { text: `${head}${token}`, values: [token] };
    }
    default: {
      const value = valueWord(d) + valueWord(d);
      return { text: `${head}${value}`, values: [value] };
    }
  }
}

function colonSecret(d: Draw, tokens: boolean): CorpusSecret {
  const head = `${label(d)}${d.pick([": ", ":", " : ", ":\t"])}`;
  switch (d.int(0, 4)) {
    case 0: {
      const q = doubleQuoted(d);
      return { text: `${head}${q.text}`, values: q.values };
    }
    case 1: {
      const parts = [valueWord(d), valueWord(d)];
      return { text: `${head}'it''s ${parts.join(" ")}'`, values: parts };
    }
    default: {
      const parts = words(d, 1, 4, tokens);
      return { text: `${head}${parts.join(" ")}`, values: parts };
    }
  }
}

function jsonSecret(d: Draw): CorpusSecret {
  const key = label(d);
  const sep = d.pick([": ", ":", " : "]);
  switch (d.int(0, 5)) {
    case 0: {
      const value = d.chars("123456789", 6, 9);
      return { text: `"${key}"${sep}${value}`, values: [value] };
    }
    case 4: {
      // A JSON number with a fraction and an exponent.
      const digits = d.chars("123456789", 3, 5);
      const value = `-${digits}.${d.chars(DIGITS, 1, 3)}${d.pick(["e", "E"])}${d.pick(["", "+", "-"])}${d.chars("123456789", 1, 2)}`;
      return { text: `"${key}"${sep}${value}`, values: [value.slice(1)] };
    }
    case 5: {
      const q = wordInsideQuoted(d);
      return { text: `"${key}"${sep}${q.text}`, values: q.values };
    }
    case 1: {
      const parts = [valueWord(d), valueWord(d)];
      return { text: `'${key}'${sep}'${parts.join(" \\' ")}'`, values: parts };
    }
    default: {
      const parts = [valueWord(d), valueWord(d)];
      return { text: `"${key}"${sep}"${parts.join(d.pick([" ", ' \\" ']))}"`, values: parts };
    }
  }
}

function bearerSecret(d: Draw): CorpusSecret {
  const token = bearerToken(d);
  const scheme = d.pick(["Bearer", "bearer", "BEARER"]);
  const form = d.int(0, 2);
  const text =
    form === 0
      ? `${scheme} ${token}`
      : form === 1
        ? `${spell(d, "authorization")}: ${scheme} ${token}`
        : `${spell(d, "authorization")}=${scheme} ${token}`;
  return { text, values: [token] };
}

function jwtSecret(d: Draw): CorpusSecret {
  const token = jwtWord(d);
  return { text: token, values: [token] };
}

function flagSecret(d: Draw): CorpusSecret {
  const flag = `${d.pick(["--", "--", "-"])}${label(d).replace(/^\$/, "")}`;
  switch (d.int(0, 2)) {
    case 0: {
      const value = `-${valueWord(d)}`;
      return { text: `${flag} ${value}`, values: [value] };
    }
    case 1: {
      const parts = [valueWord(d), valueWord(d)];
      return { text: `${flag} "${parts.join(" ")}"`, values: parts };
    }
    default: {
      const value = valueWord(d);
      return { text: `${flag} ${value}`, values: [value] };
    }
  }
}

function tokenSecret(d: Draw): CorpusSecret {
  const token = tokenWord(d);
  return { text: token, values: [token], needsTokens: true };
}

/** A block value: whole lines, with a blank line inside. */
function blockSecret(d: Draw): CorpusSecret {
  const key = label(d);
  const parts = [valueWord(d), valueWord(d), valueWord(d)];
  const indicator = d.pick([" |", " >", " |-", "", " |2-", " >-2", " | # note", " # note"]);
  if (d.int(0, 1) === 0) {
    return {
      text: `${key}:${indicator}\n  ${parts[0]}\n\n  ${parts[1]} ${parts[2]}`,
      values: parts,
    };
  }
  return {
    text: `- ${key}:${indicator}\n    ${parts[0]}\n\n    ${parts[1]}\n    ${parts[2]}`,
    values: parts,
  };
}

/**
 * A quoted value with a space in it and a labelled value glued behind its
 * closing quote, no whitespace between: the quoted reading must end where
 * the shorter reading did, before the glued label, and leave it to its
 * own rule.
 */
function gluedAfterQuoteSecret(d: Draw): CorpusSecret {
  const parts = [valueWord(d), valueWord(d)];
  const glue = d.pick([",", ";", ",", "|"]);
  const after = [valueWord(d), valueWord(d)];
  if (d.int(0, 1) === 0) {
    const quote = d.pick(['"', "'"]);
    const head = `${label(d, true)}${d.pick(["=", " = "])}${quote}${parts.join(" ")}${quote}`;
    return {
      text: `${head}${glue}${label(d)}${d.pick([": ", ":\t", " : "])}${after.join(" ")}`,
      values: [...parts, ...after],
    };
  }
  // A suffixed env label's value is one word.
  const flag = `--${label(d)}`;
  return {
    text: `${flag} "${parts.join(" ")}"${glue}${spell(d, d.pick(SECRET_KEYS))}_KEY= ${after[0]}`,
    values: [...parts, after[0] ?? ""],
  };
}

/** A Bearer token with a credential word inside it: the token is one value. */
function bearerWordSecret(d: Draw): CorpusSecret {
  const head = `${d.chars(ALNUM, 2, 6)}${d.pick(["", "_", "-", "."])}`;
  const tail = `${d.pick(["pwd", "token", "secret", "Passwd", "bearer"])}${d.chars(ALNUM, 3, 10)}${d.chars(DIGITS, 1, 1)}`;
  const token = `${head}${tail}`;
  const scheme = d.pick(["Bearer", "bearer"]);
  const form = d.int(0, 2);
  const text =
    form === 0
      ? `${spell(d, d.pick(["authorization", "token", "bearer"]))}=${scheme} ${token}`
      : form === 1
        ? `${spell(d, "authorization")}: ${scheme} ${token}`
        : `${scheme} ${token}`;
  return { text, values: [token, tail] };
}

const INLINE_KINDS = [
  envSecret,
  (d: Draw) => colonSecret(d, false),
  (d: Draw) => colonSecret(d, true),
  jsonSecret,
  bearerSecret,
  jwtSecret,
  flagSecret,
  tokenSecret,
  gluedAfterQuoteSecret,
  bearerWordSecret,
];

/**
 * A labelled value whose quote never closes on its line, ordinary lines,
 * then a second labelled value of the same kind of label opened with the
 * same quote: a reading of the first value that crosses the line breaks
 * ends at the second value's opening quote, and must not leave that value
 * standing.
 */
function crossingSecret(d: Draw): CorpusSecret {
  const first = [valueWord(d), valueWord(d)];
  const second = [valueWord(d), valueWord(d)];
  const filler = Array.from({ length: d.int(1, 2) }, () => d.pick(ORDINARY)).join(" ");
  // A credential word inside the unclosed value makes the reading that
  // stops at one fall back; without it the value is read to a later quote.
  const inside = d.pick(["", ` ${d.pick(["token", "secret", "password"])}`]);
  const closing = d.pick(['"', '" after', ""]);
  switch (d.int(0, 3)) {
    case 0: {
      const key = label(d, true);
      return {
        text: `${key}: "${first.join(" ")}${inside}\n${filler}\n${label(d, true)}: "${second.join(" ")}${closing}`,
        values: [...first, ...second],
      };
    }
    case 1: {
      const key = () => `${d.pick(["DB_", "APP_", "app."])}${spell(d, d.pick(SECRET_KEYS))}`;
      return {
        text: `${key()}: "${first.join(" ")}${inside}\n${filler}\n${key()}: "${second.join(" ")}${closing}`,
        values: [...first, ...second],
      };
    }
    // A flag's or an env label's value is one word when its quote does not
    // close on its line: only the first word of the unclosed value is its value.
    case 2: {
      const flag = () => `--${spell(d, d.pick(SECRET_KEYS))}`;
      return {
        text: `${flag()} "${first[0]}${inside}\n${filler}\n${flag()} "${second.join(" ")}"`,
        values: [first[0] ?? "", ...second],
      };
    }
    default: {
      const key = () => `${spell(d, d.pick(SECRET_KEYS))}_KEY`;
      return {
        text: `${key()}="${first[0]}${inside}\n${filler}\n${key()}="${second.join(" ")}"`,
        values: [first[0] ?? "", ...second],
      };
    }
  }
}

export interface CorpusText {
  readonly text: string;
  readonly secrets: ReadonlyArray<CorpusSecret>;
  /** Value words to pass as known literals in the literals setting. */
  readonly literals: ReadonlyArray<string>;
}

function generateLine(d: Draw): { text: string; secrets: CorpusSecret[] } {
  const secrets = Array.from({ length: d.int(2, 5) }, () => d.pick(INLINE_KINDS)(d));
  const pieces: string[] = [];
  const filler = (): void => {
    for (let i = d.int(0, 2); i > 0; i -= 1) pieces.push(d.pick(ORDINARY));
  };
  filler();
  for (const secret of secrets) {
    pieces.push(secret.text);
    filler();
  }
  let text = "";
  for (const piece of pieces) text += text === "" ? piece : `${d.pick(SEPARATORS)}${piece}`;
  return { text, secrets };
}

/** One text: one to three lines, now and then a block value between them. */
export function generateText(d: Draw): CorpusText {
  const parts: string[] = [];
  const secrets: CorpusSecret[] = [];
  for (let i = d.int(1, 3); i > 0; i -= 1) {
    if (d.int(0, 4) === 0) {
      const block = blockSecret(d);
      parts.push(block.text);
      secrets.push(block);
    }
    if (d.int(0, 5) === 0) {
      const crossing = crossingSecret(d);
      parts.push(crossing.text);
      secrets.push(crossing);
    }
    const line = generateLine(d);
    parts.push(line.text);
    secrets.push(...line.secrets);
  }
  const values = secrets.flatMap((secret) => secret.values);
  return {
    text: parts.join(d.pick(["\n", "\r\n"])),
    secrets,
    literals: values.filter((_, index) => index % 3 === 0),
  };
}

export function generateCorpus(seed: number, count: number): CorpusText[] {
  const d = new Draw(seed);
  return Array.from({ length: count }, () => generateText(d));
}

/**
 * A long single line of generated secrets, at least `minLength` characters,
 * and the values of those secrets that must not survive (a value with a
 * line break in it is left out: the line holds it with a space instead).
 */
export function generateLongLineSecrets(
  seed: number,
  minLength: number,
): { text: string; values: string[] } {
  const d = new Draw(seed);
  let text = "";
  const values: string[] = [];
  while (text.length < minLength) {
    const secret = d.pick(INLINE_KINDS)(d);
    for (const value of secret.values) if (!/[\r\n]/.test(value)) values.push(value);
    text += `${secret.text.replace(/\r?\n/g, " ")}${d.pick(SEPARATORS)}${d.pick(ORDINARY)} `;
  }
  return { text, values };
}

/** A long single line of generated secrets, at least `minLength` characters. */
export function generateLongLine(seed: number, minLength: number): string {
  return generateLongLineSecrets(seed, minLength).text;
}
