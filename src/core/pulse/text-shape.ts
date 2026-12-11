/**
 * The text limits of the pulse board (spec `pulse-board`, "Item
 * texts are bounded", "Answers, reasons, labels and work lines are
 * bounded", "An item has a closed kind and bounded text", "A text that
 * carries a private region is refused"; design D4 "Partition", D8 layer
 * 4).
 *
 * Characters are counted as Unicode code points, and a line break is any
 * character of the board's one rule (`PULSE_LINE_BREAK_RE`: `\n`, `\r`, a
 * vertical tab, a form feed, U+0085, U+2028, U+2029). Details and answer texts are plain text of several lines: line
 * breaks are allowed and there is no Markdown contract and no shape check
 * beyond the length and the private-region rule (design D8); the page
 * writes every record text as literal text, which is their protection. A
 * summary, a meanwhile text and a work line are one line with no Markdown
 * rule: agents mention code in them (`Promise<void>`). A summary also
 * holds a visible character: one of white space only is refused, for
 * every kind of item (change pulse-notices), and the other texts keep
 * their rules.
 *
 * Every caller text is refused when it carries a `<private>` region or
 * the placeholder a stripped one leaves, with the predicate the store's
 * appender uses (`textCarriesPrivateRegion`), so the two cannot drift: a
 * board write is never routed to `private` nor refused for a missing
 * partition, since it is refused here first.
 *
 * A change text, the sentence the owner's phone reads aloud, is refused
 * by an exact rule besides its limits ({@link changeTextProblem}): what
 * refers to an earlier reading, and what a voice says badly (change
 * pulse-spoken-text, spec `pulse-board` "A change text is written for the
 * ear").
 */

import { escapeRegex } from "../strings.ts";
import { textCarriesPrivateRegion } from "../store/private-region.ts";
import { PULSE_CHANGE_PHRASES, pulseLatinScript } from "./i18n.ts";
import {
  PULSE_ANSWER_MAX,
  PULSE_CHANGE_TEXT_MAX,
  PULSE_DETAILS_MAX,
  LANGUAGE_TAG_RE,
  PULSE_KEY_RE,
  PULSE_LABEL_MAX,
  PULSE_LINE_BREAK_RE,
  PULSE_LINE_MAX,
  PULSE_LINES_MAX,
  PULSE_MEANWHILE_MAX,
  PULSE_REASON_MAX,
  PULSE_SPOKEN_TEXT_MAX,
  PULSE_SUMMARY_MAX,
} from "./constants.ts";

/** The kinds of caller text the board checks. */
export type PulseTextKind =
  | "summary"
  | "details"
  | "answer"
  | "meanwhile"
  | "reason"
  | "checkpoint"
  | "label"
  | "line"
  | "key"
  | "date";

/** Why a text was refused, and the field (or the verb's flag) it was in. */
export interface ShapeProblem {
  readonly field: string;
  readonly message: string;
}

/** The shape of a free text: one line, or plain text of several lines. */
type TextShape = "one-line" | "plain";

/** The limit and the shape of each free text. */
const TEXT_RULES: Readonly<
  Record<
    Exclude<PulseTextKind, "key" | "date">,
    { readonly max: number; readonly shape: TextShape }
  >
> = {
  summary: { max: PULSE_SUMMARY_MAX, shape: "one-line" },
  details: { max: PULSE_DETAILS_MAX, shape: "plain" },
  answer: { max: PULSE_ANSWER_MAX, shape: "plain" },
  meanwhile: { max: PULSE_MEANWHILE_MAX, shape: "one-line" },
  reason: { max: PULSE_REASON_MAX, shape: "one-line" },
  checkpoint: { max: PULSE_LABEL_MAX, shape: "one-line" },
  label: { max: PULSE_LABEL_MAX, shape: "one-line" },
  line: { max: PULSE_LINE_MAX, shape: "one-line" },
};

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * A character a reader sees: anything but white space, a separator, a
 * control character and a format character (a zero-width space, a
 * direction mark), or a default-ignorable code point. A summary holds at
 * least one, so no item can be edited into a blank row (change pulse-notices, design "Checked edges" 1).
 */
const VISIBLE_RE = /[^\s\p{Z}\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;

/** The number of Unicode code points of `text`. */
export function codePoints(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

/** Whether `value` is a calendar date written `YYYY-MM-DD` that exists. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = DATE_RE.exec(value);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (month < 1 || month > 12 || day < 1) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** Whether `value` is a language tag (`en`, `en-GB`): the shape `owner_language` takes (design D9). */
export function isLanguageTag(value: unknown): value is string {
  return typeof value === "string" && LANGUAGE_TAG_RE.test(value);
}

/** Whether `value` is an item key. */
export function isPulseKey(value: unknown): value is string {
  return typeof value === "string" && PULSE_KEY_RE.test(value);
}

/**
 * Why the caller text `value` of kind `kind` is refused, naming `field`
 * (the kind itself unless the caller names a property or a flag), or
 * `null` when it is within its limits.
 */
export function textProblem(
  kind: PulseTextKind,
  value: unknown,
  field: string = kind,
): ShapeProblem | null {
  if (typeof value !== "string") return { field, message: `${field} must be a string` };
  if (textCarriesPrivateRegion(value)) {
    return {
      field,
      message:
        `${field} holds a private region (<private> or ***PRIVATE***); the pulse board is ` +
        "shared, so keep private text out of it",
    };
  }
  if (kind === "key") {
    return isPulseKey(value)
      ? null
      : {
          field,
          message: `${field} must be 1 to 64 lower-case letters, digits and hyphens, starting with a letter or digit`,
        };
  }
  if (kind === "date") {
    return isCalendarDate(value)
      ? null
      : { field, message: `${field} must be a calendar date written YYYY-MM-DD` };
  }
  const rule = TEXT_RULES[kind];
  const length = codePoints(value);
  if (length < 1 || length > rule.max) {
    return {
      field,
      message: `${field} must hold 1 to ${rule.max} characters (it holds ${length})`,
    };
  }
  if (kind === "summary" && !VISIBLE_RE.test(value)) {
    return { field, message: `${field} must hold a visible character` };
  }
  if (rule.shape === "one-line" && PULSE_LINE_BREAK_RE.test(value)) {
    return { field, message: `${field} must be one line` };
  }
  return null;
}

/** What a change text holds that names something by its mark instead of in words: a square bracket, a backtick, an address. */
const EARLIER_READING_RE = /\[|\]|`|:\/\//;

/** A word as the rules of the ear take it: letters, digits and underscore, of any script. */
const ASCII_WORD = String.raw`\p{L}\p{N}_`;

/**
 * A pattern of the ear, matched without regard to case: a rule that takes
 * one fragment uses {@link ear}, and one that walks the matches, so that
 * it can judge each, uses {@link earAll}. A pattern keeps no state between
 * two texts.
 */
const ear = (pattern: string): RegExp => new RegExp(pattern, "iu");
const earAll = (pattern: string): RegExp => new RegExp(pattern, "giu");

/** `body` as a whole word: no letter, digit or underscore before it or after it. */
const wholeWord = (body: string): string => `(?<![${ASCII_WORD}])(?:${body})(?![${ASCII_WORD}])`;

/** The first fragment of `text` the pattern matches, or `null`. */
const firstMatch = (pattern: RegExp, text: string): string | null =>
  pattern.exec(text)?.[0] ?? null;

/** An address: a scheme and `//`, a `mailto:` or `tel:` address, or a `www.` host; it ends before a punctuation mark. */
const EAR_ADDRESS = ear(
  `${wholeWord(String.raw`[a-z][a-z0-9+.-]*:\/\/\S*|(?:mailto|tel):\S*|www\.[a-z0-9.-]+`)}(?<![.,;:!?])`,
);
/** An e-mail address. */
const EAR_EMAIL = ear(
  String.raw`(?<![${ASCII_WORD}.+-])[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?![${ASCII_WORD}-])`,
);
/**
 * Names round slashes or backslashes: a path (`src/core/pulse/watch.ts`,
 * `feat/pulse-notices`, `/etc/hosts`, `C:\Users\name`) or words round a
 * slash (`TCP/IP`, `05/12/2026`), which {@link isPath} tells apart. Two
 * shapes: one name or more behind a slash or a drive, after white space
 * or at the start (`/etc`, `/etc/hosts`, `C:\Users\name`); and two names
 * or more opening with a name, a slash or a drive, wherever they stand
 * (`src/core`, `(/etc/hosts)`). A run never starts inside a word, a
 * number or another run.
 */
const EAR_SLASH_RUN = earAll(
  String.raw`(?<!\S)(?:[a-z]:)?[\\/][a-z0-9._~-]+(?:[\\/][a-z0-9._~-]+)*|(?<![${ASCII_WORD}./\\~-])(?:(?:[a-z]:)?[\\/])?[a-z0-9._~-]+(?:[\\/][a-z0-9._~-]+)+`,
);
/**
 * A dotted name, taken whole: a name, its labels round dots and its last
 * label (`watch.ts`, `Node.js`, `dev.example.org`, `2.5.0.1`);
 * {@link dottedName} says which it is. A chain that goes on past its last
 * label is no match, so the names of a chain a call ends
 * (`store.cache.write()`) are left to the rule of a call.
 */
const EAR_DOTTED_NAME = earAll(
  String.raw`(?<![${ASCII_WORD}.-])[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9-]+)*\.[a-z0-9]+(?![${ASCII_WORD}(]|\.[a-z0-9_-])`,
);
/** A UUID. */
const EAR_UUID = ear(
  wholeWord(String.raw`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`),
);
/** A word holding an underscore beside a letter or a digit: `sess_4f7a`, `change_text`, `__pycache__`. */
const EAR_UNDERSCORE = ear(
  String.raw`(?<![${ASCII_WORD}])(?=[a-z0-9_]*_)(?=[a-z0-9_]*[a-z0-9])[a-z0-9_]+`,
);
/** A git hash: 7 to 40 hexadecimal characters holding a digit and a letter. */
const EAR_HASH = ear(
  String.raw`(?<![${ASCII_WORD}])(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}(?![${ASCII_WORD}])`,
);
/** A long token: 16 or more ASCII letters and digits holding both, a ULID or a key. */
const EAR_LONG_TOKEN = ear(
  String.raw`(?<![${ASCII_WORD}])(?=[a-z0-9]*[a-z])(?=[a-z0-9]*[0-9])[a-z0-9]{16,}(?![${ASCII_WORD}])`,
);
/** A call: a name, the names it is reached through and its parentheses: `foo()`, `store.write()`, `Foo.bar.baz()`. */
const EAR_CALL = ear(
  String.raw`(?<![${ASCII_WORD}.])(?:[a-z_][a-z0-9_]*\.)+[a-z_][a-z0-9_]*\(\)?|(?<![${ASCII_WORD}.])[a-z_][a-z0-9_]*\(\)?`,
);
/** A flag of two dashes: `--force`. */
const EAR_LONG_FLAG = ear(wholeWord(String.raw`--[a-z][a-z0-9-]*`));
/** A flag of one dash, right after white space or at the start of the text: `-rf`. */
const EAR_SHORT_FLAG = ear(String.raw`(?<!\S)-[a-z]+`);

/**
 * The extensions that make a dotted name a file name, whatever the case
 * of either: `watch.ts`, `Watch.ts`, `README.md`, `config.yaml`. A dotted
 * name whose last label is one of them is a file name, and so is a name
 * of a run round a slash that ends in one (`src/core/pulse/watch.ts`),
 * unless the whole dotted name is a product ({@link PRODUCTS}).
 */
const FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "rb",
  "go",
  "rs",
  "java",
  "kt",
  "swift",
  "c",
  "h",
  "cpp",
  "hpp",
  "cs",
  "php",
  "pl",
  "sh",
  "bash",
  "zsh",
  "json",
  "yaml",
  "yml",
  "toml",
  "xml",
  "html",
  "htm",
  "css",
  "scss",
  "sql",
  "md",
  "markdown",
  "txt",
  "rst",
  "csv",
  "tsv",
  "log",
  "ini",
  "cfg",
  "conf",
  "env",
  "lock",
  "map",
  "svg",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "ico",
  "pdf",
  "zip",
  "gz",
  "tar",
  "bak",
  "tmp",
  "diff",
  "patch",
  "proto",
  "vue",
  "svelte",
]);

/**
 * The products: dotted names that are neither a file name nor a domain,
 * as a whole dotted word and whatever their case (`Node.js`, `express.js`).
 * Their last label is a file extension or letters, so without this list
 * `Express.js` would be a file name and `ASP.NET` a domain. As part of a
 * longer chain a product is none (`Socket.IO.example.com` is a domain).
 * This is the one place to add a product.
 */
const PRODUCTS: ReadonlySet<string> = new Set([
  "node.js",
  "vue.js",
  "next.js",
  "nuxt.js",
  "express.js",
  "react.js",
  "three.js",
  "d3.js",
  "ember.js",
  "chart.js",
  "discord.js",
  "deno.js",
  "asp.net",
  "socket.io",
]);

/** A label of digits only: the `2`, `5` and `0` of `2.5.0.beta`. */
const DIGIT_LABEL = /^\d+$/;
/** The last label of a bare domain: two letters or more, as no top-level domain has one letter. */
const DOMAIN_LABEL = /^[a-z]{2,}$/;
/** A set of initials: single capital letters, each closed by a dot (`J.C.`, `D.C.`, `M.H.`, `U.S.A.`). */
const INITIALS = /^(?:[A-Z]\.)+[A-Z]$/;
/**
 * The dots that close a word in the text: the dot that closes a sentence
 * (`watch.ts.`), and the last dot of a set of initials (`J.C.`), which
 * the dotted name itself does not take.
 */
const CLOSING_DOTS = /\.+$/;

/**
 * What a dotted name is: a file name, a bare domain, or neither (a
 * product, a version, an abbreviation, a set of initials). `closed` says
 * whether the text closes the word with a dot.
 *
 * No list of abbreviations stands beside the products. `e.g.`, `i.e.`,
 * `a.m.` and `p.m.` need none: their last label is one letter, and a bare
 * domain needs two. `etc.` and `vs.` close with their only dot, so they
 * never make a dotted name, which has a label after a dot: no input
 * reached them in the list they once stood in.
 *
 * A file is looked up first: the clauses after it make no domain, and
 * they save no file (`main.c`, `1.2.js`). A set of initials is neither,
 * though its last letter may be an extension (`J.C.`, `M.H.`): it is
 * known by its shape and by the dot the text closes it with, so a file is
 * a file still (`main.c`, and `J.C` with no dot after it).
 */
function dottedName(word: string, closed: boolean): "a file name" | "a domain" | null {
  const name = word.toLowerCase();
  if (PRODUCTS.has(name)) return null;
  if (closed && INITIALS.test(word)) return null;
  const labels = name.split(".");
  const last = labels.pop()!;
  if (FILE_EXTENSIONS.has(last)) return "a file name";
  // A version is never a domain: a last label of digits only (`2.5.0.1`),
  // or digits only before a last label (`2.5.0.beta`, `1.2.rc`).
  if (DIGIT_LABEL.test(last) || labels.every((label) => DIGIT_LABEL.test(label))) return null;
  // A bare domain needs a last label of two letters or more: no top-level
  // domain has one letter (`U.S.`, `Ph.D.`, `e.g.`).
  return DOMAIN_LABEL.test(last) ? "a domain" : null;
}

/**
 * The common directory names a run of two names is a path by (`src/core`,
 * `lib/strings`), matched as written: `input/output` and `x86/arm64` are
 * words. This is the one place to add a directory name.
 */
const DIRECTORIES: ReadonlySet<string> = new Set([
  "src",
  "lib",
  "docs",
  "doc",
  "test",
  "tests",
  "scripts",
  "bin",
  "app",
  "apps",
  "packages",
  "config",
  "dist",
  "build",
  "node_modules",
  "etc",
  "usr",
  "var",
  "tmp",
  "home",
  "plugins",
  "skills",
  "hooks",
  "openspec",
]);

/** A run made only of digits round slashes: a date or a fraction, never a path. */
const DIGIT_RUN = /^[\\/]?\d+(?:[\\/]\d+)+$/;
/** How a path opens: a slash or a drive and a slash (`/etc/hosts`, `C:\Users\name`), from here or from home (`./scripts`, `../lib`, `~/.config`). */
const PATH_OPEN = /^(?:[a-z]:)?[\\/]|^[.~]/i;
/** A name joined by a hyphen between two of its characters, whatever its case: `pulse-notices`, `RTX-4080`. */
const HYPHENATED = /[a-z0-9]-[a-z0-9]/i;

/** A name made of dots only: the `.` and `..` of a folder (`lib/..`, `src/.`). */
const DOT_NAME = /^\.+$/;

/**
 * Whether `name` ends in a dot and a file extension: `watch.ts`,
 * `README.md`, `bundle.min.js`. `closed` says the text closes the name
 * with a dot: a set of initials so closed is no file (`J.C.`), and without
 * the dot it is one (`M.H`). A product (`Node.js`) is no file in a run of
 * two names (`Python/Node.js`): a pair of technologies is named so, while
 * a product behind two names is a file in its folder (`core/pulse/Node.js`).
 */
const holdsExtension = (name: string, closed: boolean, pair: boolean): boolean => {
  if (closed && INITIALS.test(name)) return false;
  if (pair && PRODUCTS.has(name.toLowerCase())) return false;
  const dot = name.lastIndexOf(".");
  return dot > 0 && FILE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
};

/**
 * Whether names round slashes or backslashes are a path (`src/core`,
 * `src\core`, `feat/pulse-notices`) and not words (`TCP/IP`, `24/7`,
 * `Wi-Fi/Bluetooth`, `ios/android/web`, `Python/Node.js`). A run is a path
 * when it opens with a slash or a drive, starts from here or from home,
 * holds a backslash, a name with a file extension, or starts with a common
 * directory name; or, while its first name is not all capitals
 * (`TCP/IP-based` is words), holds an underscore, or a name after the
 * first joined by a hyphen. A hyphen in the first name is none: a first
 * name is often a product (`Wi-Fi/Bluetooth`, `GPT-5.4/Claude`). In a run
 * of two names a product is no file: `Python/Node.js` and `Node.js/Python`
 * are a pair of technologies, and behind no other sign they are words; a
 * run of three names or more holds a product for a file, as
 * `core/pulse/Node.js`. A directory name is matched as written. A run made
 * only of digits is a date or a fraction and is never a path. `closed`
 * says the text closes the run with a dot, which {@link firstPath} takes
 * off it: it can close the last name only.
 *
 * The number of names alone makes no path (it only limits the product
 * exception to a run of two names), so `ios/android/web` and `km/m/mm` are
 * words: a false refusal blocks an agent's write, while a miss only makes
 * the phone read a slash, and a run of plain names behind no known
 * directory is let through.
 */
function isPath(run: string, closed: boolean): boolean {
  if (DIGIT_RUN.test(run)) return false;
  const names = run.split(/[\\/]/);
  const pair = names.length === 2;
  return (
    run.includes("\\") ||
    PATH_OPEN.test(run) ||
    names.slice(0, -1).some((name) => holdsExtension(name, false, pair)) ||
    holdsExtension(names.at(-1)!, closed, pair) ||
    (!/^[A-Z0-9]+$/.test(names[0]!) &&
      (names.slice(1).some((name) => HYPHENATED.test(name)) ||
        names.some((name) => name.includes("_")))) ||
    DIRECTORIES.has(names[0]!)
  );
}

/**
 * The first dotted name of `text` that is a file name or a domain. A
 * dotted name is closed when the text goes on with a dot: the dot that
 * closes the sentence (`watch.ts.`), which on a set of initials is its
 * own (`J.C.`).
 */
const firstDotted =
  (kind: "a file name" | "a domain") =>
  (text: string): string | null => {
    for (const match of text.matchAll(EAR_DOTTED_NAME))
      if (dottedName(match[0], text[match.index + match[0].length] === ".") === kind)
        return match[0];
    return null;
  };

/**
 * The first path of `text`: the first run of names round slashes or
 * backslashes that is one. The dot that closes the sentence is no part of
 * it, so the path is named without it (`core/pulse/watch.ts.` is the path
 * `core/pulse/watch.ts`, and `src/core/pulse.` names `src/core/pulse`);
 * the run ends there, so the dot hides no extension. A dot that closes
 * the run after a set of initials is the initials' own (`x/J.C.`), and a
 * last name made of dots is kept whole (`src/..`, `lib/.`): the dots
 * belong to the path, where they stand in the sentence or at its end.
 */
const firstPath = (text: string): string | null => {
  for (const match of text.matchAll(EAR_SLASH_RUN)) {
    const last = match[0].split(/[\\/]/).at(-1)!;
    const run = DOT_NAME.test(last) ? match[0] : match[0].replace(CLOSING_DOTS, "");
    if (isPath(run, run !== match[0])) return run;
  }
  return null;
};

/** The first of `tokens` that stands in `text` as a whole word, whatever its case. */
const firstToken = (text: string, tokens: ReadonlySet<string>): string | null =>
  tokens.size === 0
    ? null
    : (ear(wholeWord([...tokens].map(escapeRegex).join("|"))).exec(text)?.[0] ?? null);

/** One rule of the ear: the fragment it refuses and what to put in words instead. */
interface EarRule {
  /** What the refusal names the fragment: "a file path". */
  readonly category: string;
  /** How the refusal ends: "name the file in words". */
  readonly words: string;
  readonly find: (text: string, tokens: ReadonlySet<string>) => string | null;
}

/**
 * The rules of the ear, in the order they are tried: the first that
 * matches names the refusal, so a text that breaks several is refused
 * once, by its first break in this order. An address comes first and an
 * e-mail address before the path or the domain it holds; a path before
 * the file name and the domain of its last name; a UUID and a word with
 * an underscore before the hash they hold; a hash before the long token
 * it is.
 */
const EAR_RULES: ReadonlyArray<EarRule> = [
  {
    category: "an address",
    words: "say where it leads in words",
    find: (text) => firstMatch(EAR_ADDRESS, text),
  },
  {
    category: "an e-mail address",
    words: "name the person in words",
    find: (text) => firstMatch(EAR_EMAIL, text),
  },
  { category: "a file path", words: "name the file in words", find: firstPath },
  { category: "a file name", words: "name the file in words", find: firstDotted("a file name") },
  { category: "a domain", words: "name the site in words", find: firstDotted("a domain") },
  { category: "an item token", words: "name the item in words", find: firstToken },
  {
    category: "an identifier",
    words: "name the thing in words",
    find: (text) => firstMatch(EAR_UUID, text),
  },
  {
    category: "an identifier",
    words: "name the thing in words",
    find: (text) => firstMatch(EAR_UNDERSCORE, text),
  },
  {
    category: "a hash",
    words: "say what the commit did in words",
    find: (text) => firstMatch(EAR_HASH, text),
  },
  {
    category: "an identifier",
    words: "name the thing in words",
    find: (text) => firstMatch(EAR_LONG_TOKEN, text),
  },
  {
    category: "a call",
    words: "say what it does in words",
    find: (text) => firstMatch(EAR_CALL, text),
  },
  {
    category: "a command-line flag",
    words: "say what it does in words",
    find: (text) => firstMatch(EAR_LONG_FLAG, text) ?? firstMatch(EAR_SHORT_FLAG, text),
  },
];

/** The rule of the ear that refuses `text` first, with the fragment it names, or `null`. */
function earProblem(
  text: string,
  tokens: ReadonlySet<string>,
): { readonly rule: EarRule; readonly fragment: string } | null {
  for (const rule of EAR_RULES) {
    const fragment = rule.find(text, tokens);
    if (fragment !== null) return { rule, fragment };
  }
  return null;
}

/** The tokens of no board: a change text checked where no board is at hand. */
export const NO_TOKENS: ReadonlySet<string> = new Set();

/**
 * Why a change text is refused (design D15; change pulse-spoken-text;
 * spec `pulse-board` "A change text is refused by an exact rule", "A
 * change text is written for the ear"), naming `field`, or `null` when it
 * is accepted. After both ends are trimmed: empty; more than
 * {@link PULSE_CHANGE_TEXT_MAX} code points; a line break; a square
 * bracket; a backtick; an address (`://`); a phrase of
 * {@link PULSE_CHANGE_PHRASES} that refers to an earlier reading,
 * case-insensitively and as a substring; then what the ear rule
 * refuses, `tokens` being the tokens of the items on the board ({@link
 * boardTokens} of `tokens.ts`): a whole word of that set, whatever its
 * case, is the token of an item. The text is stored as trimmed.
 */
export function changeTextProblem(
  value: unknown,
  tokens: ReadonlySet<string>,
  field: string = "change_text",
  max: number = PULSE_CHANGE_TEXT_MAX,
): ShapeProblem | null {
  const required = {
    field,
    message: `${field} is required: one short sentence the owner gets as a notification of this change`,
  };
  if (value === undefined) return required;
  if (typeof value !== "string") return { field, message: `${field} must be a string` };
  if (textCarriesPrivateRegion(value)) {
    return {
      field,
      message:
        `${field} holds a private region (<private> or ***PRIVATE***); the pulse board is ` +
        "shared, so keep private text out of it",
    };
  }
  const text = value.trim();
  if (text === "") return required;
  if (codePoints(text) > max)
    return {
      field,
      message: `${field} must hold at most ${max} characters (it holds ${codePoints(text)})`,
    };
  if (PULSE_LINE_BREAK_RE.test(text)) return { field, message: `${field} must be one line` };
  if (EARLIER_READING_RE.test(text))
    return {
      field,
      message: `${field} holds no square bracket, no backtick and no address: name the thing in words`,
    };
  const lower = text.toLowerCase();
  const phrase = PULSE_CHANGE_PHRASES.find((p) => lower.includes(p.toLowerCase()));
  if (phrase !== undefined)
    return {
      field,
      message: `${field} refers to an earlier reading (${JSON.stringify(phrase)}): say what changed so it stands by itself`,
    };
  const found = earProblem(text, tokens);
  if (found !== null)
    return {
      field,
      message: `${field} holds ${found.rule.category} (${found.fragment}): ${found.rule.words}`,
    };
  return null;
}

/** The work lines of a write, as the caller gave them. */
export interface LinesInput {
  readonly now?: unknown;
  readonly recent?: unknown;
  readonly next?: unknown;
  /** The sentence of the write (`lines.change_text`, change pulse-spoken-text), under the rule of a change text. */
  readonly change_text?: unknown;
  /** The sentence as it is pronounced (`lines.spoken_text`, change pulse-spoken-ear), under the rule of a spoken text. */
  readonly spoken_text?: unknown;
}

/**
 * The hint every refusal of a `spoken_text` ends with: the field is for
 * the ear, so whatever is refused is written out in words.
 */
const PRONUNCIATION_HINT =
  "write numbers and names in words as they are pronounced in the board language";

/** A refusal of a `spoken_text`: the field named, the hint appended (the one place of the rule). */
const spokenRefusal = (field: string, message: string): ShapeProblem => ({
  field,
  message: `${message}; ${PRONUNCIATION_HINT}`,
});

/** What a refused or missing `spoken_text` asks for. */
const SPOKEN_TEXT_ASK = "one short sentence for the ear saying what changed and what it concerns";

/** A mark of code or markup the ear cannot say (a backtick and square brackets are the change text's rule). */
const SPOKEN_CODE_MARK_RE = /[<>{}|=_#*@]/u;
/** Two or more exclamation or question marks in a row, in any mix, full-width forms too. */
const SPOKEN_EXCLAIM_RUN_RE = /[!?！？]{2,}/u;
/** One other punctuation mark or symbol three or more times in a row: `...`, `---`, `;;;`. */
const SPOKEN_MARK_RUN_RE = /([\p{P}\p{S}])\1{2,}/u;

/**
 * Why a `spoken_text` is refused (change pulse-spoken-ear), naming
 * `field`, or `null` when it is accepted. Every write of a change text
 * carries one, so an absent or empty one is refused as required (a record
 * an earlier release wrote without one still reads, its change text
 * spoken in its place). Every refusal of {@link changeTextProblem}
 * applies, with its limit {@link PULSE_SPOKEN_TEXT_MAX}; besides them, no
 * ASCII digit, no mark of code or markup, no run of two or more
 * exclamation or question marks, no mark three times in a row, and no
 * Latin letter when the board language's script is not Latin. Every
 * refusal names the field and ends with the hint to write numbers and
 * names in words.
 */
export function spokenTextProblem(
  value: unknown,
  language: string,
  tokens: ReadonlySet<string>,
  field: string,
): ShapeProblem | null {
  if (value === undefined) return spokenRefusal(field, `${field} is required: ${SPOKEN_TEXT_ASK}`);
  if (typeof value !== "string") return spokenRefusal(field, `${field} must be a string`);
  const text = value.trim();
  if (text === "") return spokenRefusal(field, `${field} is required: ${SPOKEN_TEXT_ASK}`);
  if (textCarriesPrivateRegion(value))
    return spokenRefusal(
      field,
      `${field} holds a private region (<private> or ***PRIVATE***); the pulse board is ` +
        "shared, so keep private text out of it",
    );
  const problem = changeTextProblem(text, tokens, field, PULSE_SPOKEN_TEXT_MAX);
  if (problem !== null) return spokenRefusal(field, problem.message);
  const digit = /[0-9]/.exec(text);
  if (digit !== null)
    return spokenRefusal(field, `${field} holds a digit (${digit[0]}): write numbers and names`);
  const mark = SPOKEN_CODE_MARK_RE.exec(text);
  if (mark !== null)
    return spokenRefusal(field, `${field} holds a mark of code (${mark[0]}): say it in words`);
  const exclaim = SPOKEN_EXCLAIM_RUN_RE.exec(text);
  if (exclaim !== null)
    return spokenRefusal(
      field,
      `${field} holds a run of exclamation or question marks (${exclaim[0]}): end with one mark`,
    );
  const run = SPOKEN_MARK_RUN_RE.exec(text);
  if (run !== null)
    return spokenRefusal(
      field,
      `${field} holds the same mark three times or more (${run[0]}): write one mark or words`,
    );
  // Compatible forms count as the letter they render: NFKC first, then
  // the whole Unicode Latin script, not ASCII letters alone.
  const normalized = text.normalize("NFKC");
  if (!pulseLatinScript(language)) {
    const latin = /\p{Script=Latin}/u.exec(normalized);
    if (latin !== null) return spokenRefusal(field, `${field} holds a Latin letter (${latin[0]})`);
  }
  return null;
}

/** The most code points a summary's first sentence holds to be spoken after a fixed sentence. */
export const PULSE_SPOKEN_SUMMARY_MAX = 140;

/**
 * A sentence end: a full stop, an exclamation mark, a question mark or an
 * ellipsis (or a full-width form) followed by white space or the end. A
 * colon or a semicolon ends no sentence, and neither does a dot inside a
 * word (`v2.5.2`).
 */
const SENTENCE_END_RE = /[.!?…。．！？](?=\s|$)/u;

/** A summary's first sentence, its end mark included; the whole summary when it holds no end. */
export function firstSentence(summary: string): string {
  const text = summary.trim();
  const end = SENTENCE_END_RE.exec(text);
  return end === null ? text : text.slice(0, end.index + end[0].length);
}

/**
 * What a voice says for a change whose sentence the product wrote (change
 * pulse-spoken-ear): short, so the ear learns that there is an update and
 * what it is about. The fixed sentence, then the first sentence of the
 * item's summary when it holds at most {@link PULSE_SPOKEN_SUMMARY_MAX}
 * code points; a longer first sentence is never cut, the fixed sentence is
 * spoken alone. Only what a voice says is short: every field of the item
 * stays whole (change pulse-whole-item).
 */
export function spokenFixedSentence(sentence: string, summary: string): string {
  return spokenFixedParts(sentence, summary).spoken;
}

/**
 * {@link spokenFixedSentence} with its parts (change pulse-sentence-key):
 * `spoken`, and `spoken_summary`, what `spoken` carries after the fixed
 * sentence and one space, `null` when the fixed sentence is spoken alone.
 */
export function spokenFixedParts(
  sentence: string,
  summary: string,
): { readonly spoken: string; readonly spoken_summary: string | null } {
  const first = firstSentence(summary);
  return first !== "" && codePoints(first) <= PULSE_SPOKEN_SUMMARY_MAX
    ? { spoken: `${sentence} ${first}`, spoken_summary: first }
    : { spoken: sentence, spoken_summary: null };
}

/**
 * The one rule of what a voice says for a change (change
 * pulse-spoken-ear), shared by the fresh diff and every queue an earlier
 * release wrote, so the two never drift. Takes the sentence as the fold
 * or the snapshot entry holds it, and the item's summary:
 *
 *  - a change the owner's mark of a notice seen made (`via: "seen"`) is
 *    silent: `spoken` is `null`, whatever the sentence says, while
 *    `spoken_text` and `text` stand unchanged;
 *  - a fixed sentence (the product's template, marked where the text was
 *    chosen) is spoken with the summary's short first sentence after it
 *    ({@link spokenFixedSentence});
 *  - any other sentence is spoken as it stands, `spoken_text` first.
 *
 * `spoken_summary` is what `spoken` carries after the fixed sentence and
 * one space (change pulse-sentence-key), `null` when it carries nothing
 * after it or the sentence is the writer's.
 */
export function spokenOfChange(
  change: {
    readonly text: string;
    readonly spoken_text: string | null;
    readonly fixed: boolean;
    readonly via?: "seen" | null;
  },
  summary: string,
): {
  readonly spoken_text: string | null;
  readonly spoken: string | null;
  readonly spoken_summary: string | null;
} {
  if (change.via === "seen")
    return { spoken_text: change.spoken_text, spoken: null, spoken_summary: null };
  return change.fixed
    ? { spoken_text: null, ...spokenFixedParts(change.text, summary) }
    : {
        spoken_text: change.spoken_text,
        spoken: change.spoken_text ?? change.text,
        spoken_summary: null,
      };
}

/**
 * Why the work lines are refused, naming the place (`lines.now`,
 * `lines.recent[1]`), or `null`. `now` may be `null` or absent (none);
 * `recent` and `next` hold at most three lines each.
 */
export function linesProblem(lines: LinesInput): ShapeProblem | null {
  if (lines.now !== undefined && lines.now !== null) {
    const problem = textProblem("line", lines.now, "lines.now");
    if (problem !== null) return problem;
  }
  for (const part of ["recent", "next"] as const) {
    const list = lines[part];
    if (list === undefined) continue;
    const field = `lines.${part}`;
    if (!Array.isArray(list)) return { field, message: `${field} must be a list of lines` };
    if (list.length > PULSE_LINES_MAX) {
      return { field, message: `${field} holds at most ${PULSE_LINES_MAX} lines` };
    }
    for (const [index, line] of list.entries()) {
      const problem = textProblem("line", line, `${field}[${index}]`);
      if (problem !== null) return problem;
    }
  }
  return null;
}
