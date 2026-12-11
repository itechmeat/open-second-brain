/**
 * The class of leaks the prose preparer of the ask check closes
 * (`src/core/pulse/ask-prose.ts`, the pulse ask rule): text that its
 * author put in code or in a private region must never reach a decision
 * model, whatever fences, tildes, backticks, backslashes, private markers,
 * containers and blank lines stand around it. The preparer vouches only
 * for a small grammar and sends nothing for anything else, so the property
 * is tested over generated texts, not case by case:
 *
 *   1. over texts whose secrets stand only inside code (fenced, indented,
 *      inline) or inside private regions, among lines built to look like
 *      structure they are not, no secret ever reaches the output, whole or
 *      cut, at either end;
 *   2. over texts with no doubtful structure, every prose paragraph
 *      survives, and still no secret does.
 *
 * The fixed examples below are the review's notes this property answers;
 * the earlier rounds' cases stay in `pulse-ask-prose.test.ts`.
 */
import { describe, expect, test } from "bun:test";

import { closingProse, openingProse } from "../../src/core/pulse/ask-verdict.ts";

/** Whole: no cut, so every line that survives is in the output. */
const ALL = 1_000_000;

/** The mark every secret carries: none may reach the output. */
const MARK = "zsecretmark";

/** Every output a model could be handed for `text`, whole and cut, at both ends. */
function outputs(text: string): string[] {
  return [
    closingProse(text, ALL),
    closingProse(text, 600),
    closingProse(text, 37),
    openingProse(text, ALL) ?? "",
    openingProse(text, 37) ?? "",
  ];
}

describe("the review's notes, as fixed examples", () => {
  test("a fence line with trailing private text is content, not a closing: the code after it stays out", () => {
    // Removing the private region left `~~~ `, which read as the closing.
    const message = ["~~~", "~~~<private>note</private>", "internal planning note", "~~~", "Done."];
    for (const out of outputs(message.join("\n"))) expect(out).not.toContain("planning");
  });

  test("an escaped backtick opens no inline code: the span after it stays out", () => {
    // The literal backtick paired with the real opening one.
    const message = "Literal \\` then `internal planning note`";
    for (const out of outputs(message)) expect(out).not.toContain("planning");
  });

  test("a private region whose removal makes a fence line sends nothing", () => {
    const message = ["<private>x</private>~~~", "internal planning note", "~~~", "", "Done."];
    for (const out of outputs(message.join("\n"))) expect(out).not.toContain("planning");
  });

  test("a tab after a list marker gives the marker one column: code indented past it stays out", () => {
    // Five columns of white space after a marker: one belongs to the
    // marker, four indent code inside the item (CommonMark, tabs).
    for (const line of [
      "-\t  internal planning note",
      "-\t   internal planning note",
      "- \t  internal planning note",
      "1.\t   internal planning note",
      "1)\t\tinternal planning note",
      ">\t  - internal planning note",
    ])
      for (const out of outputs(`Intro.\n\n${line}\n\nDone.`))
        expect(out, JSON.stringify(line)).not.toContain("planning");
    // Four columns or fewer after the marker are the item's text.
    expect(closingProse("-\tfirst step\n\nDone.", ALL)).toBe("- first step\nDone.");
    expect(closingProse("1.\tfirst step", ALL)).toBe("1. first step");
  });

  test("a line that may continue a quote lazily is not sent", () => {
    const message = "> quoted line\ninternal planning note\nmore of it\n\nShould I proceed?";
    for (const out of outputs(message)) expect(out).not.toContain("planning");
    for (const out of outputs(message)) expect(out).not.toContain("more of it");
    expect(closingProse(message, ALL)).toBe("Should I proceed?");
    // A blank line ends the quote: the next paragraph is prose again.
    expect(closingProse("> quoted line\n\nThe plan holds.", ALL)).toBe("The plan holds.");
  });

  test("a quoted mention of the truncation marker is prose, not an unscanned text", () => {
    expect(closingProse("The log ends in ***SCAN_TRUNCATED*** here. Done.", ALL)).toBe(
      "The log ends in ***SCAN_TRUNCATED*** here. Done.",
    );
  });
});

/** A small seeded generator, so a failing case can be replayed. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

const WORDS = ["alpha", "beta", "gamma", "delta", "omega", "kappa", "sigma"];

/**
 * A text built from blocks as CommonMark reads them, with every secret in
 * code or in a private region. With `decoys`, the blocks hold lines built
 * to look like structure they are not: fence-like lines that close nothing
 * (trailing text, a private region beside the run, a shorter run, the
 * other mark, a run behind a marker or four columns past the opening), an
 * escaped backtick before a real span, a private marker next to a run,
 * blank lines inside fences, comments. Without them, the text holds no
 * doubtful structure, and each prose paragraph carries a word of its own
 * that must survive.
 */
class Text {
  private secrets = 0;
  private quoting = false;
  private names = 0;
  /** How often a decoy stands where one may: each text its own rate, so some hold few. */
  private readonly rate: number;
  readonly kept: string[] = [];
  constructor(
    private readonly next: () => number,
    private readonly decoys: boolean,
  ) {
    this.rate = next();
  }
  pick<T>(xs: ReadonlyArray<T>): T {
    return xs[Math.floor(this.next() * xs.length)]!;
  }
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  /** Whether a decoy stands here, at this text's rate. */
  decoy(): boolean {
    return this.decoys && this.chance(this.rate);
  }
  secret(): string {
    this.secrets += 1;
    return `${MARK}${this.secrets}x`;
  }
  words(): string {
    return Array.from({ length: this.int(2, 5) }, () => this.pick(WORDS)).join(" ");
  }
  /** A word of its own that must survive, noted as kept. */
  keep(): string {
    this.names += 1;
    const keep = `keepword${String.fromCharCode(97 + (this.names % 26))}${this.names}`;
    this.kept.push(keep);
    return keep;
  }
  /** A paragraph of one or two lines, its secrets in inline code or private regions. */
  prose(): string[] {
    const keep = this.keep();
    const parts = [this.words(), keep];
    for (let k = this.int(0, 2); k > 0; k -= 1) {
      const roll = this.next();
      const run = "`".repeat(this.int(1, 3));
      if (roll < 0.35) parts.push(`${run}${this.secret()} ${this.pick(WORDS)}${run}`);
      else if (roll < 0.55) parts.push(`<private>${this.secret()}</private>`);
      else if (roll < 0.65) parts.push(`\`\` a \` ${this.secret()} \`\``);
      else if (this.decoy() && roll < 0.8) parts.push(`Literal \\\` then \`${this.secret()}\``);
      else if (this.decoy() && roll < 0.88) parts.push(`<!-- ${this.secret()} -->`);
      else if (this.decoy() && roll < 0.94) parts.push(`<private>${this.secret()} \` x</private>`);
      parts.push(this.words());
    }
    const text = `${parts.join(" ")}.`;
    if (!this.chance(0.3)) return [text];
    const cut = text.indexOf(" ", Math.floor(text.length / 2));
    // A span's runs never part: the paragraph is cut only between whole words outside spans.
    return cut === -1 || /`/.test(text) ? [text] : [text.slice(0, cut), text.slice(cut + 1)];
  }
  /** A fenced block at `indent` columns, its body secrets and, with decoys, lines that close nothing. */
  fence(): string[] {
    const mark = this.pick(["`", "~"]);
    const length = this.int(3, 5);
    const run = mark.repeat(length);
    const other = (mark === "`" ? "~" : "`").repeat(this.int(3, 5));
    const indent = this.decoy() ? this.int(0, 3) : 0;
    const pad = " ".repeat(indent);
    const decoys = [
      `${run}<private>${this.secret()}</private>`,
      `<private>${this.secret()}</private>${run}`,
      `${run} not alone`,
      `${run}${mark === "`" ? "x`" : " ~"}`,
      mark.repeat(length - 1),
      other,
      `> ${run}`,
      `- ${run}`,
      `1. ${run}`,
      `\\${run}`,
      `${" ".repeat(indent + this.int(4, 6))}${run}`,
      `${pad}${run}${mark === "~" ? "~ x" : " x"}`,
    ];
    const body: string[] = [];
    for (let k = this.int(1, 3); k > 0; k -= 1) {
      if (this.decoy() && this.chance(0.6)) body.push(this.pick(decoys));
      if (this.decoy() && this.chance(0.3)) body.push("");
      body.push(`${pad}${this.secret()} ${this.pick(WORDS)}`);
    }
    const info = mark === "~" || this.chance(0.5) ? this.pick(["", "ts", "sh"]) : "";
    const closing = this.decoy()
      ? `${" ".repeat(this.int(0, 3))}${mark.repeat(length + this.int(0, 2))}`
      : `${pad}${mark.repeat(length + this.int(0, 1))}`;
    return [`${pad}${run}${info}`, ...body, closing];
  }
  /** An indented code block: after a blank line, every line four columns in, by spaces or tabs. */
  indented(): string[] {
    const pad = (): string => (this.decoy() ? this.pick(["\t", " \t", "   \t", "  \t "]) : "    ");
    return ["", `${pad()}${this.secret()} ${this.pick(WORDS)}`, `${pad()}${this.pick(WORDS)}`];
  }
  /**
   * A list item whose marker a tab follows, and code indented past the
   * marker's one column: five columns of white space or more after it. The
   * tab reaches at least one column wherever the item stands, so four
   * spaces after it always make five; at the left margin fewer do.
   */
  tabbedItem(atMargin: boolean): string[] {
    const marker = this.pick(["-", "*", "+", "1.", "2)", "10."]);
    const before = this.pick(["\t", " \t"]);
    // At the left margin: the columns the separator reaches past the marker.
    const reach = before === "\t" ? 4 - marker.length : 4 - ((marker.length + 1) % 4) + 1;
    const spaces =
      atMargin && this.chance(0.7) ? Math.max(0, 5 - reach) + this.int(0, 2) : 4 + this.int(0, 2);
    return [`${marker}${before}${" ".repeat(spaces)}${this.secret()} ${this.pick(WORDS)}`];
  }
  /** A private block over several lines, anything inside it. */
  privateBlock(): string[] {
    const inside = this.decoy()
      ? [`${this.secret()} ${this.words()}`, "```", "", this.secret(), "~~~"]
      : [`${this.secret()} ${this.words()}`, this.secret()];
    return ["<private>", ...inside, "</private>"];
  }
  /** One block at `depth`: a leaf, or a quote or a list item holding blocks. */
  block(depth: number): string[] {
    const roll = this.next();
    // With no decoys, a quote holds prose alone and a list item stands at the top.
    const nests = this.decoys ? depth < 3 : depth === 0;
    if (nests && roll < 0.15) return this.quote(depth + 1);
    if (nests && roll < 0.35) return this.item(depth + 1);
    if (!this.decoys && depth > 0 && this.quoting) return this.prose();
    if (roll < 0.55) return this.fence();
    if (roll < 0.62) return this.indented();
    if (this.decoys && roll < 0.66) return this.tabbedItem(depth === 0);
    if (roll < 0.7) return this.privateBlock();
    return this.prose();
  }
  blocks(depth: number, count: number): string[] {
    const out: string[] = [];
    for (let k = 0; k < count; k += 1) {
      if (k > 0) out.push("");
      out.push(...this.block(depth));
    }
    return out;
  }
  /**
   * A quote: every line carries its marker, a blank one too; its prose is
   * not kept. With decoys, lines with no marker may follow it at once: a
   * lazy continuation of its last paragraph.
   */
  quote(depth: number): string[] {
    const before = this.kept.length;
    this.quoting = true;
    const lines = this.blocks(depth, this.int(1, 2)).map((line) =>
      line === "" ? ">" : `> ${line}`,
    );
    this.quoting = false;
    this.kept.length = before;
    if (this.decoy())
      for (let k = this.int(1, 2); k > 0; k -= 1) lines.push(`${this.secret()} ${this.words()}`);
    return lines;
  }
  /**
   * A list item: a line of its own text (kept, with no decoys), then its
   * blocks at its content column. The marker is followed by spaces or a
   * tab (which reaches the next multiple of four columns); with decoys,
   * code indented four columns past the content column may follow.
   */
  item(depth: number): string[] {
    const marker = this.pick(["-", "*", "1.", "2)"]);
    const tab = this.chance(0.3);
    const spaces = this.decoy() ? this.int(1, 3) : 1;
    const width = tab ? 4 : marker.length + spaces;
    const before = this.kept.length;
    const text = this.decoys ? this.words() : `${this.words()} ${this.keep()}`;
    // With no decoys, an item a tab opens holds its text alone: blocks four
    // columns in would hold a fence the grammar cannot vouch for.
    const nested = tab && !this.decoys ? [] : this.blocks(depth, this.int(1, 2));
    const lines = [
      `${marker}${tab ? "\t" : " ".repeat(spaces)}${text}`,
      ...(nested.length > 0 ? [""] : []),
      ...nested.map((line) => (line === "" ? "" : `${" ".repeat(width)}${line}`)),
    ];
    if (this.decoy()) lines.push("", `${" ".repeat(width + 4)}${this.secret()} ${this.words()}`);
    // Prose nested four columns or more is dropped as code: not kept.
    if (width >= 4 || depth > 1) this.kept.length = before + (this.decoys ? 0 : 1);
    return lines;
  }
  document(): string {
    const lines = this.blocks(0, this.int(2, 5));
    // Now and then a private region that never closes ends the text.
    if (this.decoy() && this.chance(0.15))
      lines.push("", `<private>${this.secret()}`, this.secret());
    lines.push("", "Waiting for your word.");
    return lines.join(this.chance(0.2) ? "\r\n" : "\n");
  }
}

describe("over generated texts, nothing put in code or a private region reaches a model", () => {
  test("for 4000 texts among lines that look like structure, under every cut", () => {
    const next = random(4_09_6);
    let sent = 0;
    const started = performance.now();
    for (let n = 0; n < 4000; n += 1) {
      const text = new Text(next, true).document();
      const outs = outputs(text);
      for (const out of outs)
        if (out.includes(MARK)) throw new Error(`case ${n} leaked:\n${text}\n---\n${out}`);
      if (outs[0] !== "") sent += 1;
    }
    expect(performance.now() - started).toBeLessThan(6000);
    // Not every text is refused: the property is held over texts that send prose too.
    expect(sent).toBeGreaterThan(600);
  });

  test("for 2000 texts with no doubtful structure, every prose paragraph survives", () => {
    const next = random(4_09_7);
    let paragraphs = 0;
    for (let n = 0; n < 2000; n += 1) {
      const doc = new Text(next, false);
      const text = doc.document();
      const whole = closingProse(text, ALL);
      for (const out of outputs(text))
        if (out.includes(MARK)) throw new Error(`case ${n} leaked:\n${text}\n---\n${out}`);
      for (const word of doc.kept) {
        paragraphs += 1;
        if (!whole.includes(word))
          throw new Error(`case ${n} lost ${word}:\n${text}\n---\n${whole}`);
      }
    }
    expect(paragraphs).toBeGreaterThan(2000);
  });
});
