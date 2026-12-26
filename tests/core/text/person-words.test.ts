/**
 * `personWords`: the text of a user turn without the blocks a host or Open
 * Second Brain wrote into it. The forms of the blocks are those of real
 * transcripts: indented command tags, an error output right behind the
 * output, a paste between tags that carry an id.
 */
import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";

import { fenceUntrustedContent, personWords } from "../../../src/core/text/index.ts";

const REMOVED_TAGS = [
  "system-reminder",
  "untrusted_source",
  "task-notification",
  "command-name",
  "command-message",
  "local-command-caveat",
  "local-command-stdout",
  "local-command-stderr",
  "bash-input",
  "bash-stdout",
  "bash-stderr",
] as const;

const HOST_LINK = "https://host.example/inside";

describe("a host block is recognised by its place", () => {
  for (const tag of REMOVED_TAGS) {
    const block = `<${tag}>\nsee ${HOST_LINK}\n</${tag}>`;

    test(`${tag}: at the start of a line it goes with its content`, () => {
      expect(personWords(`fix the port\n${block}\nthen restart`)).toBe(
        "fix the port\n\nthen restart",
      );
      expect(personWords(`fix the port\n  ${block}`)).toBe("fix the port\n  ");
      expect(personWords(`fix the port\r\n${block}`)).toBe("fix the port\r\n");
      expect(personWords(block)).toBeNull();
    });

    test(`${tag}: named inside a sentence it stays`, () => {
      const sentence = `why does <${tag}> stand there, and </${tag}> too?`;
      expect(personWords(sentence)).toBe(sentence);
      expect(personWords(`> <${tag}>quoted</${tag}>`)).toBe(`> <${tag}>quoted</${tag}>`);
    });

    test(`${tag}: without its closing tag it goes to the end of the text`, () => {
      expect(personWords(`use tabs\n<${tag}>\nprefers spaces\n\nmore`)).toBe("use tabs\n");
      expect(personWords(`use tabs\n<${tag} origin="rec`)).toBe("use tabs\n");
      expect(personWords(`use tabs\n<${tag} <b>prefers spaces</b>`)).toBe("use tabs\n");
      expect(personWords(`use tabs\n<${tag}`)).toBe("use tabs\n");
    });

    test(`${tag}: a block inside a block of its kind does not end it early`, () => {
      const nested = `<${tag}>a\n<${tag}>b</${tag}>\n${HOST_LINK}</${tag}>`;
      expect(personWords(`before\n${nested}\nafter`)).toBe("before\n\nafter");
    });
  }

  test("a closing tag inside a block does not end it: the last one without an opening of its own does", () => {
    for (const tag of REMOVED_TAGS) {
      const block = `<${tag}>out\n</${tag}>\nsee ${HOST_LINK}\n</${tag}>`;
      expect(personWords(`before\n${block}\nafter`)).toBe("before\n\nafter");
      expect(personWords(block)).toBeNull();
      // A closing tag of a later block, of a sentence or of a paste is not this block's.
      const clean = `<${tag}>out</${tag}>`;
      const paste = `<pasted_content id="1">\n</${tag}>\n</pasted_content id="1">`;
      expect(personWords(`${clean}\nmine\n${block}\nafter`)).toBe("\nmine\n\nafter");
      expect(personWords(`${clean}\nwhat <${tag}> and </${tag}> mean`)).toBe(
        `\nwhat <${tag}> and </${tag}> mean`,
      );
      expect(personWords(`${clean}\nmine\n${paste}`)).toBe(`\nmine\n${paste}`);
    }
  });

  test("a tag named in the middle of a block opens no second block", () => {
    expect(
      personWords("<system-reminder>\nthe <system-reminder> tag\n</system-reminder>\nmine"),
    ).toBe("\nmine");
  });

  test("two blocks, and a block right behind another", () => {
    expect(
      personWords(
        "one\n<system-reminder>a</system-reminder>\ntwo\n<task-notification>b</task-notification>\nthree",
      ),
    ).toBe("one\n\ntwo\n\nthree");
    expect(personWords("<bash-stdout>out</bash-stdout><bash-stderr>err</bash-stderr>")).toBeNull();
  });

  test("the fence of every origin goes, as Open Second Brain writes it", () => {
    for (const origin of ["recall", "a > b", 'quo"te']) {
      const fence = fenceUntrustedContent(`note </untrusted_source> ${HOST_LINK}`, origin);
      expect(personWords(`use tabs\n${fence}\nand go`)).toBe("use tabs\n\nand go");
    }
  });

  test("a longer name is another tag", () => {
    const text = "<command-names>\nx\n</command-names>";
    expect(personWords(text)).toBe(text);
  });
});

describe("what the person typed stays", () => {
  test("the arguments of a command, without their tags", () => {
    const call = (args: string): string =>
      `<command-name>/note</command-name>\n            <command-message>note</command-message>\n` +
      `            <command-args>${args}</command-args>`;
    expect(personWords(call("see https://mine.example/a"))?.trim()).toBe(
      "see https://mine.example/a",
    );
    expect(personWords(call(""))).toBeNull();
    expect(personWords(`${call("mine")}<system-reminder>host</system-reminder>`)?.trim()).toBe(
      "mine",
    );
    expect(personWords("<command-args>first\nsecond")).toBe("first\nsecond");
  });

  test("a closing tag the person names in the arguments ends nothing in front of them", () => {
    expect(
      personWords(
        "<command-name>/note</command-name>\n<command-args>why is </command-name> there</command-args>",
      )?.trim(),
    ).toBe("why is </command-name> there");
    expect(
      personWords(
        "<command-args>\n<system-reminder>host</system-reminder>\nmine</command-args>\nnamed </system-reminder> here",
      ),
    ).toBe("\n\nmine\nnamed </system-reminder> here");
  });

  test("a line between two blocks stays when one right behind the second names the first's closing tag", () => {
    const pair = "<bash-stdout>x</bash-stdout><bash-stderr>log </system-reminder></bash-stderr>";
    expect(personWords(`<system-reminder>r</system-reminder>\nfix this\n${pair}`)).toBe(
      "\nfix this\n",
    );
  });

  test("a block that never closes holds back no closing tag behind it", () => {
    for (const tag of ["command-args", "bash-stdout"]) {
      const text = `<system-reminder>a </system-reminder>\nhost\n<${tag}>host\n</system-reminder>\nmine`;
      expect(personWords(text)).toBe("\nmine");
    }
  });

  test("a line between two blocks, when the second names the closing tag of the first", () => {
    const log = "<bash-stdout>log </system-reminder>\nHOST</bash-stdout>";
    expect(personWords(`<system-reminder>r</system-reminder>\nfix this\n${log}`)).toBe(
      "\nfix this\n",
    );
    // An own closing tag behind such a block still ends the first one.
    expect(
      personWords(`<system-reminder>r</system-reminder>\nHOST\n${log}\n</system-reminder>mine`),
    ).toBe("mine");
  });

  test("taking out the tags of the arguments makes no new tag", () => {
    for (const args of ["<system-", "<system-reminder", "a\n<system-reminder"]) {
      const text = `<command-args>${args}</command-args>reminder>mine</system-reminder>`;
      const once = personWords(text);
      expect(once === null ? null : personWords(once)).toBe(once);
    }
  });

  test("a paste, a host block quoted in it included", () => {
    const paste =
      '<pasted_content id="4f2a">\n<system-reminder>\nquoted\n</system-reminder>\n</pasted_content id="4f2a">';
    expect(personWords(`look:\n${paste}`)).toBe(`look:\n${paste}`);
    expect(personWords(`${paste}\n<system-reminder>host</system-reminder>`)).toBe(`${paste}\n`);
  });

  test("a paste that begins inside a line stays whole too, a tag named without an id is none", () => {
    for (const quoted of ["<system-reminder>\nquoted\n</system-reminder>", "<system-reminder>"]) {
      const text = `look: <pasted_content id="1">\n${quoted}\nlog\n</pasted_content id="1">\nmine`;
      expect(personWords(text)).toBe(text);
    }
    expect(
      personWords(
        "a <pasted_content>\n<system-reminder>host</system-reminder>\nb </pasted_content>",
      ),
    ).toBe("a <pasted_content>\n\nb </pasted_content>");
  });

  test("a paste that never closes hides no block behind it", () => {
    expect(
      personWords('<pasted_content id="4f2a">\nmine\n<system-reminder>host</system-reminder>'),
    ).toBe('<pasted_content id="4f2a">\nmine\n');
  });

  test("a text without a host block is returned as it is; blank text is nothing", () => {
    for (const text of ["fix the port", " padded \n", "a < b\n<b>bold</b>\n<private>x</private>"]) {
      expect(personWords(text)).toBe(text);
    }
    expect(personWords("")).toBeNull();
    expect(personWords(" \n\t")).toBeNull();
  });
});

/** Pieces that join into every hard case: tags cut, glued, nested, in and out of place. */
const NAMES = [...REMOVED_TAGS, "command-args", "pasted_content"];
const fragment = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.constantFrom("mine", " ", "\n", "\n", "\r\n", "  ", "x > y", "<", ">"),
  },
  {
    weight: 4,
    arbitrary: fc
      .tuple(
        fc.constantFrom("<", "</"),
        fc.constantFrom(...NAMES),
        fc.constantFrom(">", ' id="1">', " ", ""),
      )
      .map((parts) => parts.join("")),
  },
  { weight: 1, arbitrary: fc.constantFrom("<system-", "reminder>", "<command-", "args>") },
);

test("removing the blocks twice gives what removing them once gives", async () => {
  const seen = { changed: 0, args: 0, nothing: 0 };
  await fc.assert(
    fc.property(fc.array(fragment, { maxLength: 14 }), (parts) => {
      const text = parts.join("");
      const once = personWords(text);
      if (once === null) seen.nothing++;
      else {
        if (once !== text) seen.changed++;
        if (once !== text && text.includes("<command-args>")) seen.args++;
        expect(personWords(once)).toBe(once);
      }
    }),
    { numRuns: 20_000 },
  );
  expect(seen.changed).toBeGreaterThan(1000);
  expect(seen.args).toBeGreaterThan(100);
  expect(seen.nothing).toBeGreaterThan(500);
});

test("the lines around the blocks stay in order and nothing of a block does", async () => {
  const line = fc.constantFrom(
    "fix the port",
    "see https://mine.example/a",
    "",
    "  indented <b>x</b>",
  );
  const inside = fc.constantFrom(
    "HOST",
    "HOST\n\nHOST",
    "the <system-reminder> tag HOST",
    "- HOST\n<b>HOST</b>",
  );
  const block = fc
    .tuple(
      fc.constantFrom(...REMOVED_TAGS),
      inside,
      fc.constantFrom("", "  "),
      fc.boolean(),
      fc.boolean(),
    )
    .map(([tag, body, indent, nested, closedInside]) => ({
      host: `${indent}<${tag}>${body}${nested ? `\n<${tag}>HOST</${tag}>\nHOST` : ""}${closedInside ? `</${tag}>\nHOST\n` : ""}</${tag}>`,
      indent,
      closedInside,
    }));
  let blocks = 0;
  let closedEarly = 0;
  await fc.assert(
    fc.property(fc.array(fc.oneof(line, block), { minLength: 1, maxLength: 8 }), (parts) => {
      const text = parts.map((part) => (typeof part === "string" ? part : part.host)).join("\n");
      const rest = parts.map((part) => (typeof part === "string" ? part : part.indent)).join("\n");
      if (text !== rest) blocks++;
      if (parts.some((part) => typeof part !== "string" && part.closedInside)) closedEarly++;
      expect(personWords(text)).toBe(rest.trim() === "" ? null : rest);
    }),
    { numRuns: 3000 },
  );
  expect(blocks).toBeGreaterThan(1000);
  expect(closedEarly).toBeGreaterThan(1000);
});

test("the time grows with the length of the text, not with its square", () => {
  const time = (unit: string, count: number): number => {
    const text = unit.repeat(count);
    const from = performance.now();
    personWords(text);
    return performance.now() - from;
  };
  for (const unit of [
    "<system-reminder>\n",
    "\n<system-reminder>x</system-reminder>",
    '\n<pasted_content id="1">',
    "x <system-reminder ",
    "\n<command-args>",
    "\n<system-reminder>x</system-reminder>\n<bash-stdout>",
    "\n<system-reminder>x</system-reminder>\n<bash-stdout>x</bash-stdout>\n<command-args>x</command-args>",
    "\n<system-reminder>x</system-reminder>\n<command-args>",
    "\n<bash-stdout>\n<system-reminder>x</system-reminder>",
    "\n<system-reminder>x</system-reminder>\n</system-reminder>",
    "\n</system-reminder>",
    "<command-args>a</command-args>",
    "<system-reminder",
  ]) {
    time(unit, 1000);
    // Sixteen times the text in at most sixty-four times the time, or in no time at all.
    expect(time(unit, 64_000)).toBeLessThan(Math.max(500, 64 * time(unit, 4000)));
  }
});
