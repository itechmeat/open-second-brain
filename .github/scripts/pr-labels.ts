/**
 * Whether a pull request asks for the complete test suite.
 *
 *   bun .github/scripts/pr-labels.ts --repository <owner/name> --number <n>
 *
 * Reads the pull request's live labels on every attempt, reruns included,
 * with `GET /repos/{owner}/{repo}/pulls/{number}` and the job token, and
 * appends `force=<decision>` to $GITHUB_OUTPUT:
 *
 *   label             the exact label `full-suite` is present
 *   label-unreadable  the labels could not be established: an error
 *                     status (a denied token included), no answer, a body
 *                     that is not JSON, an answer for another pull
 *                     request, or labels that are not a complete array of
 *                     named objects
 *   (empty)           a valid answer without that label: selection
 *
 * Only reads. It adds no label and starts on no label event.
 */

import { appendFileSync } from "node:fs";

import { fetchGet, option, type Get } from "./github-get.ts";

/** The label that asks for every test. */
export const FULL_SUITE_LABEL = "full-suite";

export type LabelDecision = "label" | "label-unreadable" | null;

export interface LabelReading {
  readonly decision: LabelDecision;
  readonly detail: string;
}

/** The path the decision reads. */
export function pullPath(repository: string, number: number): string {
  return `/repos/${repository}/pulls/${number}`;
}

/** Read the labels of pull request `number` of `repository` through `get`. */
export async function readLabels(
  get: Get,
  repository: string,
  number: number,
): Promise<LabelReading> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !Number.isSafeInteger(number) || number < 1) {
    return { decision: "label-unreadable", detail: "no valid repository and pull request number" };
  }
  let status: number;
  let body: string;
  try {
    ({ status, body } = await get(pullPath(repository, number)));
  } catch (error) {
    return { decision: "label-unreadable", detail: `no answer: ${(error as Error).message}` };
  }
  if (status !== 200) return { decision: "label-unreadable", detail: `status ${status}` };
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return { decision: "label-unreadable", detail: "the answer is not JSON" };
  }
  if (typeof value !== "object" || value === null) {
    return { decision: "label-unreadable", detail: "the answer is not an object" };
  }
  const pull = value as { number?: unknown; labels?: unknown };
  if (pull.number !== number) {
    return { decision: "label-unreadable", detail: "the answer is for another pull request" };
  }
  const labels = pull.labels;
  if (
    !Array.isArray(labels) ||
    !labels.every(
      (label) =>
        typeof label === "object" &&
        label !== null &&
        typeof (label as { name?: unknown }).name === "string",
    )
  ) {
    return { decision: "label-unreadable", detail: "the labels are not a list of named labels" };
  }
  const names = labels.map((label) => (label as { name: string }).name);
  if (names.includes(FULL_SUITE_LABEL)) return { decision: "label", detail: "labelled full-suite" };
  return { decision: null, detail: `${names.length} labels, none of them full-suite` };
}

async function main(argv: ReadonlyArray<string>): Promise<number> {
  const repository = option(argv, "repository") ?? "";
  const number = Number(option(argv, "number") ?? "");
  const reading = await readLabels(fetchGet(), repository, number);
  console.log(`labels: ${reading.detail}`);
  const output = process.env["GITHUB_OUTPUT"];
  if (output === undefined || output === "") {
    console.error("GITHUB_OUTPUT is not set");
    return 1;
  }
  appendFileSync(output, `force=${reading.decision ?? ""}\n`);
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
