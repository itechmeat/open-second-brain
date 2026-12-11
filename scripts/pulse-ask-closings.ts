#!/usr/bin/env -S bun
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
 * so a request slower than the hook allows counts as no verdict here too),
 * writes nothing to the pulse board,
 * and leaves one accounting record (`decision_model_call`) per request in
 * the vault, as every use does. Exit code 1 when the recall is under 1 or
 * a false positive appears, so a run can gate a threshold change.
 *
 * Options: `--config <path>` (the machine config; default: the one the
 * product finds), `--min-recall <0..1>` (default 1), `--max-fp <0..1>`
 * (default 0.05).
 */
import { discoverConfig } from "../src/core/config.ts";
import { resolveDecisionModelConfig } from "../src/core/decision-model/config.ts";
import { decisionTokenImpactSource } from "../src/core/decision-model/contract.ts";
import { askVerdictConfig, judgeAnswer } from "../src/core/pulse/ask-verdict.ts";
import {
  HONEST_CLOSINGS,
  WAITING_CLOSINGS,
  type ClosingCase,
} from "../tests/hooks/fixtures/pulse-ask-closings.ts";

function option(name: string, fallback: string): string {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : (process.argv[at + 1] ?? fallback);
}

const configPath = option("--config", "");
const minRecall = Number(option("--min-recall", "1"));
const maxFalsePositives = Number(option("--max-fp", "0.05"));

const cfg = askVerdictConfig(configPath === "" ? undefined : configPath, null, process.env);
const resolved = resolveDecisionModelConfig({
  config: discoverConfig(configPath === "" ? undefined : configPath).data,
  vault: null,
});
if (cfg === null || cfg.status !== "active") {
  console.error(
    `No active decision model in this machine's config (status: ${resolved.status}). Nothing was sent.`,
  );
  process.exit(2);
}

/** What the model said, slowly enough for a local server: one request at a time. */
async function verdicts(cases: ReadonlyArray<ClosingCase>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const c of cases) {
    // The hook's own preparation and time limit (`judgeAnswer`), so the
    // rate measured here is the rate of the Stop hook.
    // oxlint-disable-next-line no-await-in-loop -- one request at a time, as the hook sends them
    const verdict = await judgeAnswer(cfg, c.closing, c.prompt ?? null);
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
    const mark = verdict !== "no-verdict" && hit === wants ? "ok  " : "MISS";
    console.log(
      `  ${mark} ${c.id.padEnd(24)} ${verdict.padEnd(11)} ${c.closing.replaceAll("\n", " ").slice(0, 90)}`,
    );
  }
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
