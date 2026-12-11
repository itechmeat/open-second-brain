/**
 * The ask rule's one definition (the pulse ask rule, both halves): an ask
 * to the owner exists only as an item of the pulse board, and no item on
 * the board means nothing is asked, so an agent decides and proceeds. The
 * rule says too which decisions are the agent's own and which are the
 * owner's.
 *
 * `PULSE_ASK_RULE` holds the wording of each surface side by side, and
 * every surface is rendered from it. This file holds each surface to the
 * definition and the definition to the words the rule needs.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { pulseAskText, verdictSourceText } from "../../../hooks/lib/pulse-ask-check.ts";
import { PULSE_ASK_RULE } from "../../../src/core/pulse/ask-rule.ts";
import { PULSE_NOTICE_RULE } from "../../../src/core/pulse/notice-rule.ts";
import { pulseReadNoteOf } from "../../../src/core/pulse/i18n.ts";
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

/** The text of a repository file with every run of white space as one space. */
const flat = (path: string): string => readFileSync(join(REPO, path), "utf8").replace(/\s+/g, " ");

/** The instructions of `scope` with every tool, or under a profile's `window`. */
const instructions = (scope: ToolScope, window?: RuntimeCapabilityWindow): string =>
  buildInstructions({
    agent: "a".repeat(64),
    scope,
    capabilities: evaluateToolCapabilities(buildToolTable(scope), {
      scope,
      serverName: "open-second-brain-test",
      window,
    }).report,
  });

const pulseTool = PULSE_TOOLS[0]!;
const changeProperties = (
  pulseTool.inputSchema as {
    properties: {
      changes: { items: { properties: Record<string, { description: string }> } };
    };
  }
).properties.changes.items.properties;

describe("the definition", () => {
  test("it holds both halves, the boundary and the parent's duty, word for word", () => {
    expect(PULSE_ASK_RULE.instruction).toBe(
      "Raise every question, approval or action you need from the owner as an item with " +
        "brain_pulse before your turn ends, and name its token on the chat line that asks it. " +
        "The owner reacts only to the board: a chat-only ask does not exist, so never end a " +
        "turn waiting for the owner's word without that item. Decide, do and report what is " +
        "reversible and inside the ordered work.",
    );
    expect(PULSE_ASK_RULE.boundary).toBe(
      "An item is for what is the owner's: an irreversible or outward step, new scope, a real " +
        "ambiguity. Raise one holding up part of the work as continuing, with your " +
        "assumption; blocked only when no safe work remains.",
    );
    expect(PULSE_ASK_RULE.parent).toBe("which its parent raises or decides");
    expect(PULSE_ASK_RULE.toolAsk).toBe("a chat-only ask does not exist");
    expect(PULSE_ASK_RULE.op).toBe(
      "read the board, or write to it. The owner reacts only to the board: no item on it " +
        "means nothing is asked, so decide and go on.",
    );
    expect(PULSE_ASK_RULE.footer.en).toBe("Asks too: no item, nothing asked; decide and go on.");
    expect(PULSE_ASK_RULE.footer.ru).toBe(
      "Запросы тоже: нет пункта — нет запроса; решайте и продолжайте.",
    );
    expect(PULSE_ASK_RULE.turnReminder.en).toBe(
      "An ask to the owner exists only as an item: never end the turn waiting for the " +
        "owner's word without one; decide, do and report what is reversible and inside the " +
        "ordered work.",
    );
    expect(PULSE_ASK_RULE.turnReminder.ru).toBe(
      "Запрос к владельцу существует только как пункт: не заканчивайте ход в ожидании слова " +
        "владельца без пункта; обратимое в рамках порученной работы решайте и делайте сами, " +
        "затем сообщите итог.",
    );
    expect(PULSE_ASK_RULE.readNote.en).toBe(
      "The owner reacts only to this board: a chat-only ask does not exist. Never end a turn " +
        "waiting for the owner's word without an item: decide and go on, or raise the item.",
    );
    expect(PULSE_ASK_RULE.readNote.ru).toBe(
      "Владелец реагирует только на эту доску: запрос только в чате не существует. Не " +
        "заканчивайте ход в ожидании слова владельца без пункта: решайте и продолжайте или " +
        "поднимите пункт.",
    );
    expect(PULSE_ASK_RULE.waiting).toBe(
      "raise (not notice), edit, reopen: blocked only when no safe work remains, else " +
        "continuing with meanwhile.",
    );
    expect(PULSE_ASK_RULE.meanwhile).toBe(
      "With continuing: what you do meanwhile and on which assumption, in the board language. " +
        "Asks are for irreversible or outward steps, new scope, real ambiguity.",
    );
  });

  test("the full wording for skills and templates carries every clause of the rule", () => {
    const text = PULSE_ASK_RULE.skill;
    for (const words of [
      "The owner reacts only to the pulse board: an ask that is only in the chat does not exist for the owner.",
      "Never end a turn waiting for the owner's word",
      "unless the ask is an open item whose token the chat line names.",
      "Decide and do yourself what is reversible and inside the ordered work, then report the outcome.",
      "Raise every question, approval or action you need from the owner as an item with brain_pulse before your turn ends, and name its token on the chat line that asks it.",
      "Raise an item for what is the owner's: an irreversible or outward step (deleting data, a merge, a release, a deploy, a message to a third party), new scope, or a real ambiguity about what was ordered.",
      "When a decision holds up only part of the work, raise it as continuing with your assumption and go on; blocked only when no safe work remains.",
      "A child session or a subagent never writes the board: it reads it and puts its questions for the owner into its report, which its parent raises as items or decides.",
    ])
      expect(text, words).toContain(words);
    expect(text).not.toContain("!");
    expect(PULSE_ASK_RULE.aider).toContain(
      "The owner reacts only to the pulse board: an ask that is only in the chat does not exist for the owner.",
    );
    expect(PULSE_ASK_RULE.aider).toContain("o2b tool-call brain_pulse");
    expect(PULSE_ASK_RULE.aider).not.toContain("!");
  });

  test("it is frozen, so no surface can change it", () => {
    expect(Object.isFrozen(PULSE_ASK_RULE)).toBe(true);
    for (const part of ["footer", "turnReminder", "readNote"] as const)
      expect(Object.isFrozen(PULSE_ASK_RULE[part])).toBe(true);
  });
});

describe("the server instructions", () => {
  test.each([
    ["the full scope", TOOL_SCOPE.full, undefined],
    ["the writer scope", TOOL_SCOPE.writer, undefined],
    ["the catalog scope", TOOL_SCOPE.catalog, undefined],
    ["the recall profile", TOOL_SCOPE.full, TOOL_SURFACE_PROFILES["recall"]!.window],
    ["the minimal profile", TOOL_SCOPE.full, TOOL_SURFACE_PROFILES["minimal"]!.window],
  ] as const)(
    "%s carries both halves in the first 2048 characters and the boundary once",
    (_n, scope, window) => {
      const text = instructions(scope, window);
      expect(text.slice(0, 2048)).toContain(PULSE_ASK_RULE.instruction);
      expect(text.split(PULSE_ASK_RULE.instruction).length - 1).toBe(1);
      expect(text).toContain(PULSE_ASK_RULE.boundary);
      expect(text).toContain(
        "A child session or a subagent never writes the board: it reads it and puts its questions " +
          `for the owner into its report, ${PULSE_ASK_RULE.parent}.`,
      );
    },
  );

  test("a window that withholds brain_pulse withholds the rule with it", () => {
    const text = instructions(TOOL_SCOPE.full, { disabledTools: ["brain_pulse"] });
    expect(text).not.toContain(PULSE_ASK_RULE.instruction);
    expect(text).not.toContain(PULSE_ASK_RULE.boundary);
  });
});

describe("the reminders of each turn", () => {
  test("the footer of the block and the turn reminder end with the ask rule's sentence", async () => {
    const { pulseLanguage } = await import("../../../src/core/pulse/i18n.ts");
    for (const tag of ["en", "ru"] as const) {
      const { strings } = pulseLanguage(tag);
      expect(strings.blockFooter).toBe(
        `${PULSE_NOTICE_RULE.footer[tag]} ${PULSE_ASK_RULE.footer[tag]}`,
      );
      expect(strings.turnReminder).toBe(
        `${PULSE_NOTICE_RULE.turnReminder[tag]} ${PULSE_ASK_RULE.turnReminder[tag]}`,
      );
    }
  });
});

describe("the tool and its parameters", () => {
  test("the description of brain_pulse states both halves, within its cap", () => {
    expect(pulseTool.description).toStartWith(
      `Pulse board: ${PULSE_NOTICE_RULE.tool}; ${PULSE_ASK_RULE.toolAsk}.`,
    );
    expect(pulseTool.description.length).toBeLessThanOrEqual(TOOL_DESCRIPTION_MAX);
    expect(auditToolDescriptions(PULSE_TOOLS)).toEqual([]);
    const properties = (
      pulseTool.inputSchema as { properties: Record<string, { description: string }> }
    ).properties;
    expect(properties["op"]!.description).toBe(PULSE_ASK_RULE.op);
  });

  test("waiting and meanwhile say when to choose which and where the boundary runs", () => {
    expect(changeProperties["waiting"]!.description).toBe(PULSE_ASK_RULE.waiting);
    expect(changeProperties["meanwhile"]!.description).toBe(PULSE_ASK_RULE.meanwhile);
    for (const name of ["waiting", "meanwhile"])
      expect(changeProperties[name]!.description.length, name).toBeLessThanOrEqual(
        PROPERTY_DESCRIPTION_MAX,
      );
  });
});

describe("hosts without hooks", () => {
  test("the brain-memory skill and the aider template carry the full wording", () => {
    for (const path of [
      "skills/brain-memory/SKILL.md",
      "plugins/codex/skills/brain-memory/SKILL.md",
      "templates/install/aider-context.md.tmpl",
    ]) {
      // The skill writes the tool's name in code spans.
      const text = flat(path).replaceAll("`", "");
      expect(text, path).toContain(
        "The owner reacts only to the pulse board: an ask that is only in the chat does not " +
          "exist for the owner.",
      );
      expect(text, path).toContain(
        "Raise an item for what is the owner's: an irreversible or outward step (deleting " +
          "data, a merge, a release, a deploy, a message to a third party), new scope, or a " +
          "real ambiguity about what was ordered.",
      );
      expect(text, path).toContain("blocked only when no safe work remains");
      expect(text, path).toContain(
        (path.endsWith(".tmpl") ? PULSE_ASK_RULE.aider : PULSE_ASK_RULE.skill).replaceAll("`", ""),
      );
    }
  });

  test("a read answer carries the rule as one line after the board language note", () => {
    const en = pulseReadNoteOf("en");
    expect(en).toStartWith("Board language: en. Write every text the owner reads");
    expect(en).toEndWith(PULSE_ASK_RULE.readNote.en);
    expect(pulseReadNoteOf("ru")).toEndWith(PULSE_ASK_RULE.readNote.ru);
    // A short line: it takes little of the answer's preview budget.
    expect([...en].length).toBeLessThan(420);
  });
});

describe("the end-of-turn message", () => {
  test("it offers two ways, never to finish unchanged", () => {
    const text = pulseAskText(["Waiting for your word."], "model");
    expect(text).toBe(
      "Open Second Brain: your answer withholds a step until the owner's word, or asks the " +
        "owner to choose or approve, and names no pulse item that asks the owner (a notice " +
        'asks nothing): "Waiting for your word.". Raise it with brain_pulse and name its ' +
        "token on that line when it is the owner's (an irreversible or outward step, new " +
        "scope, a real ambiguity); otherwise take the decision yourself and do the step now. " +
        "Never finish waiting for the owner's word.",
    );
    expect(text).not.toContain("finish without changing anything");
    expect(text).not.toContain("!");
    expect(text).toContain('"Waiting for your word."');
  });

  test("the verdict source is named for the audit line", () => {
    expect(verdictSourceText("question_mark")).toBe("question mark");
    expect(verdictSourceText("model")).toBe("decision model");
  });
});
