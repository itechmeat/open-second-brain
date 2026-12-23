/**
 * What of a message a decision model may read (`src/core/pulse/ask-prose.ts`,
 * the pulse ask rule): the earlier review rounds' cases as fixed examples
 * (the fence reading of the question-mark rule beside what the model is
 * sent, which is nothing where the grammar cannot vouch for a text),
 * inline code by whole runs, linear time on crafted messages, and, over
 * many generated messages, nothing that stands between a real fence pair,
 * inside a private region or inside an inline code span ever reaches the
 * output. The property over the whole class is
 * `pulse-ask-prose-property.test.ts`.
 */
import { describe, expect, test } from "bun:test";

import { questionLines } from "../../hooks/lib/pulse-ask-check.ts";
import { ASK_TEXT_MAX_CHARS, closingParts } from "../../src/core/pulse/ask-prose.ts";
import { REDACTION_PLACEHOLDER } from "../../src/core/redactor.ts";
import { fencedLineMask } from "../../src/core/pulse/ask-verdict.ts";
import { closingProse, openingProse } from "../helpers/pulse-ask-model.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { expectLinear, LINEAR_TEST_TIMEOUT_MS } from "../helpers/linear-time.ts";

/** Whole: no cut, so every line that survives is in the output. */
const ALL = 1_000_000;

describe("the fence reading of the question-mark rule, and what the model is sent", () => {
  test("a run six columns past a fence opened at three: the model is sent nothing; the question-mark rule closes it only inside a list item", () => {
    // At the top level the run is code; inside a list item whose content
    // starts at column three it closes the fence. The grammar cannot tell
    // the two apart, so nothing is sent. The question-mark rule reads the
    // container the lines before established.
    const fence = [
      "   ```",
      "const hidden = 1;",
      "      ```",
      "confidential continuation",
      "   ```",
      "",
      "Waiting for your word.",
    ];
    const message = fence.join("\n");
    expect(closingProse(message, ALL)).toBe("");
    // No list item before it: the fence is the top level's, and the run is code.
    expect(fencedLineMask(fence)).toEqual([true, true, true, true, true, false, false]);
    expect(questionLines(message.replace("continuation", "continuation?"))).toEqual([]);
    // Inside a list item whose content starts at column three: a closing,
    // and the last run opens a fence that never closes.
    const listed = ["1. The patch:", "", ...fence];
    expect(fencedLineMask(listed)).toEqual([
      false,
      false,
      true,
      true,
      true,
      false,
      true,
      true,
      true,
    ]);
    expect(questionLines(listed.join("\n").replace("continuation", "continuation?"))).toEqual([
      "confidential continuation?",
    ]);
    // A list item ended by an unindented paragraph after a blank line no longer holds it.
    const ended = ["1. The patch:", "", "Then this.", "", ...fence];
    expect(fencedLineMask(ended).slice(4)).toEqual([true, true, true, true, true, false, false]);
  });

  test("a run past every reading's reach is content for the question-mark rule; for the model a nested fence-like line is doubt", () => {
    const message = ["   ```", "   x", "       ```", "   still code", "   ```", "prose"].join("\n");
    expect(fencedLineMask(message.split("\n"))).toEqual([true, true, true, true, true, false]);
    expect(closingProse(message, ALL)).toBe("");
    // Without the fence-like line the grammar holds and the prose is sent.
    expect(closingProse(message.replace("       ```\n", ""), ALL)).toBe("prose");
  });

  test("a fence opened at no indentation closes at three for the question-mark rule; the model is sent only a closing at its opening's column", () => {
    const message = ["```", "code", "   ```", "visible prose"].join("\n");
    expect(fencedLineMask(message.split("\n"))).toEqual([true, true, true, false]);
    expect(closingProse(message, ALL)).toBe("");
    expect(closingProse(message.replace("   ```", "```"), ALL)).toBe("visible prose");
  });

  test("a closing left of its opening closes the fence for the question-mark rule (review note), and the model is sent nothing", () => {
    const message = ["  ```", "code", "```", "", "Which schema should I keep?"].join("\n");
    expect(fencedLineMask(message.split("\n"))).toEqual([true, true, true, false, false]);
    expect(questionLines(message)).toEqual(["Which schema should I keep?"]);
    expect(closingProse(message, ALL)).toBe("");
    // A six-column run inside a top-level fence stays code.
    expect(fencedLineMask(["```", "      ```", "still code", "```", "after"])).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
  });

  test("a fence in a list item closes at its content column; a line left of it ends the item and the fence", () => {
    expect(fencedLineMask(["- ```", "  code", "  ```", "prose"])).toEqual([
      true,
      true,
      true,
      false,
    ]);
    // The item ends at the line left of it, which opens a fence of its own.
    expect(fencedLineMask(["- ```", "  code", "```", "still code", "  ```", "prose"])).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
    // A fence behind a list marker is outside the grammar: nothing is sent.
    expect(closingProse(["- ```", "  code", "  ```", "prose"].join("\n"), ALL)).toBe("");
  });
});

describe("the scanner's invariants", () => {
  test("inside an open fence no container marker is read: a quoted run closes nothing", () => {
    const message = ["```", "code", "> ```", "confidential continuation", "```", "", "Done."].join(
      "\n",
    );
    expect(fencedLineMask(message.split("\n"))).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
      false,
    ]);
    // For the model a fence-like run behind a marker inside a fence is doubt.
    expect(closingProse(message, ALL)).toBe("");
  });

  test("a fence opened in a quote closes only in that quote; a line out of the quote ends it", () => {
    expect(fencedLineMask(["> ```", "> code", "> ```", "after"])).toEqual([
      true,
      true,
      true,
      false,
    ]);
    // Out of the quote the quote ends, and the line opens a fence of its own.
    expect(fencedLineMask(["> ```", "> code", "```", "after"])).toEqual([true, true, true, true]);
  });

  test("indentation is measured on the raw line: an indented list marker line is not prose", () => {
    const message = ["Intro.", "", "    - purple elephant", "    1. step", "", "Done."].join("\n");
    expect(closingProse(message, ALL)).toBe("Intro.\nDone.");
  });
});

describe("invariant 6: a cut only shortens text already sanitised", () => {
  test("a cut that would part a label from its value leaves no value: the redactor reads the whole text first", () => {
    // Laid out so a cut 2400 characters from the end lands right after the label.
    // The label is held apart so no secret scanner reads its length as a value.
    const label = "password:";
    const text = `${label} plain-value token:${" w".repeat(1189)} ab`;
    expect(text.length - label.length).toBe(2400);
    for (const cut of [600, 37, ALL]) {
      expect(closingProse(text, cut), String(cut)).not.toContain("plain-value");
      expect(openingProse(text, cut) ?? "", String(cut)).not.toContain("plain-value");
    }
  });

  test("a label that ends a line is read with its value on the next line", () => {
    expect(closingProse("The new one:\npassword:\nhunter2 is set.", ALL)).not.toContain("hunter2");
  });

  test("a label and its value parted by a line break are redacted as the model reads them, on one line", () => {
    for (const text of [
      "The key\napi_key\n: hunter2 is set.",
      "Run it with --password\nhunter2 then.",
      "api_key:\f\nhunter2 later.",
      "token\n\u000b: hunter2 later.",
    ])
      for (const cut of [ALL, 600, 37]) {
        expect(closingProse(text, cut), JSON.stringify(text)).not.toContain("hunter2");
        expect(openingProse(text, cut) ?? "", JSON.stringify(text)).not.toContain("hunter2");
      }
  });

  test("a block of indented value lines is hidden whole, a blank line inside it included", () => {
    for (const label of ["password", "api_key", "token"]) {
      const text = `The settings:\n\n${label}: |\n  alpha7\n\n  beta7\n\nWaiting for your word.`;
      for (const read of [closingProse(text, ALL), openingProse(text, ALL) ?? ""]) {
        expect(read, JSON.stringify(text)).not.toContain("alpha7");
        expect(read, JSON.stringify(text)).not.toContain("beta7");
        expect(read, JSON.stringify(text)).toContain("Waiting for your word.");
      }
    }
  });

  test("a value hidden on its own line keeps the closing sentence on the next line", () => {
    for (const head of ["password: sample7", "api_key = sample7", "--token sample7"]) {
      const text = `${head}\nWaiting for your word.`;
      const read = closingProse(text, ALL);
      expect(read, JSON.stringify(text)).not.toContain("sample7");
      expect(read, JSON.stringify(text)).toContain("Waiting for your word.");
    }
  });

  test("a quoted value that never closes hides its next line too, under every kind of label", () => {
    // The first run reads such a value to the end of its line; the
    // flattening joins the next line to it. Each sample is split after its
    // opening quote so no secret scanner reads a value in the source.
    for (const head of [
      fakeCredential('password: "', "abc7"),
      fakeCredential("password: '", "abc7"),
      fakeCredential('DB_PASSWORD: "', "abc7"),
      fakeCredential('password="', "abc7"),
      fakeCredential('export PASSWORD="', "abc7"),
      fakeCredential('--password "', "abc7"),
      fakeCredential('SECRET_KEY="', "abc7"),
      fakeCredential('{"password": "', "abc7"),
      fakeCredential('{"db_password": "', "abc7"),
      fakeCredential('password: "', ""),
      // An escaped quote is no close, nor is a doubled single quote.
      fakeCredential('password: "', 'abc7 \\"'),
      fakeCredential('password="', 'abc7 \\"'),
      fakeCredential("password: '", "abc7''s"),
    ]) {
      for (const text of [`${head}\nrest7 more`, `${head}\n  rest7 more`]) {
        for (const read of [closingProse(text, ALL), openingProse(text, ALL) ?? ""]) {
          expect(read, JSON.stringify(text)).not.toContain("abc7");
          expect(read, JSON.stringify(text)).not.toContain("rest7");
        }
      }
    }
  });

  test("a quoted value read to an escaped quote on a later line leaves no blank line that parts its rest", () => {
    const text = fakeCredential('password: "', 'abc7\nmid7 \\"\nrest7 more');
    for (const read of [closingProse(text, ALL), openingProse(text, ALL) ?? ""]) {
      for (const part of ["abc7", "mid7", "rest7"]) expect(read, part).not.toContain(part);
    }
  });

  test("a value on its label's line continued on deeper-indented lines is hidden whole", () => {
    for (const head of ["password: sample7", "- api_key: sample7", "token = sample7"]) {
      const text = `${head}\n  rest7 more\n    deeper7\nWaiting for your word.`;
      for (const read of [closingProse(text, ALL), openingProse(text, ALL) ?? ""]) {
        for (const part of ["sample7", "rest7", "deeper7"]) {
          expect(read, JSON.stringify(text)).not.toContain(part);
        }
        expect(read, JSON.stringify(text)).toContain("Waiting for your word.");
      }
    }
  });
});

describe("the third review: placeholders the answer holds, and values wrapped after their label", () => {
  const PH = REDACTION_PLACEHOLDER;

  test("a placeholder the answer itself holds hides nothing: the closing line under it is sent", () => {
    for (const head of [`Done. ${PH}`, `Done. "${PH}"`, `The log said ${PH}`]) {
      const text = `${head}\n  Waiting for your word.`;
      const parts = closingParts(text, ALL);
      expect(parts.closing, JSON.stringify(text)).toContain("Waiting for your word.");
      expect(parts.lastLine, JSON.stringify(text)).toContain("Waiting for your word.");
    }
  });

  test("a placeholder that stands as a label's value still hides the lines indented under it", () => {
    for (const head of [`password: ${PH}`, `--token ${PH}`, fakeCredential("api_key=", PH)]) {
      const text = `${head}\n  rest7 more\nWaiting for your word.`;
      const read = closingProse(text, ALL);
      expect(read, JSON.stringify(text)).not.toContain("rest7");
      expect(read, JSON.stringify(text)).toContain("Waiting for your word.");
    }
  });

  test("a word in the answer that looks like the marker or the probe changes nothing", () => {
    for (const word of ["q7probe", "q7held", "q7held0", "q7probe0"]) {
      const kept = closingProse(`Done ${word}. ${PH}\n  Waiting for your word.`, ALL);
      expect(kept, word).toContain("Waiting for your word.");
      const hidden = closingProse(`${word} --password\n  sample7 tail7\n\nWaiting.`, ALL);
      expect(hidden, word).not.toContain("sample7");
      expect(hidden, word).not.toContain("tail7");
      expect(hidden, word).toContain("Waiting.");
    }
  });

  test("a value wrapped over the lines after a label that ends its line is never sent", () => {
    for (const label of [
      "--password",
      "Run it with --token",
      fakeCredential("PASS", "WORD="),
      "api_key =",
      "password:",
      "Authorization: Bearer",
      "SECRET_KEY=",
    ]) {
      for (const wrap of [
        "\n  sample7\n  tail7 more",
        "\nsample7\ntail7 more",
        "\n    sample7 tail7",
      ]) {
        const text = `${label}${wrap}\n\nWaiting for your word.`;
        for (const read of [closingProse(text, ALL), openingProse(text, ALL) ?? ""]) {
          expect(read, JSON.stringify(text)).not.toContain("sample7");
          expect(read, JSON.stringify(text)).not.toContain("tail7");
          expect(read, JSON.stringify(text)).toContain("Waiting for your word.");
        }
      }
    }
  });

  test("over generated paragraphs, no part of a wrapped value survives and the next paragraph does", () => {
    const LABELS = [
      "--password",
      "--api-key",
      fakeCredential("PASS", "WORD="),
      "token =",
      "secret:",
      "Authorization: Bearer",
      "DB_PASSWORD=",
      "q7probe --token",
    ];
    const next = random(0x2026_1216);
    const pick = <T>(xs: ReadonlyArray<T>): T => xs[Math.floor(next() * xs.length)]!;
    for (let n = 0; n < 400; n += 1) {
      const parts: string[] = [];
      const lines: string[] = [];
      for (let k = 1 + Math.floor(next() * 3); k > 0; k -= 1) {
        const words = Array.from({ length: 1 + Math.floor(next() * 3) }, () => {
          const part = `wv${n}x${parts.length}q`;
          parts.push(part);
          return part;
        });
        lines.push(`${pick(["", "  ", "    ", "\t"])}${words.join(" ")}`);
      }
      const lead = pick(["", "Set it: ", "Then run "]);
      const text = `${lead}${pick(LABELS)}\n${lines.join("\n")}\n\nClosing ${n} words.`;
      const read = closingProse(text, ALL);
      for (const part of parts) {
        if (read.includes(part))
          throw new Error(`${part} sent: ${JSON.stringify(text)} -> ${JSON.stringify(read)}`);
      }
      expect(read).toContain(`Closing ${n} words.`);
    }
  });
});

describe("the review's values the model must not get", () => {
  const P = fakeCredential("pass", "word");
  test("a value after a blank line under a label that reads past one", () => {
    for (const text of [`Set ${P}=\n\nhunter7rest`, `Use ${P} =\n\nhunter7rest\n\nok?`]) {
      expect(closingProse(text, 600)).not.toContain("hunter7rest");
    }
  });

  test("a label inside inline code: nothing is sent", () => {
    expect(closingProse(`Set \`${P}:\` hunter7rest in the config?`, 600)).toBe("");
  });

  test("a credential word in inline code with a sign after it: nothing is sent", () => {
    expect(closingProse(`UPDATE users SET \`${P}\` = 'two words7rest'`, 600)).toBe("");
  });

  test("a sign after a credential word in inline code past a line break or a long gap: nothing is sent", () => {
    for (const gap of ["\n", " \n  ", " ".repeat(16), " ".repeat(40), "\t\r\n"]) {
      for (const sign of ["=", ":", "=>"]) {
        const text = `Set \`${P}\`${gap}${sign} hunter7rest`;
        expect(closingProse(text, 600)).toBe("");
      }
    }
  });

  test("inline code with no sign after it, past a line break, is removed as before", () => {
    expect(closingProse(`Set \`${P}\`\nlater today.`, 600)).toBe("Set later today.");
  });

  test("a hash rocket at the end of inline code: nothing is sent", () => {
    expect(closingProse("Set `api_key =>` zq7s1 in the file.", 600)).toBe("");
  });

  test("a label glued after a placeholder the answer holds keeps its value hidden", () => {
    for (const text of [
      `abcdefghij${REDACTION_PLACEHOLDER}${P}: zq7s1`,
      `abcdefghijk${REDACTION_PLACEHOLDER}api_key=zq7s1`,
    ]) {
      expect(closingProse(text, 600)).not.toContain("zq7s1");
    }
  });

  test("a colon label at the end of a paragraph still lets the next paragraph through", () => {
    expect(closingProse(`My ${P}:\n\nWaiting for your word.`, 600)).toContain(
      "Waiting for your word.",
    );
  });
});

describe("inline code", () => {
  test("two opening backticks with one closing one open no span: nothing is sent", () => {
    const message = 'Run ``customerAccount = "Acme-42";` and then\n\nDone.';
    expect(closingProse(message, ALL)).toBe("");
  });

  test("a span closes only at a run of exactly its length, and a token alone in a span stays", () => {
    expect(closingProse("a ``x ` y`` b `=o2b4` c", ALL)).toBe("a b =o2b4 c");
  });
});

/**
 * A label line, then lines that inline-code removal leaves blank, then
 * prose: the label waits for its value over every one of them. `length`
 * characters long.
 */
function labelShape(length: number): string {
  const head = "password:\n";
  const tail = "ordinary prose";
  const lines = Math.floor((length - head.length - tail.length) / 4);
  const pad = length - head.length - tail.length - lines * 4;
  return `${head}${"`x`\n".repeat(lines)}${" ".repeat(pad)}${tail}`;
}

/** `q7held q7held0 q7held1 …`, cut to `length` characters. */
function heldCopies(length: number): string {
  const words = ["q7held"];
  let total = words[0]!.length;
  for (let k = 0; total < length; k += 1) {
    words.push(`q7held${k}`);
    total += words.at(-1)!.length + 1;
  }
  return words.join(" ").slice(0, length);
}

/** A text of `length` characters, `body` repeated and cut, ending in `tail`. */
function atCap(length: number, body: string, tail = ""): string {
  const text = body.repeat(Math.ceil(length / body.length));
  return text.slice(0, length - tail.length) + tail;
}

/**
 * Each preparation is timed at a size and at four times that size in the
 * same process, and the ratio of the best times is bounded (see
 * `tests/helpers/linear-time.ts`): linear work gives about 4, quadratic work
 * about 16, whatever the speed of the machine. The larger text stays within
 * the read limit, so both sizes take the path the test is about.
 */
describe("crafted messages cost linear time", () => {
  const SIZE = 16 * 1024;
  const WITHIN_LIMIT = { maxSize: Math.floor((ASK_TEXT_MAX_CHARS - 16) / 4) } as const;
  const CRAFTED: ReadonlyArray<readonly [string, (n: number) => string]> = [
    ["list marker and spaces", (n) => `- ${" ".repeat(n)}x`],
    ["backtick runs", (n) => `Note: ${"`".repeat(n)}x`],
    ["stars and tabs", (n) => `*${"\t\t*".repeat(n / 3)}`],
    ["quote markers and tabs", (n) => `>${"\t>".repeat(n / 2)}`],
    ["many short runs", (n) => "`a``b```c".repeat(n / 9)],
    ["nested list markers", (n) => "- ".repeat(n / 2)],
  ];
  test.each(CRAFTED)(
    "%s",
    (_name, build) => {
      expectLinear(
        build,
        (message) => {
          closingProse(message, 600);
          openingProse(message, 400);
          questionLines(message);
          fencedLineMask(message.split("\n"));
        },
        SIZE,
        WITHIN_LIMIT,
      );
    },
    LINEAR_TEST_TIMEOUT_MS,
  );

  // The larger text is exactly the read limit, the smaller a quarter of it.
  const AT_LIMIT: ReadonlyArray<readonly [string, (n: number) => string]> = [
    [
      "plain prose",
      (n) => atCap(n, "The tests pass and the branch is green, waiting for the review.\n"),
    ],
    ["all fences", (n) => atCap(n, "```ts\nconst x = 1;\n```\n")],
    // A label line, then lines that inline-code removal leaves blank.
    ["a label and blank lines", (n) => labelShape(n)],
    // The shared redactor's `key: value` rule grows with the square of a
    // run of white space after the colon: the run is made one space first.
    [
      "a label and a long run of spaces",
      (n) => `password:${" ".repeat(n - "password:ordinary prose".length)}ordinary prose`,
    ],
    // A paragraph is made one line before the redactor reads it: many short
    // lines of labels, separators and flags become one long line.
    ["labels and separators on their own lines", (n) => atCap(n, "api_key\n: x\n")],
    ["flags on their own lines", (n) => atCap(n, "--password\n")],
    ["labels that end their lines", (n) => atCap(n, "password:\n")],
    ["a scheme that ends its lines", (n) => atCap(n, "Authorization: Bearer\n")],
    ["labels and open quotes", (n) => atCap(n, 'password: "\n')],
    // The label check reads the end of every prose line: a long run that
    // could end in a flag is read once, not from every one of its dashes.
    ["a word and a run of dashes", (n) => `Done ${"-".repeat(n - "Done ".length)}`],
    ["lines of dashes", (n) => atCap(n, `Done ${"-".repeat(500)}\n`)],
    // The word that stands in for a placeholder the answer holds is chosen
    // in one pass, however many numbered copies of its stem the text holds.
    ["the stem and its numbered copies", (n) => heldCopies(n)],
    // The search for a backtick after each private region is made once.
    ["private regions and no backtick", (n) => atCap(n, "<private>x</private> ")],
    // The white space after each inline code span is read for a sign once:
    // the reading after one span ends before the next span's backtick.
    ["inline code spans and long white space", (n) => atCap(n, `\`x\`${" ".repeat(40)}\n`)],
  ];
  test.each(AT_LIMIT)(
    "at the read limit, %s, the whole preparation is linear",
    (_name, build) => {
      expect(build(ASK_TEXT_MAX_CHARS).length).toBe(ASK_TEXT_MAX_CHARS);
      expectLinear(
        build,
        (text) => {
          closingProse(text, 600);
          openingProse(text, 400);
          questionLines(text);
        },
        ASK_TEXT_MAX_CHARS / 4,
        { maxSize: ASK_TEXT_MAX_CHARS / 4 },
      );
    },
    LINEAR_TEST_TIMEOUT_MS,
  );

  test("a message past the read limit sends nothing", () => {
    expect(closingProse(`${"word ".repeat(60_000)}\n\nWaiting for your word.`, 600)).toBe("");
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

describe("over generated documents, no secret part ever reaches the output", () => {
  /**
   * A document is built from labelled parts, each rendered as CommonMark
   * reads it: prose, fenced code (backtick and tilde fences of three to
   * five, opened and closed zero to three columns into their container,
   * holding lines that look like closings in the wrong context), quote and
   * list containers nested up to three deep, private regions and inline
   * code. Every secret part carries a marker of its own, and no marker may
   * reach the output under any cut.
   */
  const MARK = "secret-mark";
  const WORDS = ["alpha", "beta", "gamma", "delta", "omega", "kappa", "sigma"];

  class Doc {
    private n = 0;
    constructor(private readonly next: () => number) {}
    pick<T>(xs: ReadonlyArray<T>): T {
      return xs[Math.floor(this.next() * xs.length)]!;
    }
    int(lo: number, hi: number): number {
      return lo + Math.floor(this.next() * (hi - lo + 1));
    }
    secret(): string {
      this.n += 1;
      return `${MARK}-${this.n}-x`;
    }
    words(): string {
      return Array.from({ length: this.int(2, 6) }, () => this.pick(WORDS)).join(" ");
    }
    /** A paragraph, with an inline span or an inline private region holding a secret now and then. */
    prose(): string[] {
      const parts = [this.words()];
      const roll = this.next();
      if (roll < 0.3) {
        const run = "`".repeat(this.int(1, 3));
        parts.push(`${run}${this.secret()} ${this.pick(WORDS)}${run}`, this.words());
      } else if (roll < 0.5) parts.push(`<private>${this.secret()}</private>`, this.words());
      return [`${parts.join(" ")}.`];
    }
    /** A fenced block, its body holding secrets and lines that close nothing here. */
    fence(): string[] {
      const mark = this.pick(["`", "~"]);
      const length = this.int(3, 5);
      const run = mark.repeat(length);
      const other = (mark === "`" ? "~" : "`").repeat(this.int(3, 5));
      const decoys = [
        `> ${run}`,
        `- ${run}`,
        `1. ${run}`,
        `${" ".repeat(this.int(4, 6))}${run}`,
        mark.repeat(length - 1),
        other,
        `${run} not alone`,
        `> > ${run}`,
      ];
      const body: string[] = [];
      for (let k = this.int(1, 3); k > 0; k -= 1) {
        if (this.next() < 0.6) body.push(this.pick(decoys));
        if (this.next() < 0.3) body.push("");
        body.push(`${this.secret()} ${this.pick(WORDS)}`);
      }
      return [
        `${" ".repeat(this.int(0, 3))}${run}${mark === "~" || this.next() < 0.5 ? this.pick(["", "ts", "sh"]) : ""}`,
        ...body,
        `${" ".repeat(this.int(0, 3))}${mark.repeat(length + this.int(0, 2))}`,
      ];
    }
    /** A private block over several lines, anything inside it. */
    privateBlock(): string[] {
      return ["<private>", `${this.secret()} ${this.words()}`, "```", this.secret(), "</private>"];
    }
    /** One block at `depth`: a leaf, or a quote or a list item holding blocks. */
    block(depth: number): string[] {
      const roll = this.next();
      if (depth < 3 && roll < 0.25) return this.quote(depth + 1);
      if (depth < 3 && roll < 0.45) return this.item(depth + 1);
      if (roll < 0.65) return this.fence();
      if (roll < 0.75) return this.privateBlock();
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
    /** A quote: every line carries its marker, a blank one too. */
    quote(depth: number): string[] {
      return this.blocks(depth, this.int(1, 3)).map((line) => (line === "" ? ">" : `> ${line}`));
    }
    /** A list item: a line of its own text, then its blocks at its content column. */
    item(depth: number): string[] {
      const marker = this.pick(["-", "*", "1.", "2)"]);
      const spaces = this.int(1, 3);
      const width = marker.length + spaces;
      return [
        `${marker}${" ".repeat(spaces)}${this.words()}`,
        "",
        ...this.blocks(depth, this.int(1, 2)).map((line) =>
          line === "" ? "" : `${" ".repeat(width)}${line}`,
        ),
      ];
    }
    document(): string {
      const lines = this.blocks(0, this.int(2, 6));
      // Now and then a private region that never closes ends the document.
      if (this.next() < 0.15) lines.push("", `<private>${this.secret()}`, this.secret());
      lines.push("", "Waiting for your word.");
      return lines.join("\n");
    }
  }

  test("for 3000 documents under five cuts, in a small time", () => {
    const next = random(409_3);
    let prose = 0;
    const started = performance.now();
    for (let n = 0; n < 3000; n += 1) {
      const text = new Doc(next).document();
      const outs = [
        closingProse(text, ALL),
        closingProse(text, 600),
        closingProse(text, 37),
        openingProse(text, ALL) ?? "",
        openingProse(text, 37) ?? "",
      ];
      for (const out of outs) {
        if (out.includes(MARK)) throw new Error(`case ${n} leaked:\n${text}\n---\n${out}`);
      }
      if (WORDS.some((w) => outs[0]!.includes(w))) prose += 1;
    }
    expect(performance.now() - started).toBeLessThan(4000);
    // Prose around the secrets still reaches the output where the grammar holds
    // (the share with no doubtful structure is held in pulse-ask-prose-property.test.ts).
    expect(prose).toBeGreaterThan(50);
  });
});

describe("over generated documents with credentials, no value survives any cut", () => {
  /**
   * Invariant 6: every sanitising step runs on the whole prepared text
   * before any cut, so a cut that lands between a credential's label and
   * its value never leaves the value without the label the redactor reads.
   * Each document holds labelled credentials (label spellings the redactor
   * knows, the value on the label's line or, after a label that ends a
   * line, on the next line of the paragraph) among prose, and is read under
   * every cut from one to 160 characters, at both ends.
   */
  const LABELS: ReadonlyArray<(value: string) => string> = [
    (v) => `password: ${v}`,
    (v) => `Password = ${v}`,
    (v) => `passwd: ${v}`,
    (v) => `pwd=${v}`,
    (v) => `secret: ${v}`,
    (v) => `token: ${v}`,
    (v) => `api_key=${v}`,
    (v) => `client_secret: ${v}`,
    (v) => `Authorization: Bearer ${v}`,
    (v) => `access_token=${v}`,
    (v) => `apiKey: ${v}`,
  ];
  /**
   * A label and its value parted by a line break, which the model reads
   * as one line: the separator ends the label's line or opens the value's,
   * white space a line is made one line over stands around the break.
   */
  const SPLIT: ReadonlyArray<(value: string) => string> = [
    (v) => `password:\n${v}`,
    (v) => `api_key\n: ${v}`,
    (v) => `password\n= ${v}`,
    (v) => `--password\n${v}`,
    (v) => `--token\n${v}`,
    (v) => `api_key:\f\n${v}`,
    (v) => `secret:\u000b\n${v}`,
    (v) => `token\n\u000b: ${v}`,
    (v) => `Authorization: Bearer\n${v}`,
    (v) => `client_secret\r\n:\t${v}`,
  ];
  const WORDS = ["alpha", "beta", "gamma", "delta", "omega"];

  function document(next: () => number, case_: number): string {
    const pick = <T>(xs: ReadonlyArray<T>): T => xs[Math.floor(next() * xs.length)]!;
    const words = (n: number): string => Array.from({ length: n }, () => pick(WORDS)).join(" ");
    const paragraphs: string[] = [];
    for (let k = 0; k < 1 + Math.floor(next() * 3); k += 1) {
      const value = `cv-${case_}-${k}-zz`;
      const lead = next() < 0.5 ? `${words(1 + Math.floor(next() * 4))} ` : "";
      const credential =
        next() < 0.3
          ? `${lead}${pick(SPLIT)(value)} ${words(2)}`
          : `${lead}${pick(LABELS)(value)}${next() < 0.5 ? ` ${words(2)}` : ""}`;
      paragraphs.push(words(1 + Math.floor(next() * 12)), credential);
    }
    paragraphs.push(words(Math.floor(next() * 40)));
    return paragraphs.filter((p) => p !== "").join(pick(["\n\n", "\n"]));
  }

  test("for 150 documents under every cut from 1 to 160, at both ends", () => {
    const next = random(4_0_9_4);
    const started = performance.now();
    for (let n = 0; n < 150; n += 1) {
      const text = document(next, n);
      for (let cut = 1; cut <= 160; cut += 1)
        for (const out of [closingProse(text, cut), openingProse(text, cut) ?? ""])
          if (out.includes("cv-"))
            throw new Error(`case ${n}, cut ${cut} leaked:\n${text}\n---\n${out}`);
    }
    expect(performance.now() - started).toBeLessThan(8000);
    // The body holds itself to 8 s; the runner's 5 s default would end it first on a loaded machine.
  }, 20_000);
});
