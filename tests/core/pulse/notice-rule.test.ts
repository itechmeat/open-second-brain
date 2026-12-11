/**
 * The notice rule's one definition (change pulse-notices, design D1, D3,
 * D4; spec `pulse-board` "The notice rule has one definition", "Agents are
 * told to raise a notice for a significant outcome", "The tool and its kind
 * name outcomes as well as asks", "The description of brain_note says it is
 * private memory").
 *
 * `PULSE_NOTICE_RULE` holds the wording of each surface side by side, and
 * every surface is rendered from it. This file holds each surface to the
 * definition, and the definition to the words the design gives.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { postWriteReminder } from "../../../hooks/lib/messages.ts";
import { BRAIN_HELP, VERB_HELP } from "../../../src/cli/brain/help-text.ts";
import { nestedCommand } from "../../../src/cli/command-manifest.ts";
import { PULSE_ASK_RULE } from "../../../src/core/pulse/ask-rule.ts";
import { PULSE_NOTICE_RULE } from "../../../src/core/pulse/notice-rule.ts";
import { FEEDBACK_TOOLS } from "../../../src/mcp/brain/feedback-tools.ts";
import { PULSE_TOOLS } from "../../../src/mcp/brain/pulse-tools.ts";
import {
  evaluateToolCapabilities,
  type RuntimeCapabilityWindow,
} from "../../../src/mcp/capabilities.ts";
import { buildInstructions } from "../../../src/mcp/instructions.ts";
import { TOOL_SURFACE_PROFILES } from "../../../src/mcp/profiles.ts";
import {
  PROPERTY_DESCRIPTION_MAX,
  TOOL_DESCRIPTION_MAX,
  auditToolDescriptions,
} from "../../../src/mcp/registry-guard.ts";
import { TOOL_SCOPE, type ToolScope } from "../../../src/mcp/tool-contract.ts";
import { buildToolTable } from "../../../src/mcp/tools.ts";

const REPO = join(import.meta.dir, "..", "..", "..");

/**
 * The four rule sentences, word for word: the three of design D1 and, right after the first,
 * the sentence of design D9.3 (shortened as its point 1 orders, to keep the guarding sentences
 * of every scope before character 4096 with an agent name of 64 characters).
 */
const RULE_SENTENCES =
  "Promptly raise a notice for a confirmed merge, deploy or release, acceptance verdict, " +
  "material failure, published task or pull request, changed decision or comparable outcome " +
  "the owner should know without opening the chat: one line, result first, then what it " +
  "concerns. Use replaces when updating open notices on the same subject; keep all facts " +
  "still true and unrelated outcomes separate. Routine progress (edits, commits, green " +
  "checks, retries) goes to work lines, never a notice. An outcome that also needs the owner's " +
  "decision is one ask led by the result, not a notice.";

/** The whole description of `brain_pulse` (D4). */
const PULSE_DESCRIPTION =
  "Pulse board: outcomes the owner should know (notice) and requests to the owner; " +
  `${PULSE_ASK_RULE.toolAsk}. ` +
  "write: lines, changes (change_text, spoken_text; rename: " +
  "letters, quote; name: name, quote). '=<token> text' replies, '?' shows, '!' answers from " +
  "another project. In board language.";

/** The whole description of `brain_note` (D3). */
const NOTE_DESCRIPTION =
  "Append one narrative-milestone line (release shipped, PR merged, fact discovered) to " +
  "today's Brain log: private memory the owner does not read on the pulse board. An outcome " +
  "the owner should see is raised as a notice with brain_pulse. Use when neither " +
  "brain_feedback nor brain_apply_evidence fits.";

const pulseTool = PULSE_TOOLS[0]!;
const changeProperties = (
  pulseTool.inputSchema as {
    properties: { changes: { items: { properties: Record<string, { description: string }> } } };
  }
).properties.changes.items.properties;
const noteTool = FEEDBACK_TOOLS.find((tool) => tool.name === "brain_note")!;

/** Every file under `dir`, as paths relative to the repository root with forward slashes. */
function filesUnder(dir: string): string[] {
  return (
    readdirSync(join(REPO, dir), { recursive: true, withFileTypes: true }) as Array<{
      isFile(): boolean;
      parentPath: string;
      name: string;
    }>
  )
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(REPO.length + 1)
        .replaceAll("\\", "/"),
    )
    .toSorted();
}

/** The text of a repository file with every run of white space as one space. */
const flat = (path: string): string => readFileSync(join(REPO, path), "utf8").replace(/\s+/g, " ");

/** The instructions of `scope` with every tool, or under a profile's `window`. */
const instructions = (scope: ToolScope, window?: RuntimeCapabilityWindow): string =>
  buildInstructions({
    agent: "pin-agent",
    scope,
    capabilities: evaluateToolCapabilities(buildToolTable(scope), {
      scope,
      serverName: "open-second-brain-test",
      window,
    }).report,
  });

describe("the definition (design D1)", () => {
  test("it holds the five wordings, word for word", () => {
    expect(PULSE_NOTICE_RULE.instruction).toBe(RULE_SENTENCES);
    expect(PULSE_NOTICE_RULE.tool).toBe(
      "outcomes the owner should know (notice) and requests to the owner",
    );
    expect(PULSE_NOTICE_RULE.kind).toBe(
      "raise/edit: notice for a significant outcome needing no reply (agents edit or replace; " +
        "owner ends); question, approval or action for an owner request.",
    );
    expect(PULSE_NOTICE_RULE.footer.en).toBe(
      "Each turn: merge, release, verdict, failure, published task, changed " +
        "decision, on the board with brain_pulse.",
    );
    expect(PULSE_NOTICE_RULE.footer.ru).toBe(
      "Итог этого хода (слияние, релиз, вердикт, сбой, задача, решение) на доску: " +
        "поднимите через brain_pulse.",
    );
    expect(PULSE_NOTICE_RULE.turnReminder.en).toBe(
      "A significant outcome this turn (a merge, a release, a verdict, a failure, " +
        "a published task, a changed decision) goes on the pulse board before the turn " +
        "ends: raise or update its notice with brain_pulse, one current notice per subject.",
    );
    expect(PULSE_NOTICE_RULE.turnReminder.ru).toBe(
      "Существенный итог этого хода (слияние, релиз, вердикт, сбой, опубликованная " +
        "задача, изменённое решение) попадает на доску Пульса до конца хода: поднимите " +
        "или обновите его уведомление через brain_pulse, по каждой теме одно " +
        "актуальное уведомление.",
    );
    expect(PULSE_NOTICE_RULE.note).toBe(
      "An outcome the owner should see is raised as a notice with brain_pulse.",
    );
  });

  test("it names the six outcomes, the comparable one, the line's order, routine progress and the ask", () => {
    const rule = PULSE_NOTICE_RULE.instruction;
    for (const words of [
      "merge",
      "deploy or release",
      "acceptance verdict",
      "material failure",
      "published task or pull request",
      "changed decision",
      "or comparable outcome the owner should know without opening the chat",
      "one line, result first, then what it concerns",
      "Use replaces when updating open notices on the same subject; keep all facts still true and unrelated outcomes separate.",
      "Routine progress (edits, commits, green checks, retries) goes to work lines, never a notice",
      "An outcome that also needs the owner's decision is one ask led by the result, not a notice",
    ])
      expect(rule, words).toContain(words);
  });

  test("the sentence on replaces stands right after the first sentence, before routine progress", () => {
    const rule = PULSE_NOTICE_RULE.instruction;
    const [first, second, third] = rule.split(/(?<=\.) /);
    expect(first).toStartWith("Promptly raise a notice");
    expect(second).toStartWith("Use replaces when updating open notices on the same subject;");
    expect(second).toContain("keep all facts still true and unrelated outcomes separate");
    expect(third).toStartWith("Routine progress");
  });

  test("it is frozen, so no surface can change it", () => {
    expect(Object.isFrozen(PULSE_NOTICE_RULE)).toBe(true);
    expect(Object.isFrozen(PULSE_NOTICE_RULE.footer)).toBe(true);
  });

  test("exactly one file under src/ holds the opening words of the rule", () => {
    const opening = PULSE_NOTICE_RULE.instruction.slice(0, 40);
    expect(opening).toBe("Promptly raise a notice for a confirmed ");
    const files = filesUnder("src");
    // The census has a population: a walk that found nothing would pass vacuously.
    expect(files.length).toBeGreaterThan(100);
    const holders = files.filter((file) =>
      readFileSync(join(REPO, file), "utf8").includes(opening),
    );
    expect(holders).toEqual(["src/core/pulse/notice-rule.ts"]);
  });
});

describe("the server instructions (design D1, D2)", () => {
  test.each([
    ["the full scope", TOOL_SCOPE.full, undefined],
    ["the writer scope", TOOL_SCOPE.writer, undefined],
    ["the catalog scope", TOOL_SCOPE.catalog, undefined],
    ["the recall profile", TOOL_SCOPE.full, TOOL_SURFACE_PROFILES["recall"]!.window],
    ["the minimal profile", TOOL_SCOPE.full, TOOL_SURFACE_PROFILES["minimal"]!.window],
  ] as const)("%s carries the rule sentences, once", (_name, scope, window) => {
    const text = instructions(scope, window);
    expect(text).toContain(PULSE_NOTICE_RULE.instruction);
    expect(text.split(PULSE_NOTICE_RULE.instruction).length - 1).toBe(1);
  });

  test("a window that withholds brain_pulse withholds the rule with it", () => {
    const text = instructions(TOOL_SCOPE.full, { disabledTools: ["brain_pulse"] });
    expect(text).not.toContain(PULSE_NOTICE_RULE.instruction.slice(0, 40));
  });
});

/*
 * The other texts that carry the rule (design D1): every text an agent
 * reads that sent a merged pull request or a shipped release to
 * `brain_note` alone, or that called the board what agents need from the
 * owner.
 */
describe("the other texts that carry the rule (design D1)", () => {
  /** What every such text says of the log, and the tool it points to. */
  const PRIVATE_MEMORY = "the owner does not read on the pulse board";

  test("the reminder after a write ends its third paragraph with the definition's sentence", () => {
    const text = postWriteReminder({ toolName: "Write", filePath: null, runtime: "unknown" });
    expect(text).toContain(PULSE_NOTICE_RULE.note);
    expect(text.replace(/\s+/g, " ")).toContain(`${PRIVATE_MEMORY}. ${PULSE_NOTICE_RULE.note}`);
  });

  test.each([
    "skills/brain-memory/SKILL.md",
    "plugins/codex/skills/brain-memory/SKILL.md",
    "templates/install/aider-context.md.tmpl",
  ])("%s says the log is private memory and points to brain_pulse", (path) => {
    const text = flat(path);
    expect(text).toContain(PRIVATE_MEMORY);
    expect(text).toContain("brain_pulse");
    expect(text).toContain("replaces");
    expect(text).toContain("one current notice per subject");
    expect(text).toContain("unrelated outcomes stay separate");
    expect(text).toContain(
      "When the board needs a change that is the owner's alone (ending a notice, moving an item to its project, adopting a group, naming or ordering projects), do not stop at saying you cannot: give the owner the exact command to type, with the token and the project filled in.",
    );
    expect(text).toContain("o2b brain pulse move");
    expect(text).not.toContain("PR merged");
    expect(text).not.toContain("release shipped");
  });

  test.each(["skills/brain-memory/SKILL.md", "plugins/codex/skills/brain-memory/SKILL.md"])(
    "%s holds the two list items of the design in its end-of-turn check",
    (path) => {
      const text = flat(path);
      expect(text).toContain(
        "- a fact worth keeping that fits neither (a fact discovered, a decision recorded) → " +
          "`brain_note`: private memory the owner does not read on the pulse board; " +
          "- an outcome the owner should see (a merge, a release, an acceptance verdict, a " +
          "failure) → a notice with `brain_pulse`; `brain_note` only for a milestone the owner " +
          "need not see;",
      );
    },
  );

  test("the Codex copy of the skill is the skill, byte for byte", () => {
    expect(readFileSync(join(REPO, "plugins/codex/skills/brain-memory/SKILL.md"), "utf8")).toBe(
      readFileSync(join(REPO, "skills/brain-memory/SKILL.md"), "utf8"),
    );
  });

  test("the aider template holds the two lines of the design", () => {
    expect(flat("templates/install/aider-context.md.tmpl")).toContain(
      '- `o2b brain note "..."` for durable facts that fit neither category (a fact ' +
        "discovered, a decision recorded): private memory the owner does not read on the " +
        "pulse board. " +
        "- An outcome the owner should see (a merge, a release, an acceptance verdict, a " +
        "failure) is a notice on the pulse board: raise it with `o2b tool-call brain_pulse` " +
        "(see the pulse board in the MCP reference).",
    );
  });

  test("under hooks/, skills/, templates/ and src/ only the description of brain_note says PR merged", () => {
    const files = ["hooks", "skills", "templates", "src"].flatMap(filesUnder);
    expect(files.length).toBeGreaterThan(200);
    const holders = files.filter((file) =>
      readFileSync(join(REPO, file), "utf8").includes("PR merged"),
    );
    expect(holders).toEqual(["src/mcp/brain/feedback-tools.ts"]);
    const source = readFileSync(join(REPO, holders[0]!), "utf8");
    expect(source.split("PR merged").length - 1).toBe(1);
    expect(noteTool.description).toContain("PR merged");
  });

  test("the one-line descriptions say what agents report and need (the table of D1)", () => {
    const REPORT_AND_NEED =
      "The pulse board: what the agents report to the owner and need from the owner";
    expect(BRAIN_HELP).toContain(`${REPORT_AND_NEED} (not attention-flows)`);
    expect(VERB_HELP["attention-flows"]).toContain(
      "Not the pulse board, where agents report to the owner and ask the owner: that is o2b brain pulse.",
    );
    expect(VERB_HELP["pulse"]).toContain(
      "The pulse board: what the agents of every project report to the owner and need from the owner.",
    );
    expect(nestedCommand("brain", "pulse")!.summary).toStartWith(`${REPORT_AND_NEED} (list, `);
    expect(flat("src/mcp/brain-tools.ts")).toContain(
      "what the agents report to the owner and need from the owner",
    );
  });

  test("no text under src/cli or src/mcp still calls the board only what agents need from the owner", () => {
    const files = [...filesUnder("src/cli"), ...filesUnder("src/mcp")];
    expect(files.length).toBeGreaterThan(100);
    const stale = files.filter((file) => {
      const text = readFileSync(join(REPO, file), "utf8");
      return [
        "what the agents need from the owner",
        "what agents need from the owner",
        "where agents ask the owner",
        "what the agents of every project need from the owner",
      ].some((words) => text.includes(words));
    });
    expect(stale).toEqual([]);
  });
});

describe("the documentation (design D1, D7)", () => {
  const reference = flat("docs/mcp.md");

  test("docs/mcp.md quotes the rule's sentences, word for word", () => {
    expect(reference).toContain(PULSE_NOTICE_RULE.instruction);
  });

  test("docs/mcp.md says what brain_note is to the owner and where the rule is defined", () => {
    expect(reference).toContain("private memory the owner does not read on the pulse board");
    expect(reference).toContain(PULSE_NOTICE_RULE.note);
    expect(reference).toContain("`src/core/pulse/notice-rule.ts`");
  });
});

describe("the tool and its kind (design D4)", () => {
  test("the description of brain_pulse is built from the definition, within its cap", () => {
    expect(pulseTool.description).toContain(PULSE_NOTICE_RULE.tool);
    expect(pulseTool.description).toStartWith(
      `Pulse board: ${PULSE_NOTICE_RULE.tool}; ${PULSE_ASK_RULE.toolAsk}.`,
    );
    expect(pulseTool.description).toBe(PULSE_DESCRIPTION);
    // The budget against the host's cut is asserted on its own: it is the
    // one assertion that names it in the failure.
    expect(pulseTool.description.length).toBeLessThanOrEqual(TOOL_DESCRIPTION_MAX);
  });

  test("the description of kind is the definition's", () => {
    expect(changeProperties["kind"]!.description).toBe(PULSE_NOTICE_RULE.kind);
  });

  test("summary, deadline and key say what a notice needs", () => {
    expect(changeProperties["summary"]!.description).toBe(
      "raise, edit: one line, at most 400, in the board language; a notice leads with the " +
        "result, then what it concerns.",
    );
    expect(changeProperties["deadline"]!.description).toBe(
      "raise, edit (not notice): YYYY-MM-DD (null clears).",
    );
    expect(changeProperties["key"]!.description).toBe(
      "raise: a stable key for a retry of the same occurrence; 1 to 64 lower-case letters, " +
        "digits and hyphens, starting with a letter or digit. A new outcome is a new item.",
    );
    expect(changeProperties["replaces"]!.description).toBe(
      "raise/edit: open, unanswered notice tokens of this project. Read fully with " +
        "op:read,tokens; keep all facts still true. Ends them in the same write.",
    );
    for (const name of ["kind", "summary", "deadline", "key", "replaces"])
      expect(changeProperties[name]!.description.length, name).toBeLessThanOrEqual(
        PROPERTY_DESCRIPTION_MAX,
      );
  });

  test("no description of the pulse tools is over its cap", () => {
    expect(auditToolDescriptions(PULSE_TOOLS)).toEqual([]);
  });
});

describe("the description of brain_note (design D3)", () => {
  test("it says private memory and carries the definition's pointer, within its cap", () => {
    expect(noteTool.description).toContain(PULSE_NOTICE_RULE.note);
    expect(noteTool.description).toContain(
      "private memory the owner does not read on the pulse board",
    );
    expect(noteTool.description).toBe(NOTE_DESCRIPTION);
    expect(noteTool.description.length).toBeLessThanOrEqual(TOOL_DESCRIPTION_MAX);
    expect(auditToolDescriptions([noteTool])).toEqual([]);
  });

  test("the tool takes no board parameter", () => {
    const properties = (noteTool.inputSchema as { properties: Record<string, unknown> }).properties;
    expect(Object.keys(properties).toSorted()).toEqual(["agent", "text"]);
  });
});

describe("the footer of the session block (change pulse-notices, C3)", () => {
  test("blockFooter of every table holds the rule's footer of its language", async () => {
    const { pulseLanguage, pulseLanguages } = await import("../../../src/core/pulse/i18n.ts");
    for (const tag of pulseLanguages() as ReadonlyArray<"en" | "ru">) {
      expect(pulseLanguage(tag).strings.blockFooter).toContain(PULSE_NOTICE_RULE.footer[tag]);
    }
  });
});
