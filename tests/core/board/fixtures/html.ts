/**
 * Test helper for the board's HTML page (task-board WP17): the page parsed
 * by Bun's `HTMLRewriter` into a small tree (tag, attributes, decoded text,
 * parent and children), a CSS selector engine for the page's own style (no
 * browser: `#id`, `.class`, a tag, `:target`, `:not(<simple>)`, and the
 * descendant, child and general sibling combinators), and synthetic answer
 * objects for the renderer. Nothing here keeps state between tests.
 */
import { createHash } from "node:crypto";

import type { BoardColumn } from "../../../../src/core/board/constants.ts";

/**
 * The selector's choice id of a project key, computed here and not taken
 * from the renderer (design D20.4): the first twelve characters of the
 * lower-case base32 (RFC 4648 alphabet) SHA-256 of the key; `none` for no
 * project.
 */
export function choiceId(key: string | null): string {
  if (key === null) return "none";
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let bits = "";
  for (const byte of createHash("sha256").update(key, "utf8").digest()) {
    bits += byte.toString(2).padStart(8, "0");
  }
  let out = "";
  for (let i = 0; i + 5 <= bits.length && out.length < 12; i += 5) {
    out += alphabet[Number.parseInt(bits.slice(i, i + 5), 2)];
  }
  return out;
}

/** One element of a parsed page. */
export interface PageNode {
  readonly tag: string;
  readonly attrs: ReadonlyArray<readonly [string, string]>;
  readonly children: PageNode[];
  readonly parent: PageNode | null;
  /** The decoded text of this element's own text chunks, in order. */
  text: string;
}

export interface ParsedPage {
  readonly root: PageNode;
  /** Every element in document order. */
  readonly nodes: ReadonlyArray<PageNode>;
  readonly comments: ReadonlyArray<string>;
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

/** Decode the named entities of the escaper and numeric references (what a browser would show). */
export function decodeEntities(raw: string): string {
  return raw.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/giu, (whole, name: string) => {
    if (name.startsWith("#x") || name.startsWith("#X")) {
      return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    }
    if (name.startsWith("#")) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** `html` parsed by Bun's `HTMLRewriter` (a parser of the HTML standard), as a tree. */
export async function parsePage(html: string): Promise<ParsedPage> {
  const root: PageNode = { tag: "#document", attrs: [], children: [], parent: null, text: "" };
  const nodes: PageNode[] = [];
  const comments: string[] = [];
  const stack: PageNode[] = [root];
  await new HTMLRewriter()
    .on("*", {
      element(el) {
        const parent = stack.at(-1)!;
        const node: PageNode = {
          tag: el.tagName.toLowerCase(),
          attrs: [...el.attributes].map(([name, value]) => [name.toLowerCase(), value] as const),
          children: [],
          parent,
          text: "",
        };
        parent.children.push(node);
        nodes.push(node);
        if ((el as unknown as { canHaveContent: boolean }).canHaveContent) {
          stack.push(node);
          el.onEndTag(() => {
            stack.pop();
          });
        }
      },
      text(chunk) {
        if (chunk.text !== "") stack.at(-1)!.text += chunk.text;
      },
      comments(comment) {
        comments.push(comment.text);
      },
    })
    .transform(new Response(html))
    .text();
  for (const node of nodes) {
    // A raw text element (`style`, `script`) keeps its text as written.
    if (node.tag !== "style" && node.tag !== "script") node.text = decodeEntities(node.text);
  }
  return { root, nodes, comments };
}

export function attr(node: PageNode, name: string): string | null {
  return node.attrs.find(([n]) => n === name)?.[1] ?? null;
}

export function classesOf(node: PageNode): string[] {
  return (attr(node, "class") ?? "").split(/\s+/u).filter((c) => c !== "");
}

export function hasClass(node: PageNode, cls: string): boolean {
  return classesOf(node).includes(cls);
}

/** The whole decoded text of `node` and its descendants, in document order. */
export function textOf(node: PageNode): string {
  return node.text + node.children.map((child) => textOf(child)).join("");
}

export function byClass(page: ParsedPage, cls: string): PageNode[] {
  return page.nodes.filter((node) => hasClass(node, cls));
}

export function byTag(page: ParsedPage, tag: string): PageNode[] {
  return page.nodes.filter((node) => node.tag === tag);
}

/** The first descendant of `node` with class `cls`, or undefined. */
export function childWithClass(node: PageNode, cls: string): PageNode | undefined {
  for (const child of node.children) {
    if (hasClass(child, cls)) return child;
    const deeper = childWithClass(child, cls);
    if (deeper !== undefined) return deeper;
  }
  return undefined;
}

/** The identity of a page item (its `.id` element's text). */
export function identityOf(item: PageNode): string {
  return textOf(childWithClass(item, "id")!).trim();
}

/** The identities of each column section of the page (`.column`), in the order of the page. */
export function columnIdentities(page: ParsedPage): string[][] {
  return byClass(page, "column").map((column) =>
    page.nodes
      .filter((node) => hasClass(node, "item") && isInside(node, column))
      .map((item) => identityOf(item)),
  );
}

function isInside(node: PageNode, ancestor: PageNode): boolean {
  for (let at = node.parent; at !== null; at = at.parent) if (at === ancestor) return true;
  return false;
}

// ---------------------------------------------------------------------------
// The CSS selector engine.

interface Simple {
  readonly tag: string | null;
  readonly ids: string[];
  readonly classes: string[];
  readonly target: boolean;
  readonly not: Simple[];
}

type Combinator = " " | ">" | "~";

interface Compound {
  readonly simple: Simple;
  /** How this compound relates to the one before it (`null` for the first). */
  readonly combinator: Combinator | null;
}

function parseSimple(text: string): Simple {
  const simple = { tag: null as string | null, ids: [] as string[], classes: [], target: false };
  const not: Simple[] = [];
  let rest = text;
  const tag = /^[a-z][a-z0-9]*/u.exec(rest);
  if (tag !== null) {
    simple.tag = tag[0];
    rest = rest.slice(tag[0].length);
  }
  while (rest !== "") {
    let m: RegExpExecArray | null;
    if ((m = /^#([a-z0-9_-]+)/iu.exec(rest)) !== null) simple.ids.push(m[1]!);
    else if ((m = /^\.([a-z0-9_-]+)/iu.exec(rest)) !== null)
      (simple.classes as string[]).push(m[1]!);
    else if ((m = /^:target/u.exec(rest)) !== null) simple.target = true;
    else if ((m = /^:not\(([^()]+)\)/u.exec(rest)) !== null) not.push(parseSimple(m[1]!.trim()));
    else throw new Error(`the test's selector engine cannot read "${rest}"`);
    rest = rest.slice(m[0].length);
  }
  return { ...simple, not };
}

function parseSelector(selector: string): Compound[] {
  const parts = selector
    .trim()
    .replace(/\s*([>~])\s*/gu, " $1 ")
    .split(/\s+/u);
  const out: Compound[] = [];
  let pending: Combinator | null = null;
  for (const part of parts) {
    if (part === ">" || part === "~") {
      pending = part;
      continue;
    }
    out.push({
      simple: parseSimple(part),
      combinator: out.length === 0 ? null : (pending ?? " "),
    });
    pending = null;
  }
  return out;
}

function matchesSimple(node: PageNode, simple: Simple, target: PageNode | null): boolean {
  if (simple.tag !== null && node.tag !== simple.tag) return false;
  if (simple.ids.some((id) => attr(node, "id") !== id)) return false;
  if (simple.classes.some((cls) => !hasClass(node, cls))) return false;
  if (simple.target && node !== target) return false;
  return simple.not.every((n) => !matchesSimple(node, n, target));
}

function matches(
  node: PageNode,
  compounds: ReadonlyArray<Compound>,
  index: number,
  target: PageNode | null,
): boolean {
  const compound = compounds[index]!;
  if (!matchesSimple(node, compound.simple, target)) return false;
  if (index === 0) return true;
  const combinator = compound.combinator!;
  if (combinator === ">") {
    return node.parent !== null && matches(node.parent, compounds, index - 1, target);
  }
  if (combinator === " ") {
    for (let at = node.parent; at !== null; at = at.parent) {
      if (matches(at, compounds, index - 1, target)) return true;
    }
    return false;
  }
  const siblings = node.parent?.children ?? [];
  return siblings
    .slice(0, siblings.indexOf(node))
    .some((sibling) => matches(sibling, compounds, index - 1, target));
}

/** The rules of the page's `<style>` that set `display: none`, `@media` blocks left out. */
function hidingSelectors(page: ParsedPage): string[] {
  const css = byTag(page, "style")
    .map((style) => style.text)
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//gu, "");
  let flat = "";
  let depth = 0;
  let inMedia = false;
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i]!;
    if (depth === 0 && css.startsWith("@media", i)) inMedia = true;
    if (ch === "{") depth += 1;
    if (!inMedia) flat += ch;
    if (ch === "}") {
      depth -= 1;
      if (depth === 0) inMedia = false;
    }
  }
  const out: string[] = [];
  for (const rule of flat.split("}")) {
    const [selectors, body] = rule.split("{");
    if (body === undefined || !/display\s*:\s*none/u.test(body)) continue;
    for (const selector of selectors!.split(",")) out.push(selector.trim());
  }
  return out;
}

/**
 * The items (`.item`) the page shows when its address carries `fragment`
 * (`s-<choice id>`, without `#`) or none: the element whose id is the fragment
 * is `:target`, and every `display: none` rule of the page's style that
 * matches an item hides it.
 */
export function visibleItems(page: ParsedPage, fragment: string | null): PageNode[] {
  const target =
    fragment === null ? null : (page.nodes.find((node) => attr(node, "id") === fragment) ?? null);
  const rules = hidingSelectors(page).map((selector) => parseSelector(selector));
  return byClass(page, "item").filter(
    (item) => !rules.some((compounds) => matches(item, compounds, compounds.length - 1, target)),
  );
}

// ---------------------------------------------------------------------------
// Synthetic answers.

/** One item of a synthetic answer, with the fields the renderer reads. */
export interface PageItemInput {
  readonly identity: string;
  readonly title: string;
  readonly column: BoardColumn;
  readonly project?: string | null;
  readonly topic?: string | null;
  readonly waitingFor?: string | null;
  readonly due?: string | null;
  readonly note?: { readonly progress?: string | null; readonly remainder?: string | null } | null;
}

/** A board answer of the common level holding `items`, as `show` answers it. */
export function pageAnswer(
  items: ReadonlyArray<PageItemInput>,
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    computedAt: "2026-06-19T12:00:00.000Z",
    level: { kind: "common" },
    items: items.map((item) => ({
      kind: "card",
      project: null,
      projectVia: null,
      topic: null,
      due: null,
      overdue: false,
      waitingFor: null,
      waitingOn: null,
      debtor: "user",
      ready: true,
      marks: [],
      claims: [],
      conflict: null,
      note: null,
      ...item,
    })),
    partial: null,
    elsewhere: 0,
    health: { line: "capture health: ok" },
    captureDefaults: { project: null, line: "" },
    header: [],
    ...over,
  };
}
