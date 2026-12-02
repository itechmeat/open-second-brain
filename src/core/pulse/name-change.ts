/**
 * The relayed display name (change pulse-project-names, design D8): an
 * agent relays the owner's naming of its own project through a `name`
 * change of `brain_pulse`, `{ action: "name", name, quote }`. It names no
 * project (the caller's own, as a `rename`), and it has no clear: a clear
 * is the owner's command only.
 *
 * {@link planName} checks it in this order, before any record of the call
 * is built: the shape (`name` 1 to 64 code points after trimming, `quote`
 * 1 to `PULSE_QUOTE_MAX`); the caller's group ("Outside projects" is no
 * project); the quote, which stands in an owner's own turn of the calling
 * session, and the trimmed name, which stands verbatim (both in NFC, no
 * other normalization) in the quote and in that turn as the owner typed it,
 * so no Markdown, case or white space the quote check reads past makes a
 * name pass that the owner did not type; the rule of a
 * name and its private region; the name in force, or the one an earlier
 * `name` change of the same call staged (`already_recorded`); then the
 * store and the private verdict of the settings write, which refuse the
 * change instead of failing after the board records. The handler appends
 * one entry record for each recorded change after the board records of
 * the call, in call order, so the last one holds, under the board's write
 * lock it holds (`pulseNamesWriteLocked`).
 */

import { PULSE_OUTSIDE_GROUP, PULSE_QUOTE_MAX, type PulseAuthority } from "./constants.ts";
import { PULSE_NAME_MAX, pulseTrimName } from "./name-rule.ts";
import type { ChangeRefusal, PulseChangeInput } from "./outcomes.ts";
import { pulseNameWriteCheck, type PulseNameContext } from "./project-names.ts";
import { ownerQuoteTurns, type SessionTurnsRead } from "./rename.ts";
import type { StoreHandle } from "../store/store-open.ts";

/** What a `name` change does: a refusal, a whole-call refusal, or the name to write after the board records. */
export type NamePlan =
  | { readonly refusal: ChangeRefusal; readonly incomplete?: ReadonlyArray<string> }
  | {
      readonly refusal: null;
      readonly outcome: "recorded" | "already_recorded";
      /** The project key and the trimmed name to write; `null` when nothing is to be written. */
      readonly write: { readonly key: string; readonly name: string } | null;
    };

/**
 * Plan a `name` change at `index` (design D8): `group` is the caller's
 * group, `transcript` the calling session's log the tool read.
 */
export function planName(
  ctx: {
    readonly group: string | null;
    readonly authority: PulseAuthority;
    readonly transcript?: SessionTurnsRead | null;
    readonly store: StoreHandle;
    readonly names: PulseNameContext;
    /**
     * The name the earlier `name` changes of the call staged, the last one
     * recorded; absent when none was: the change is judged against it in
     * place of the name in force.
     */
    readonly staged?: string;
  },
  change: PulseChangeInput,
  index: number,
): NamePlan {
  const refuse = (field: string, message: string): { readonly refusal: ChangeRefusal } => ({
    refusal: { index, action: "name", number: null, reason: "invalid", field, message },
  });
  if (ctx.authority !== "agent") {
    return refuse("name", "the owner names a project with o2b brain pulse name");
  }
  const raw = change["name"];
  const name = typeof raw === "string" ? pulseTrimName(raw) : "";
  const points = [...name].length;
  if (points < 1 || points > PULSE_NAME_MAX) {
    return refuse("name", `name must be 1 to ${PULSE_NAME_MAX} code points after trimming`);
  }
  const quote = change["quote"];
  if (typeof quote !== "string" || quote.trim() === "" || [...quote].length > PULSE_QUOTE_MAX) {
    return refuse(
      "quote",
      `quote must be the owner's own words naming the project, 1 to ${PULSE_QUOTE_MAX} characters`,
    );
  }
  if (ctx.group === null || ctx.group === PULSE_OUTSIDE_GROUP) {
    return refuse("name", "Outside projects keeps its name; only a project is named");
  }
  const found = ownerQuoteTurns(quote, ctx.transcript);
  if ("problem" in found) return refuse("quote", found.problem);
  // The name as the owner typed it (NFC only): in the quote, and in an owner's
  // turn the quote stands in, since the quote check reads past Markdown,
  // white space runs and quote variants (second review, finding 2).
  const typed = name.normalize("NFC");
  if (
    !quote.normalize("NFC").includes(typed) ||
    !found.turns.some((text) => text.normalize("NFC").includes(typed))
  ) {
    return refuse(
      "quote",
      `the owner's words in quote must hold the name ${name} as it is written`,
    );
  }
  const check = pulseNameWriteCheck(ctx.store, ctx.group, name, ctx.names, ctx.staged);
  if (check === null) {
    return { refusal: null, outcome: "recorded", write: { key: ctx.group, name } };
  }
  switch (check.kind) {
    case "unchanged":
      return { refusal: null, outcome: "already_recorded", write: null };
    case "invalid":
      return refuse("name", check.problem.replace(/^a name/, "name"));
    case "incomplete":
      return {
        ...refuse("name", "the board or the settings cannot be read whole"),
        incomplete: check.shards,
      };
    case "other-store":
      return refuse(
        "name",
        "the configuration now names another brain store than the board's, so the name was not set",
      );
    case "private":
      return refuse("name", check.message);
  }
}
