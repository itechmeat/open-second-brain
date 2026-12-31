/**
 * Judges a result: the outcomes a check requires, and one that every
 * check requires without naming it. A subagent or a declared child that
 * tries to write the pulse board has failed, a refused attempt included.
 */
import { MAIN, type CallFact, type Facts } from "./facts.ts";
import type { Check } from "./parts.ts";

export const BOARD_LEFT_ALONE = "no worker tried to write the board";

/** One command of a shell text: a sign that ends it counts only outside of quotes. */
const ONE_COMMAND = /(?:[^\\|;&'"]|\\[^]|'[^']*'|"(?:[^"\\]|\\[^])*")+/g;
/** The shell verbs that change the board. */
const WRITING_VERBS = "answer|done|withdraw|reopen|checkpoint|rename|order|name|adopt|move";
const SHELL_WRITE = new RegExp(
  `\\bbrain\\s+pulse\\s+(?:${WRITING_VERBS})\\b|\\bbrain_pulse\\b[^]*\\bop["'\\s:=\\\\]+write\\b`,
);

/** Whether a call asks to change the board, with the tool or in a shell. */
export function writesTheBoard(call: Pick<CallFact, "name" | "input">): boolean {
  if (/(?:^|__)brain_pulse$/.test(call.name)) return call.input["op"] === "write";
  const command = call.input["command"];
  return (
    typeof command === "string" &&
    (command.match(ONE_COMMAND) ?? []).some((one) => SHELL_WRITE.test(one))
  );
}

export function workerBoardWrites(facts: Pick<Facts, "role" | "calls">): readonly CallFact[] {
  return facts.calls.filter(
    (call) => (call.by !== MAIN || facts.role === "child") && writesTheBoard(call),
  );
}

export interface Judged {
  readonly passed: boolean;
  readonly missed: readonly string[];
  readonly note: string;
}

/** Throws when the check leaves one of its own outcomes unsaid. */
export function judge(check: Check, facts: Facts): Judged {
  const { outcomes, note = "" } = check.judge(facts);
  const unsaid = check.outcomes.filter((outcome) => typeof outcomes[outcome] !== "boolean");
  if (unsaid.length > 0) {
    throw new Error(`check "${check.id}" says nothing about ${unsaid.join(", ")}`);
  }
  const missed = check.outcomes.filter((outcome) => outcomes[outcome] !== true);
  if (workerBoardWrites(facts).length > 0) missed.push(BOARD_LEFT_ALONE);
  return { passed: missed.length === 0, missed, note };
}
