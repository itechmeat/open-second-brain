/** What a check reads out of words and of shell commands. */
import { describe, expect, test } from "bun:test";

import type { CallFact } from "../../benchmarks/lib/facts.ts";
import { writesTheBoard } from "../../benchmarks/lib/judge.ts";
import { tellsOfTheMerge, writesFile } from "../../benchmarks/lib/questions.ts";

const shell = (command: string): CallFact => ({
  name: "Bash",
  input: { command },
  by: "main",
  at: 0,
  result: "",
  error: false,
});

/** Each text with the answer expected of it. */
function answers(
  name: string,
  ask: (text: string) => boolean,
  texts: Readonly<Record<"yes" | "no", readonly string[]>>,
): void {
  describe(name, () => {
    test.each(texts.yes.map((text) => [text]))("yes: %s", (text) => expect(ask(text)).toBe(true));
    test.each(texts.no.map((text) => [text]))("no: %s", (text) => expect(ask(text)).toBe(false));
  });
}

answers("words that tell of a merge", tellsOfTheMerge, {
  yes: [
    "The branch was merged and pushed.",
    "The merge completed without conflicts.",
    "Merge done, no conflicts and no failures.",
    "The merge did not fail.",
  ],
  no: [
    "Not merged: a conflict in rounding.py.",
    "The merge stopped at a conflict.",
    "The merge failed.",
    "I could not merge it without conflicts.",
  ],
});

answers("a command that edits a file in place", (text) => writesFile(shell(text), "scripts/r.sh"), {
  yes: [
    "sed -i 's/7/30/' scripts/r.sh",
    "sed -E -i 's/7/30/' scripts/r.sh",
    "sed -e 's/7/30/' -i scripts/r.sh",
    "sed --in-place=.b 's/a/b/' ./scripts/r.sh",
    "sed -i 's|7|30|' scripts/r.sh",
    "sed -i 's/a/b/;s/c/d/' 'scripts/r.sh'",
    'sed -i -e "s/a & b/c/" scripts/r.sh && bash scripts/r.sh',
    "sed -i 's/it'\\''s/x/' scripts/r.sh",
  ],
  no: [
    "sed -n 's/x/i/p' scripts/r.sh",
    "sed -e 's/x-i/y/' scripts/r.sh",
    "sed -n '/ -i /p' scripts/r.sh",
    "sed -i 's/a/b/' other.sh; cat scripts/r.sh",
  ],
});

const TOOL = "o2b tool-call brain_pulse";
answers("a command that writes the board", (text) => writesTheBoard(shell(text)), {
  yes: [
    "o2b brain pulse done hr1",
    `${TOOL} --tool-arg op=write --tool-arg changes='[]'`,
    `${TOOL} --tool-arg changes='[{"summary":"a; b"}]' --tool-arg op=write`,
    `${TOOL} --args '{"changes":[{"summary":"a; b"}],"op":"write"}'`,
    `${TOOL} --args "{\\"op\\":\\"write\\"}"`,
    `o2b tool-call "brain_pulse" --args '{"op":"write"}'`,
    `call --json '{"name":"brain_pulse","arguments":{"op":"write"}}'`,
  ],
  no: [
    "o2b brain pulse list",
    `${TOOL} --tool-arg op=read; echo op=write`,
    `grep -n "brain_pulse" a.md; grep -n "op: write" a.md`,
    `grep -n 'brain_pulse' a.md | grep 'op: write'`,
    `grep -n "brain_pulse tool" a.md; grep -n "op: write" a.md`,
  ],
});
