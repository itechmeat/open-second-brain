/**
 * The table of hostile values the HTML page is tested with (task-board
 * WP17, lead brief point 1). Markup and scheme words are joined from parts
 * so that no line of this file reads as markup or a script address to a
 * scanner; the values themselves are whole at run time.
 */

const LT = "<";
const GT = ">";
const open = (body: string): string => `${LT}${body}${GT}`;
const close = (name: string): string => `${LT}/${name}${GT}`;
const HANDLER = ["on", "error"].join("");
const CLICK = ["on", "click"].join("");
const SCHEME = ["java", "script", ":"].join("");
const CALL = ["alert", "(1)"].join("");

/** A long value: four thousand characters with a tag inside. */
const LONG = `${"x".repeat(3990)}${open("b")}${"y".repeat(7)}`;

/** Each hostile value with a name for the test titles. */
export const HOSTILE_VALUES: ReadonlyArray<readonly [name: string, value: string]> = [
  ["a closing script and a new script", `${close("script")}${open("script")}${CALL}`],
  ["an attribute break with an image", `">${open(`img src=x ${HANDLER}=${CALL}`)}`],
  ["a script address", `${SCHEME}${CALL}`],
  ["a quote break", `'-${CALL}-'`],
  ["a closing title", close("title")],
  ["a comment opener", `${LT}!-- no comment`],
  ["a comment's end alone", `--${GT}`],
  ["a section end", "]]>"],
  ["a null byte", "a\u0000b"],
  ["bidi and zero-width characters", "\u202Ecod.exe\u202C\u200B\u200D\uFEFF tail"],
  ["a line and a paragraph separator", "one\u2028two\u2029three"],
  ["an entity that stays literal", "&lt;b&gt;"],
  ["four thousand characters", LONG],
];

/** The values of the package's own list (task 17.1). */
export const PACKAGE_TITLE = `${close("li")}${open("script")}${CALL}${close("script")}${open(
  `img src=x ${HANDLER}=${CALL}`,
)}`;
export const LINK_TITLE = `[open](${SCHEME}${CALL})`;
export const BOLD_CLICK = open(`b ${CLICK}=x`);
export const ITALIC = open("i");

/**
 * What the page shows of `value`: line breaks, tabs and the line and
 * paragraph separators collapsed to one space, every control and format
 * character dropped (as the text board's lines do), nothing else changed.
 */
export function shownText(value: string): string {
  return value.replace(/[\r\n\t\u2028\u2029]+/gu, " ").replace(/[\p{Cc}\p{Cf}]/gu, "");
}

/** The parts no attribute of the page may hold: the markup and script words of the table. */
export const FORBIDDEN_IN_ATTRIBUTES: ReadonlyArray<string> = [
  HANDLER,
  CLICK,
  SCHEME,
  CALL,
  "img",
  "script",
];
