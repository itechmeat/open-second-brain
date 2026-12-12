/**
 * The three-way merge of an edited page (`render.ts`): the last render
 * (the merge base), what the user left on disk and the new render, with
 * the fixed lines (`pages.ts` `isFixedLineKey`: links and counts the
 * renderer derives) owned by the render.
 *
 *  - A fixed line the user reworded or deleted is put back as the base had
 *    it first (`corrections.ts` `withFixedLinesRestored`), so the user's
 *    side never changes one.
 *  - Each fixed line is then merged as its key on all three sides, not as
 *    its text: a link whose text the render changed is still the same line,
 *    a stable anchor of the merge, and a line the user put right beside it
 *    is no conflict with the new link. After the merge each key is the text
 *    the render gives it now, and a key the render no longer has is gone.
 *  - A line the user added is recorded before the page is rendered, and the
 *    render places it after the nearest line above it that is no fixed
 *    line. Where the user put it among fixed lines, the merge meets it twice,
 *    once where the user typed it and once where the render placed it; it
 *    is kept once, where the render placed it, where every later render
 *    keeps it.
 */

import { isFixedLineKey } from "./pages.ts";
import { withFixedLinesRestored } from "./corrections.ts";
import { matchLines, mergeLinesTagged, type MergedLine } from "./line-diff.ts";

/** What a fixed line is merged as: its key, in a form no page line has. */
function fixedToken(key: string): string {
  return `\u0000${key}`;
}

/**
 * The page `edited` merged with the new render `rendered` against `base`,
 * fixed lines as the render has them (see the head of this module).
 */
export function mergeEdit(
  base: ReadonlyArray<string>,
  baseKeys: ReadonlyArray<string | null>,
  edited: ReadonlyArray<string>,
  rendered: ReadonlyArray<string>,
  renderedKeys: ReadonlyArray<string | null>,
): string[] {
  const ours = withFixedLinesRestored(base, baseKeys, edited);
  // A page line never holds the character a token starts with; one that
  // does is merged as text, as before.
  if ([base, ours, rendered].some((lines) => lines.some((line) => line.includes("\u0000")))) {
    return mergeLinesTagged(base, ours, rendered).map((merged) => merged.line);
  }
  const fixedText = new Map<string, string>();
  rendered.forEach((line, i) => {
    const key = renderedKeys[i];
    if (isFixedLineKey(key)) fixedText.set(fixedToken(key!), line);
  });
  const asTokens = (lines: ReadonlyArray<string>, keys: ReadonlyArray<string | null>): string[] =>
    lines.map((line, i) => (isFixedLineKey(keys[i]) ? fixedToken(keys[i]!) : line));
  const baseTokens = asTokens(base, baseKeys);
  // The user's side holds the base's fixed lines as the base had them:
  // each takes its key where it aligns with the base.
  const toOurs = matchLines(base, ours);
  const oursKeys: Array<string | null> = ours.map(() => null);
  toOurs.forEach((j, i) => {
    if (j >= 0 && isFixedLineKey(baseKeys[i])) oursKeys[j] = baseKeys[i]!;
  });
  const oursTokens = asTokens(ours, oursKeys);
  const renderedTokens = asTokens(rendered, renderedKeys);
  const merged = mergeLinesTagged(baseTokens, oursTokens, renderedTokens);
  return keptOnce(merged, oursTokens, renderedTokens, fixedText);
}

/**
 * The merged lines with each fixed key as the render's text (gone when the
 * render has none), and no line kept more often than the user's side or
 * the render holds it: a copy taken from the user's side alone goes first.
 * Blank lines are layout, merged as they come.
 */
function keptOnce(
  merged: ReadonlyArray<MergedLine>,
  ours: ReadonlyArray<string>,
  rendered: ReadonlyArray<string>,
  fixedText: ReadonlyMap<string, string>,
): string[] {
  const count = (lines: Iterable<string>): Map<string, number> => {
    const out = new Map<string, number>();
    for (const line of lines) out.set(line, (out.get(line) ?? 0) + 1);
    return out;
  };
  const inOurs = count(ours);
  const inRendered = count(rendered);
  const inMerged = count(merged.map((m) => m.line));
  const extra = new Map<string, number>();
  for (const [line, n] of inMerged) {
    if (line.trim() === "") continue;
    const allowed = Math.max(inOurs.get(line) ?? 0, inRendered.get(line) ?? 0);
    if (n > allowed) extra.set(line, n - allowed);
  }
  const out: string[] = [];
  for (const { line, side } of merged) {
    const surplus = extra.get(line) ?? 0;
    if (side === "ours" && surplus > 0) {
      extra.set(line, surplus - 1);
      continue;
    }
    if (line.startsWith("\u0000")) {
      const text = fixedText.get(line);
      if (text !== undefined) out.push(text);
      continue;
    }
    out.push(line);
  }
  return out;
}
