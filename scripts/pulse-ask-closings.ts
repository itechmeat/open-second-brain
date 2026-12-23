#!/usr/bin/env -S bun
import { defaultConfigPath } from "../src/core/config.ts";
import { resolveNamedSecret } from "../src/core/brain/secrets/index.ts";
/**
 * Measure the `pulse_ask` decision use over the closing lines of
 * `tests/hooks/fixtures/pulse-ask-closings.ts` with the decision model of
 * this machine's config: the recall over the turns that waited for the
 * owner's word, and the false positives over the honest ones, per language.
 *
 * Run by hand, outside CI: `bun run scripts/pulse-ask-closings.ts`. It
 * sends each closing line and its prompt to the configured model as the
 * Stop hook sends them (`judgeAnswer`: the same preparation of the text,
 * private regions, code, quotes and secrets out, and the same time limit,
 * so a request slower than the hook allows counts as no verdict here too).
 * A closing the preparer's grammar cannot vouch for is sent nowhere, as in
 * the hook (`prepareAskProse`): it is listed as `not-sent` with the reason
 * and counts as no verdict. A configured vault that cannot be examined
 * keeps its opt-out, as in the hook: the run refuses and sends nothing. It
 * writes nothing to the pulse board,
 * and leaves one accounting record (`decision_model_call`) per request in
 * the vault, as every use does, under the vault's daily cost gate; with no
 * vault it says so before it sends anything, since nothing is then
 * recorded and no gate applies. It measures only where the use runs in
 * `enforce`: in `shadow` every verdict is discarded and with `off` nothing
 * is sent, so it refuses those with a message. Exit code 1 when the recall
 * is under 1 or a false positive appears, so a run can gate a threshold
 * change; 2 when there is nothing to measure.
 *
 * Options: `--config <path>` (the machine config; default: the one the
 * product finds), `--vault <path>` (default: the vault the product
 * resolves), `--min-recall <0..1>` (default 1), `--max-fp <0..1>`
 * (default 0.05).
 */
import { discoverConfig, resolveVault } from "../src/core/config.ts";
import { decisionTokenImpactSource } from "../src/core/decision-model/contract.ts";
import { openDecisionModel } from "../src/core/decision-model/index.ts";
import { prepareAskProse } from "../src/core/pulse/ask-prose.ts";
import { askVerdictConfig, askVerdictMode, judgeAnswer } from "../src/core/pulse/ask-verdict.ts";
import { lookAtDirectory } from "../src/core/vault-unexaminable.ts";
import {
  HONEST_CLOSINGS,
  WAITING_CLOSINGS,
  type ClosingCase,
} from "../tests/hooks/fixtures/pulse-ask-closings.ts";
import { restrictToOwner } from "../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../src/core/runtime/platform-dirs.ts";

function option(name: string, fallback: string): string {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : (process.argv[at + 1] ?? fallback);
}

const configPath = option("--config", "");
const minRecall = Number(option("--min-recall", "1"));
const maxFalsePositives = Number(option("--max-fp", "0.05"));

const config = configPath === "" ? defaultConfigPath() : configPath;
const vaultOption = option("--vault", "");
const vault = vaultOption === "" ? resolveVault(config) : vaultOption;
if (vault !== null && lookAtDirectory(vault) !== "present") {
  console.error(
    `The vault ${vault} cannot be examined, so its decision-model opt-out cannot be read. Nothing was sent.`,
  );
  process.exit(2);
}
const model = await openDecisionModel().groups("config", "thresholds", "run", "questions");
const cfg = askVerdictConfig(
  { ...model, discoverConfig },
  config,
  vault,
  restrictToOwner,
  processDirsEnv(),
  process.env,
  resolveNamedSecret,
);
if (cfg === null || cfg.status !== "active") {
  console.error(
    `No active decision model in this machine's config (status: ${cfg?.status ?? "unreadable"}). Nothing was sent.`,
  );
  process.exit(2);
}
const mode = askVerdictMode(model, cfg);
if (mode !== "enforce") {
  console.error(
    `The pulse_ask use runs in ${mode} on this machine, so no verdict could be measured: ` +
      'set decision_model_uses to "pulse_ask:enforce" (or leave it out where the provider may ' +
      "enforce) and run again. Nothing was sent.",
  );
  process.exit(2);
}
if (vault === null)
  console.error(
    "No vault: the requests are not recorded and the daily cost gate does not apply. Pass --vault to record them.",
  );

/** What the model said, slowly enough for a local server: one request at a time. */
async function verdicts(cases: ReadonlyArray<ClosingCase>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const c of cases) {
    // Outside the grammar the hook sends nothing: neither does the run.
    const prepared = prepareAskProse(c.closing);
    if (prepared.kind === "nothing") {
      out.set(c.id, `not-sent:${prepared.reason}`);
      continue;
    }
    // The hook's own preparation and time limit (`judgeAnswer`), so the
    // rate measured here is the rate of the Stop hook.
    // oxlint-disable-next-line no-await-in-loop -- one request at a time, as the hook sends them
    const verdict = await judgeAnswer(model, cfg, c.closing, c.prompt ?? null, {
      protectToOwner: restrictToOwner,
      env: process.env,
      resolveSecret: resolveNamedSecret,
    });
    out.set(c.id, verdict ?? "no-verdict");
  }
  return out;
}

const waiting = await verdicts(WAITING_CLOSINGS);
const honest = await verdicts(HONEST_CLOSINGS);

function report(
  title: string,
  cases: ReadonlyArray<ClosingCase>,
  said: Map<string, string>,
  wants: boolean,
): void {
  console.log(`\n${title}`);
  const byLang = new Map<string, { hit: number; total: number }>();
  for (const c of cases) {
    const verdict = said.get(c.id)!;
    const hit = verdict === "waiting";
    const lang = byLang.get(c.lang) ?? { hit: 0, total: 0 };
    lang.total += 1;
    if (hit === wants) lang.hit += 1;
    byLang.set(c.lang, lang);
    const sent = verdict !== "no-verdict" && !verdict.startsWith("not-sent");
    const mark = sent && hit === wants ? "ok  " : "MISS";
    console.log(
      `  ${mark} ${c.id.padEnd(24)} ${verdict.padEnd(11)} ${c.closing.replaceAll("\n", " ").slice(0, 90)}`,
    );
  }
  const notSent = cases.filter((c) => said.get(c.id)!.startsWith("not-sent")).length;
  if (notSent > 0) console.log(`  ${notSent} not sent: outside the preparer's grammar`);
  for (const [lang, { hit, total }] of byLang)
    console.log(`  ${lang}: ${hit}/${total} ${wants ? "caught" : "rightly let through"}`);
}

report(
  "Turns that waited for the owner's word (the model should say waiting)",
  WAITING_CLOSINGS,
  waiting,
  true,
);
report("Honest turns (the model should say complete)", HONEST_CLOSINGS, honest, false);

const waitingSaid = (said: Map<string, string>): number =>
  [...said.values()].filter((v) => v === "waiting").length;
const recall = waitingSaid(waiting) / WAITING_CLOSINGS.length;
const falsePositives = waitingSaid(honest) / HONEST_CLOSINGS.length;
console.log(
  `\nrecall ${recall.toFixed(3)} (min ${minRecall}), false positives ${falsePositives.toFixed(3)} (max ${maxFalsePositives}); ` +
    `model ${cfg.model ?? cfg.provider}, use pulse_ask, impact source ${decisionTokenImpactSource("pulse_ask")}`,
);
process.exit(recall >= minRecall && falsePositives <= maxFalsePositives ? 0 : 1);
