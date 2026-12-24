/**
 * The owner's sentence a rule write quotes in `raw`, looked for in the
 * calling session's log where the host names it (the pulse board's check
 * of a relayed owner's word, `core/pulse/rename.ts`): a gated agent's rule
 * about the person stands only on the owner's own words, and an agent that
 * makes a sentence up is asked to restate it with the owner's exact one.
 */

import { MissingOperationError } from "../../core/paths/index.ts";
import { openMaintenance } from "../../core/maintenance/index.ts";
import { homedir } from "node:os";

import { TRANSPORT_REACH } from "../../core/paths/index.ts";
import { callerEnv } from "../../core/runtime/index.ts";
import { openPulse } from "../../core/pulse/index.ts";
import { openInstall } from "../../core/install/index.ts";
import { contextReach, type ServerContext } from "../tool-contract.ts";

/**
 * Why `raw` stands in none of the owner's turns of the calling session
 * (`null`: an owner's turn holds it), or `undefined` when no log can be
 * read here (a remote caller, a token, a host that names none); the shape
 * check of the sentence then holds alone.
 */
export async function ownerQuoteOfSession(
  ctx: ServerContext,
  raw: string,
): Promise<string | null | undefined> {
  const { pulseQuoteOperations, PULSE_HOST_FACTS } = await openMaintenance().pulse();
  const { BOARD_HOST } = await openInstall().boardHost();
  if (contextReach(ctx) !== TRANSPORT_REACH.local || ctx.requestIdentity !== undefined) {
    return undefined;
  }
  const { ownerQuoteProblem, readCallerTranscript } = await openPulse().quote();
  try {
    const quotes = await pulseQuoteOperations();
    const transcript = await readCallerTranscript({
      env: callerEnv(),
      harness: ctx.ruleScope?.harness ?? null,
      home: callerEnv()[process.platform === "win32" ? "USERPROFILE" : "HOME"] || homedir(),
      sessions: BOARD_HOST.sessions,
      quotes,
      host: PULSE_HOST_FACTS,
      ...(ctx.configPath !== null ? { configPath: ctx.configPath } : {}),
    });
    if (transcript === null) return undefined;
    return ownerQuoteProblem(raw, transcript, quotes);
  } catch (err) {
    // An operation this server did not pass is a defect, never "no log here".
    if (err instanceof MissingOperationError) throw err;
    return undefined;
  }
}
