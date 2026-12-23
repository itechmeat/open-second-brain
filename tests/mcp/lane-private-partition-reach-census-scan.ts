/**
 * The census of durable writes reachable from the MCP tool handlers
 * (change `lane-private-partition-reach`, the write rule), computed from
 * the source text so the checked-in table can be re-derived and kept
 * true by `lane-private-partition-reach-census.test.ts`.
 *
 * The search, as code:
 *
 *  1. The modules reachable from `src/mcp/` by their relative imports
 *     (every file under `src/mcp/` and what it imports, transitively; a
 *     dynamic import of a relative module named by a string literal is
 *     followed like a static one, so a handler that loads a door or any
 *     other module at its point of use keeps what it reaches; of the openers
 *     of the notes and portability doors, the imports of a group are followed
 *     once a reachable module loads that group, so a group no server module loads
 *     adds no module the server cannot reach).
 *  2. In those modules under `src/core/` and `src/mcp/`, every call of a
 *     durable write primitive ({@link WRITE_PRIMITIVES}): a lane write, a
 *     store append, a file write, delete or rename (machine state, device
 *     state, journals, markers, cursors, watermarks and ledgers all land
 *     through these). A primitive is found under its own name, under a
 *     name an import binds to it (`import { writeLaneText as put }`,
 *     followed through the relative re-exports of the imported module), as
 *     `<namespace>.<name>` of a namespace import, and passed as a value
 *     (`paths.forEach(unlinkSync)`), which counts as a call.
 *  3. A call graph of the functions of those modules, across files: a
 *     call resolves to a function of the same file, or through the file's
 *     relative imports (named, renamed, namespace, and the names a literal
 *     dynamic import destructures) and the re-exports of the imported
 *     module to the function that defines the name.
 *  4. The readers of the caller's fold, to a fixed point over that graph:
 *     a function that calls a lane read ({@link LANE_READS}, narrowed
 *     below local reach), or calls a reader, in any file.
 *  5. For each write call, the decision reads: the lane reads of its own
 *     function, `via:<fn>` for a reader it calls (`via:<fn>@<file>` across
 *     files), and `caller:<fn>` for every function above it on a call
 *     chain, in any file and at any depth (the ancestors, to a fixed
 *     point), that reads directly or calls a reader off the chain (a
 *     read a frame of the call stack makes beside the write).
 *
 * The graph is resolved by name: a method called on an object resolves to
 * a function of that name in the file (or its imports) when there is one,
 * and a function passed as a value (an argument, a property value, an
 * assigned value) whose name is a statically known function is an edge to
 * it, as if called there. A rule writer calls the claims operations its
 * caller supplies on the `policy` it receives (`opts.policy.listDeadEnds(...)`,
 * the members of `RuleClaimsPort` in `src/core/rules/claims-port.ts`): such a
 * call resolves to the member of that name the claims opener forwards, the
 * same edge as the static import it replaces. The policy operations a
 * caller supplies on the same `policy` resolve the same way: a member of
 * an operation group of `src/core/brain/policy/open.ts` declared
 * `<member>: typeof import("<file>").<name>`, or a member of
 * `RulePolicyPort` declared `<member>: <Group>["<groupMember>"]`, stands
 * for the function `<name>` of `<file>`, so `policy.checkWriteBinding(...)`
 * is the edge of the import of the write binding it replaces. The rules
 * and claims operations a notes writer or a portability operation reads
 * from the same `policy` are named by the ports of
 * `src/core/brain/notes/note-walk.ts` and of the files under
 * `src/core/brain/portability/`: a member of
 * `Pick<Rules<Name>Group, "<member>">` is the member the rules opener
 * forwards, and one of `Pick<Claims<Name>Group, "<member>">` the member the
 * claims opener forwards. The ports of the link graph files name theirs the
 * same way, beside the members typed by the group member of their own name,
 * and a member typed `typeof <member>` there is the link graph function its
 * opener forwards. Such a member passed on as a
 * value (`host: { writePreference: policy.writePreference }`) counts as a
 * call, like every other function passed as a value. A handle of the
 * rules door or the claims door taken in one
 * of the followed forms of `tests/helpers/opener-forms.ts` (a group
 * bound to a name, destructured, reached through the door or a handle, or
 * a member called inline) is a namespace of the opener beside the door,
 * whose member `name: mod.member` of a module it loads by a literal
 * dynamic import forwards that name, so `rules.<name>` resolves to the
 * function its file defines. Any other use of the opener, a handle read
 * as a whole value, a member the opener does not define (read on a
 * bound group, destructured or called inline) and a
 * line of an opener's member block that is no member line fail the
 * census with the file and the line, because a use the census cannot
 * follow would drop the edges above it in silence. The census reads more
 * decisions than there are
 * (a read after the write, or one deciding another entry, is listed too);
 * every listed read is judged by hand in the table's class and note.
 *
 * A row is keyed `<file>::<function>::<primitive>`; one key may stand for
 * several calls, counted (`CensusSite.lines`), and the table records the
 * count each row was reviewed at.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import { OUTSIDE_A_METHOD, openerFacts } from "../helpers/opener-facts.ts";
import {
  ANY_GROUP,
  openerForms,
  openerRefusalMessage,
  type DoorOpener,
} from "../helpers/opener-forms.ts";
import { lexSource, type LexedSource } from "../helpers/source-lexer.ts";

/** Where the search runs: the repository and its `src/` folder. */
export interface CensusRoots {
  readonly repo: string;
  readonly src: string;
}

const REPO = resolve(import.meta.dir, "..", "..");
const ROOTS: CensusRoots = { repo: REPO, src: join(REPO, "src") };

/** A file's path relative to the repository, with forward slashes on every platform. */
const repoRelative = (file: string): string => relative(REPO, file).split(sep).join("/");

/** The durable write primitives the census searches for. */
export const WRITE_PRIMITIVES = [
  "writeLaneText",
  "rewriteLaneText",
  "writeLanePage",
  "removeLanePage",
  "removeLaneTree",
  "moveLanePage",
  "moveLaneTree",
  "storeWrite",
  "appendStoreRecords",
  "appendRecord",
  "atomicWriteFileSync",
  "atomicCopyFileSync",
  "atomicWriteText",
  "atomicCreateFileSyncExclusive",
  "writeFileSync",
  "appendFileSync",
  "unlinkSync",
  "rmSync",
  "removeTreeSync",
  "renameSync",
] as const;

/**
 * The lane reads of the caller's fold: below local reach each answers as
 * a machine that holds only `shared` would.
 */
export const LANE_READS = [
  "lanePageExists",
  "readLanePage",
  "parseLanePage",
  "readLaneFile",
  "laneFileBytes",
  "readLaneText",
  "readLaneEntrySnapshot",
  "listLaneFiles",
  "laneStems",
  "listLaneTree",
  "listLaneDirs",
  "laneStoreStamp",
  "storeEntries",
  "storeEntry",
  "laneEntryClockMs",
  "laneStoreFold",
] as const;

/**
 * The lane write primitives themselves read the fold to place and check a
 * write (judged by the fold of every partition there): a call of one is
 * not a decision read of its caller.
 */
const LANE_WRITERS = new Set([
  "writeLaneText",
  "rewriteLaneText",
  "writeLanePage",
  "removeLanePage",
  "removeLaneTree",
  "moveLanePage",
  "moveLaneTree",
]);

/** Every `.ts` file under `dir`. */
function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...tsFiles(path));
    else if (name.endsWith(".ts")) out.push(path);
  }
  return out;
}

const text = new Map<string, string>();
function source(path: string): string {
  let t = text.get(path);
  if (t === undefined) {
    t = readFileSync(path, "utf8");
    text.set(path, t);
  }
  return t;
}

/** Whether a module specifier is relative to its importer. */
const RELATIVE_SPEC = /^\.{1,2}\//;

/** The source file a relative module specifier of `from` names, or null. */
function moduleFile(from: string, spec: string): string | null {
  const target = resolve(dirname(from), spec);
  const path = target.endsWith(".ts") ? target : `${target}.ts`;
  try {
    return statSync(path).isFile() ? path : null;
  } catch {
    // A type-only or generated import that is not a source file.
    return null;
  }
}

/** The source file a relative specifier of `from` names; a package specifier resolves to null. */
function relativeModuleFile(from: string, spec: string): string | null {
  return RELATIVE_SPEC.test(spec) ? moduleFile(from, spec) : null;
}

/**
 * A dynamic import of a relative module named by a string literal:
 * `import("./x.ts")`, awaited or not.
 */
const DYNAMIC_RELATIVE = /\bimport\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g;

/** The files each group method of the opener at `open` imports, by the name of the group. */
function openerGroupFiles(open: string): Array<{ readonly group: string; readonly file: string }> {
  const out: Array<{ group: string; file: string }> = [];
  for (const [group, specifiers] of openerFacts(open).importsByMethod) {
    for (const spec of specifiers) {
      const file = relativeModuleFile(open, spec);
      if (file !== null) out.push({ group, file });
    }
  }
  return out;
}

/** The modules reachable from `src/mcp/` by relative imports. */
export function reachableModules(roots: CensusRoots = ROOTS): string[] {
  const seen = new Set<string>();
  const queue = tsFiles(join(roots.src, "mcp"));
  const {
    notes,
    portability,
    linkGraph,
    decisionModel,
    search,
    dream,
    topics,
    view,
    board,
    pulse,
    upkeep,
    projectHistory,
    storeMigration,
    doctor,
    install,
    maintenance,
    pages,
  } = lightDoorsOf(roots.src);
  /** The doors followed group by group, each with the groups a reachable module loads. */
  const byGroup = [
    notes,
    portability,
    linkGraph,
    decisionModel,
    search,
    dream,
    topics,
    view,
    board,
    pulse,
    upkeep,
    projectHistory,
    storeMigration,
    doctor,
    install,
    maintenance,
    pages,
  ].map((door) => ({ door, loaded: new Set<string>() }));
  const loadsGroup = (loaded: ReadonlySet<string>, group: string): boolean =>
    group === OUTSIDE_A_METHOD || loaded.has(group) || loaded.has(ANY_GROUP);
  /** The files of the loaded groups not yet seen, once the opener is reached; they may load further groups. */
  const pendingGroupFiles = (): string[] =>
    byGroup
      .filter(({ door }) => seen.has(door.open))
      .flatMap(({ door, loaded }) =>
        openerGroupFiles(door.open)
          .filter(({ group, file }) => loadsGroup(loaded, group) && !seen.has(file))
          .map(({ file }) => file),
      );
  for (;;) {
    if (queue.length === 0) queue.push(...pendingGroupFiles());
    const file = queue.pop();
    if (file === undefined) break;
    if (seen.has(file)) continue;
    seen.add(file);
    const src = source(file);
    if (byGroup.some(({ door }) => file === door.open)) continue;
    // The door itself loads its opener alone: its other statements re-export types.
    const own = byGroup.find(({ door }) => file === door.door);
    if (own !== undefined) {
      queue.push(own.door.open);
      continue;
    }
    for (const { door, loaded } of byGroup) {
      if (!src.includes(door.opener)) continue;
      const [forms] = openerForms(src, [openerOf(door, file)]);
      for (const group of forms!.groups) loaded.add(group);
    }
    const paths = [
      ...[...src.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/g)].map((m) => moduleFile(file, m[1]!)),
      ...[...src.matchAll(DYNAMIC_RELATIVE)].map((m) => moduleFile(file, m[1]!)),
    ];
    for (const path of paths) {
      if (path !== null && !seen.has(path)) queue.push(path);
    }
  }
  return [...seen].filter((f) => !f.endsWith(".d.ts")).toSorted();
}

interface Fn {
  readonly name: string;
  readonly start: number;
  /** The next function's start: calls up to it are this function's (a trailing table's inline handlers too). */
  readonly end: number;
  /** The line after its closing brace: a value is read only inside the function's own body. */
  readonly bodyEnd: number;
}

const FN_START =
  /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z0-9_$]+)|^(?:export\s+)?const\s+([A-Za-z0-9_$]+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\(|function|[A-Za-z0-9_$]+\s*=>)|^\s{2}(?:(?:private|public|protected|static|async|readonly)\s+)*([A-Za-z0-9_$]+)\s*\([^)]*\)\s*(?::[^{]+)?\{\s*$/;

/** The top-level functions (and class methods) of a file, by line range. */
function functionsOf(lines: ReadonlyArray<string>): Fn[] {
  const starts: Array<{ name: string; start: number }> = [];
  lines.forEach((line, i) => {
    const m = FN_START.exec(line);
    if (m === null) return;
    const name = m[1] ?? m[2] ?? m[3];
    // `return (async () => {...})()` opens no function: an immediately
    // invoked closure runs inside the function that returns it.
    if (name === undefined || ["if", "for", "while", "switch", "catch", "return"].includes(name))
      return;
    starts.push({ name, start: i });
  });
  return starts.map((s, i) => {
    const cap = i + 1 < starts.length ? starts[i + 1]!.start : lines.length;
    return { name: s.name, start: s.start, end: cap, bodyEnd: closingLine(lines, s.start, cap) };
  });
}

/**
 * The line after the end of the function starting at `start`: its closing
 * brace at the indentation it starts at, or the start line itself when it
 * ends there (`=> expr;`, an overload signature); at most `cap`, the next
 * function's start. So a value in the code after the function (a
 * module's tool registration table after its last handler, `handler:
 * toolBrainEntity`) is not read as passed by it.
 */
function closingLine(lines: ReadonlyArray<string>, start: number, cap: number): number {
  const first = lines[start]!;
  if (/;\s*$/.test(codeOf(first))) return start + 1;
  const indent = /^\s*/.exec(first)![0];
  for (let i = start + 1; i < cap; i++) {
    // A bare `}` or `};`: a line like `}): T {` closes a parameter type.
    const line = lines[i]!;
    if (line.startsWith(`${indent}}`) && /^\s*\};?\s*$/.test(line)) return i + 1;
  }
  return cap;
}

const isComment = (line: string): boolean => /^\s*(\/\/|\*|\/\*)/.test(line);
const codeOf = (line: string): string =>
  line.replace(/\/\/.*$/, "").replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""');

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A capture of a match on the code view, read from the same offsets of the comment-free view. */
function literalGroup(views: LexedSource, match: RegExpMatchArray, group: number): string {
  const span = match.indices?.[group];
  if (span === undefined) throw new Error(`a lexical match has no capture group ${group}`);
  return views.withoutComments.slice(span[0], span[1]);
}

/** The 0-based line that `index` sits on in `text`. */
function lineAtIndex(text: string, index: number): number {
  return text.slice(0, index).split("\n").length - 1;
}

/**
 * The spellings of `names` in one file: each name itself, and the other
 * spellings (`alias`) that stand for one of them there.
 */
interface Spellings {
  readonly names: ReadonlyArray<string>;
  /** An alias or `<namespace>.<name>` to the name it stands for. */
  readonly alias: ReadonlyMap<string, string>;
}

/** A name followed by a call (`name(`, `name<T>(`). */
const CALL_TAIL = "\\s*(?:<[^>]*>)?\\(";
/** A value position before a name: an argument, a property value, an assigned value. */
const VALUE_HEAD = "(?:[(,:?]|(?<![=!<>])=)\\s*";
/** A name used as a value: nothing follows it but the end of the value. */
const VALUE_TAIL = "\\s*(?=[,)}\\];]|$)";

/**
 * The calls of the names `spelled` on the code lines `[start, end)` of
 * `lines`: a call under the name itself (a member call `fs.name(` too), a
 * call under an alias (not as a member of another object), and the name or
 * an alias passed as a value before `valueEnd`, which counts as a call.
 */
function callsIn(
  lines: ReadonlyArray<string>,
  start: number,
  end: number,
  spelled: Spellings,
  valueEnd: number,
): Array<{ name: string; line: number }> {
  const out: Array<{ name: string; line: number }> = [];
  if (spelled.names.length === 0) return out;
  const own = spelled.names.map(escapeRe).join("|");
  const aliases = [...spelled.alias.keys()].toSorted((a, b) => b.length - a.length).map(escapeRe);
  const either =
    aliases.length === 0
      ? `(?<![A-Za-z0-9_$])(${own})`
      : `(?:(?<![A-Za-z0-9_$])(${own})|(?<![A-Za-z0-9_$.])(${aliases.join("|")}))`;
  const call = new RegExp(`${either}${CALL_TAIL}`, "g");
  const value = new RegExp(`${VALUE_HEAD}${either}${VALUE_TAIL}`, "g");
  const named = (m: RegExpMatchArray): string =>
    m[1] ?? spelled.alias.get(m[2]!) ?? (m[2] as string);
  for (let i = start; i < end; i++) {
    const line = lines[i]!;
    if (isComment(line)) continue;
    const code = codeOf(line);
    for (const m of code.matchAll(call)) {
      // A declaration of the primitive itself is not a call of it.
      if (/function\s*$/.test(code.slice(0, m.index))) continue;
      out.push({ name: named(m), line: i + 1 });
    }
    if (i >= valueEnd) continue;
    for (const m of code.matchAll(value)) out.push({ name: named(m), line: i + 1 });
  }
  return out.toSorted((a, b) => a.line - b.line);
}

/** The import and re-export lists of a module: `{ list } from "spec"`, value bindings only. */
function bindingLists(
  src: string,
  keyword: "import" | "export",
): Array<{ list: string; spec: string }> {
  const out: Array<{ list: string; spec: string }> = [];
  const re = new RegExp(`${keyword}\\s+(type\\s+)?\\{([^}]*)\\}\\s*from\\s*["']([^"']+)["']`, "g");
  for (const m of src.matchAll(re)) if (m[1] === undefined) out.push({ list: m[2]!, spec: m[3]! });
  return out;
}

/** The `orig as alias` pairs of one binding list (`type` members left out). */
function pairsOf(list: string): Array<{ orig: string; local: string }> {
  const out: Array<{ orig: string; local: string }> = [];
  for (const raw of list.split(",")) {
    if (/^\s*type\s/.test(raw)) continue;
    const [orig, alias] = raw
      .trim()
      .split(/\s+as\s+/)
      .map((p) => p.trim());
    if (orig === undefined || orig === "") continue;
    out.push({ orig, local: alias ?? orig });
  }
  return out;
}

/**
 * The name of `names` that `name`, imported from `spec` by `from`, stands
 * for: the name itself, or followed through the relative re-exports of
 * the imported module (`export { writeLaneText as put } from …`); null when
 * it stands for none.
 */
function nameExportedAs(
  from: string,
  spec: string,
  name: string,
  names: ReadonlySet<string>,
  seen: Set<string> = new Set(),
): string | null {
  const target = spec.startsWith(".") ? moduleFile(from, spec) : null;
  if (target !== null && !seen.has(`${target}\u0000${name}`)) {
    seen.add(`${target}\u0000${name}`);
    for (const { list, spec: next } of bindingLists(source(target), "export")) {
      for (const { orig, local } of pairsOf(list)) {
        if (local === name) return nameExportedAs(target, next, orig, names, seen);
      }
    }
  }
  return names.has(name) ? name : null;
}

/**
 * The spellings of `names` in `file`: an import that binds one under
 * another name, and `<namespace>.<alias>` for an alias a namespace-imported
 * relative module re-exports one under.
 */
function spellingsIn(file: string, names: ReadonlyArray<string>): Spellings {
  const set = new Set(names);
  const alias = new Map<string, string>();
  const src = source(file);
  for (const { list, spec } of bindingLists(src, "import")) {
    for (const { orig, local } of pairsOf(list)) {
      if (local === orig && set.has(orig)) continue;
      const name = nameExportedAs(file, spec, orig, set);
      if (name !== null && local !== name) alias.set(local, name);
    }
  }
  for (const m of src.matchAll(
    /import\s+\*\s+as\s+([A-Za-z0-9_$]+)\s+from\s*["'](\.{1,2}\/[^"']+)["']/g,
  )) {
    const target = moduleFile(file, m[2]!);
    if (target === null) continue;
    for (const { list, spec } of bindingLists(source(target), "export")) {
      for (const { orig, local } of pairsOf(list)) {
        const name = nameExportedAs(target, spec, orig, set);
        if (name !== null && local !== name) alias.set(`${m[1]!}.${local}`, name);
      }
    }
  }
  return { names, alias };
}

/** A call of a member on `policy` or `operations`, the names a port is received under, whitespace and line breaks allowed around the dot. */
const PORT_CALL = /(?<![A-Za-z0-9_$])(?:policy|operations)\s*\.\s*([A-Za-z0-9_$]+)\s*\(/g;

/** A member of a port used as a value, in every value position a name is read in and before the `:` of a ternary, wrapped or not. */
const PORT_VALUE = new RegExp(
  `${VALUE_HEAD}(?:[A-Za-z0-9_$]+\\s*\\.\\s*)*(?:policy|operations)\\s*\\.\\s*([A-Za-z0-9_$]+)(?:${VALUE_TAIL}|\\s*(?=:))`,
  "gm",
);

/** The members destructured from a port, typed or not: `const { a, b: c }: T = opts.policy;`. */
const PORT_DESTRUCTURE =
  /\{([^{}]*)\}\s*(?::[^=;]+)?=\s*(?:[A-Za-z0-9_$]+\s*\.\s*)*(?:policy|operations)\s*(?=[;,)]|$)/gm;

/** The names a function's code lines call: plain names and `ns.name` pairs. */
function calledNames(
  lines: ReadonlyArray<string>,
  fn: Fn,
): { plain: Set<string>; ns: string[]; port: Set<string> } {
  const plain = new Set<string>();
  const ns: string[] = [];
  const port = new Set<string>();
  const codes: string[] = [];
  // The lines inside the function's own body, where a value is read.
  const body: string[] = [];
  // The declaration line too (a one-line function calls there); the name
  // it declares is not a call of itself.
  for (let i = fn.start; i < fn.end; i++) {
    const line = lines[i]!;
    if (isComment(line)) continue;
    const code = codeOf(line);
    codes.push(code);
    if (i < fn.bodyEnd) body.push(code);
    for (const m of code.matchAll(/(?<![A-Za-z0-9_$])([A-Za-z0-9_$]+)\s*(?:<[^>]*>)?\(/g)) {
      if (i === fn.start && m[1] === fn.name) continue;
      plain.add(m[1]!);
    }
    for (const m of code.matchAll(/(?<![A-Za-z0-9_$.])([A-Za-z0-9_$]+)\.([A-Za-z0-9_$]+)\s*\(/g)) {
      ns.push(`${m[1]!}.${m[2]!}`);
    }
    // A function passed as a value: an edge to it when the name resolves.
    if (i >= fn.bodyEnd) continue;
    for (const m of code.matchAll(VALUE_NAME)) {
      if (m[2] === undefined) plain.add(m[1]!);
      else ns.push(`${m[1]!}.${m[2]}`);
    }
  }
  // A member of the caller's port called on the `policy` the function
  // receives, read over the joined code so a call the formatter splits
  // before its `.member(` still counts.
  for (const m of codes.join("\n").matchAll(PORT_CALL)) port.add(m[1]!);
  const values = body.join("\n");
  for (const m of values.matchAll(PORT_VALUE)) port.add(m[1]!);
  for (const m of values.matchAll(PORT_DESTRUCTURE)) {
    for (const member of m[1]!.split(",")) {
      const name = /^\s*([A-Za-z0-9_$]+)/.exec(member)?.[1];
      if (name !== undefined) port.add(name);
    }
  }
  return { plain, ns, port };
}

/** A block or line comment of an interface body. */
const COMMENT = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;

/**
 * The members the interface `name` declares in `text`, comments removed.
 * A file that holds the port in another form is refused, so no change of
 * the declaration empties the port unseen.
 */
function portMembers(text: string, name: string): string[] {
  const body = new RegExp(`^export interface ${name} \\{\\n([\\s\\S]*?)^\\}`, "m").exec(text)?.[1];
  if (body === undefined) {
    throw new Error(`no "export interface ${name} {" the census can follow`);
  }
  return body
    .replace(COMMENT, "")
    .split(";")
    .map((member) => member.trim())
    .filter((member) => member !== "");
}

/**
 * The claims operations a rule writer reads from its caller: the members
 * of `RuleClaimsPort` (`readonly <name>: Claims<Name>Group["<name>"];`),
 * none when the tree holds no such port. A member written in any other
 * form is refused, so no declaration drops an edge unseen.
 */
function claimsPortOf(src: string): ReadonlySet<string> {
  let text: string;
  try {
    text = readFileSync(join(src, "core", "rules", "claims-port.ts"), "utf8");
  } catch {
    return new Set();
  }
  const members = new Set<string>();
  for (const declared of portMembers(text, "RuleClaimsPort")) {
    const m = /^readonly\s+([A-Za-z0-9_$]+)\s*:\s*Claims[A-Za-z]+Group\[\s*"\1"\s*,?\s*\]$/.exec(
      declared,
    );
    if (m === null) {
      throw new Error(`the claims port member "${declared}" names no member the census can follow`);
    }
    members.add(m[1]!);
  }
  return members;
}

/** A policy operation a caller supplies: the policy file and the function it stands for. */
interface PolicyMember {
  readonly file: string;
  readonly name: string;
}

/**
 * The policy operations a caller supplies on `policy`, by member name: the
 * members of the operation groups of the policy handle that name their
 * function by type (`<member>: typeof import("./<file>").<name>;`), and the
 * members of `RulePolicyPort` that name a group member
 * (`readonly <member>: <Group>["<groupMember>"];`). A group member that
 * wraps its function names it by its return type
 * (`<member>: (...) => ReturnType<typeof import("./<file>").<name>>;`). A
 * port member that resolves to no function is refused, so no declaration
 * form drops an edge unseen. Empty when the tree holds no policy handle.
 */
function policyPortOf(src: string): ReadonlyMap<string, PolicyMember> {
  const dir = join(src, "core", "brain", "policy");
  let declarations: string;
  try {
    declarations = readFileSync(join(dir, "open.ts"), "utf8");
  } catch {
    return new Map();
  }
  const out = new Map<string, PolicyMember>();
  const typed =
    /^\s+(?:readonly\s+)?([A-Za-z0-9_$]+)\s*:\s*typeof\s+import\(\s*"(\.{1,2}\/[^"]+)"\s*\)\.([A-Za-z0-9_$]+)\s*;/gm;
  for (const m of declarations.matchAll(typed)) {
    out.set(m[1]!, { file: resolve(dir, m[2]!), name: m[3]! });
  }
  const wrapped =
    /^\s+(?:readonly\s+)?([A-Za-z0-9_$]+)\s*:\s*\([^()]*\)\s*=>\s*ReturnType<\s*typeof\s+import\(\s*"(\.{1,2}\/[^"]+)"\s*\)\.([A-Za-z0-9_$]+)\s*>\s*;/gm;
  for (const m of declarations.matchAll(wrapped)) {
    out.set(m[1]!, { file: resolve(dir, m[2]!), name: m[3]! });
  }
  const aliased = /^readonly\s+([A-Za-z0-9_$]+)\s*:\s*Policy[A-Za-z]*Group\["([A-Za-z0-9_$]+)"\]$/;
  for (const declared of portMembers(declarations, "RulePolicyPort")) {
    const m = aliased.exec(declared);
    const target = m === null ? undefined : out.get(m[2]!);
    if (m === null || target === undefined) {
      throw new Error(
        `the policy port member "${declared}" names no function the census can follow`,
      );
    }
    if (!out.has(m[1]!)) out.set(m[1]!, target);
  }
  return out;
}

/** The operations the files of one module read from their caller, by the door that serves them. */
interface CallerPort {
  readonly label: string;
  readonly members: ReadonlyMap<keyof LightDoors, ReadonlySet<string>>;
}

/** The door that serves the groups whose type names start with each prefix. */
const PORT_DOORS: Readonly<Record<string, keyof LightDoors>> = {
  Rules: "rules",
  Claims: "claims",
  Notes: "notes",
};

/** A `Pick` of a rules, claims or notes group in a port, with its raw member list. */
const PORT_PICK = /Pick<\s*(Rules|Claims|Notes)[A-Za-z]+Group\s*,\s*([^>]*)>/g;

/** One quoted member name of a port `Pick` list. */
const PORT_PICK_MEMBER = /"([A-Za-z0-9_$]+)"/g;

/** The whitespace and optional union before, between or after the members of a port list. */
const PORT_PICK_SEPARATOR = /^[ \t\r\n]*(?:\|[ \t\r\n]*)?$/;

/** The optional trailing comma and whitespace after the members of a port list. */
const PORT_PICK_TAIL = /^[ \t\r\n]*(?:\|[ \t\r\n]*)?,?[ \t\r\n]*$/;

/** A port member typed by the group member of its own name. */
const PORT_NAMED =
  /readonly\s+([A-Za-z0-9_$]+)\s*:\s*(Rules|Claims|Notes)[A-Za-z]+Group\[\s*"\1"\s*,?\s*\]/g;

/** A port member typed by the function of its own name in the same module. */
const PORT_OWN = /readonly\s+([A-Za-z0-9_$]+)\s*:\s*typeof\s+\1\s*;/g;

/** A port member typed by a function, in any form {@link PORT_OWN} does not read. */
const PORT_TYPED = /readonly\s+[A-Za-z0-9_$]+\??\s*:\s*typeof\s+[^;]+;/;

/** A rules, claims or notes group, or the module of the rules or claims door, named in a port. */
const PORT_SOURCE =
  /(?:Rules|Claims|Notes)[A-Za-z]+Group|import\(\s*"[^"]*\/(?:rules|claims)\/index\.ts"/;

/**
 * The member names of a port `Pick` list, or null when the list holds
 * anything but quoted names separated by optional unions, whitespace and a
 * trailing comma.
 */
function pickedNames(list: string): string[] | null {
  const names: string[] = [];
  let cursor = 0;
  for (const m of list.matchAll(PORT_PICK_MEMBER)) {
    const gap = list.slice(cursor, m.index);
    if (!PORT_PICK_SEPARATOR.test(gap)) return null;
    names.push(m[1]!);
    cursor = m.index + m[0].length;
  }
  if (names.length === 0) return null;
  return PORT_PICK_TAIL.test(list.slice(cursor)) ? names : null;
}

/** The members the text `declarations` picks from a group, refusing a group named in any other form; `named` admits the indexed form. */
function pickPortMembers(
  label: string,
  declarations: string,
  into: Map<keyof LightDoors, Set<string>>,
  named: boolean,
): void {
  const add = (prefix: string, member: string): void => {
    const door = PORT_DOORS[prefix]!;
    into.set(door, (into.get(door) ?? new Set()).add(member));
  };
  let rest = declarations
    .replace(COMMENT, "")
    .replace(/^import type \{[^}]*\} from "[^"]+";$/gm, "")
    .replace(PORT_PICK, (whole, prefix: string, list: string) => {
      const members = pickedNames(list);
      if (members === null) return whole;
      for (const member of members) add(prefix, member);
      return "";
    });
  if (named) {
    rest = rest.replace(PORT_NAMED, (_, member: string, prefix: string) => {
      add(prefix, member);
      return "";
    });
  }
  const unread = PORT_SOURCE.exec(rest);
  if (unread !== null) {
    throw new Error(`the ${label} ports name ${unread[0]} in a form the census does not follow`);
  }
}

/**
 * The members the port types of `note-walk.ts` pick from a group. A group
 * is named there by a `Pick` with literal member names only; any other
 * form is refused, so none drops an edge unseen.
 */
function notesPortOf(src: string): CallerPort {
  const members = new Map<keyof LightDoors, Set<string>>();
  let declarations = "";
  try {
    declarations = readFileSync(join(src, "core", "brain", "notes", "note-walk.ts"), "utf8");
  } catch {
    // A tree with no notes module has no notes port.
  }
  pickPortMembers("notes", declarations, members, false);
  return { label: "notes", members };
}

/**
 * The members the port types of the portability files pick from a group.
 * The door and its opener forward type names and declare no port. A group
 * is named by a `Pick` with literal member names only, as in the notes port.
 */
function portabilityPortOf(src: string): CallerPort {
  const members = new Map<keyof LightDoors, Set<string>>();
  const dir = join(src, "core", "brain", "portability");
  for (const file of existsSync(dir) ? tsFiles(dir) : []) {
    if (["index.ts", "open.ts"].includes(basename(file))) continue;
    pickPortMembers("portability", readFileSync(file, "utf8"), members, false);
  }
  return { label: "portability", members };
}

/**
 * The members the port types of the link graph files name: a member a
 * `Pick` takes from a group, one typed by the group member of its own
 * name, and one typed `typeof <member>`, which is the link graph function
 * a composer passes on. Any other form of a group is refused.
 */
function linkGraphPortOf(src: string): CallerPort {
  const members = new Map<keyof LightDoors, Set<string>>();
  const dir = join(src, "core", "brain", "link-graph");
  let files: string[] = [];
  try {
    files = tsFiles(dir);
  } catch {
    // A tree with no link graph module has no link graph port.
  }
  const own = new Set<string>();
  for (const file of files) {
    if (file === join(dir, "open.ts") || file === join(dir, "index.ts")) continue;
    const declarations = readFileSync(file, "utf8");
    pickPortMembers("link graph", declarations, members, true);
    const rest = declarations.replace(COMMENT, "").replace(PORT_OWN, (_, member: string) => {
      own.add(member);
      return "";
    });
    const unread = PORT_TYPED.exec(rest);
    if (unread !== null) {
      throw new Error(
        `the link graph ports name ${unread[0]} in a form the census does not follow`,
      );
    }
  }
  members.set("linkGraph", own);
  return { label: "link graph", members };
}

/** A group of a light door named by its key, `RulesGroupsOf<"pages">`. */
const KEYED_GROUP = /\b(Rules|Claims|Notes)GroupsOf<\s*"([A-Za-z]+)"\s*>/g;

/** The caller port of the rules, imported inline; {@link claimsPortOf} reads its members. */
const INLINE_CALLER_PORT = /\bimport\("[^"]*\/rules\/index\.ts"\)\.RuleCallerPort\b/g;

/** A group named by a key {@link KEYED_GROUP} does not read, such as a union of keys. */
const UNREAD_KEYED_GROUP = /\b(?:Rules|Claims|Notes)GroupsOf\b/;

/** A rules, claims or notes group named whole. */
const WHOLE_GROUP = /\b(Rules|Claims|Notes)[A-Za-z]+Group\b(?!\s*\[)/g;

/** The members the opener of the door `prefix` declares for the group interface `group`. */
function groupMembers(src: string, prefix: string, group: string): string[] {
  const door = PORT_DOORS[prefix]!;
  const open = lightDoorsOf(src)[door].open;
  const head = new RegExp(`^export interface ${group}\\b[^{]*\\{`, "m").exec(
    readFileSync(open, "utf8").replace(COMMENT, ""),
  )?.[0];
  const names = [...(head ?? "").matchAll(PORT_PICK_MEMBER)].map((m) => m[1]!);
  if (names.length === 0) {
    throw new Error(`the opener of ${door} declares ${group} in a form the census does not follow`);
  }
  return names;
}

/**
 * The members the ports declared in the files of `core/upkeep` name: those a `Pick` takes from a
 * group, named by its type or by its key, and all of a group a port takes
 * whole, read from the opener that declares it.
 */
function upkeepPortOf(src: string): CallerPort {
  const members = new Map<keyof LightDoors, Set<string>>();
  const dir = join(src, "core", "upkeep");
  for (const file of existsSync(dir) ? tsFiles(dir) : []) {
    if (file === join(dir, "open.ts") || file === join(dir, "index.ts")) continue;
    const declarations = readFileSync(file, "utf8")
      .replace(COMMENT, "")
      .replace(/^import type \{[^}]*\} from "[^"]+";$/gm, "")
      .replace(INLINE_CALLER_PORT, "object")
      .replace(KEYED_GROUP, (_, prefix: string, key: string) => {
        return `${prefix}${key[0]!.toUpperCase()}${key.slice(1)}Group`;
      });
    const unread = UNREAD_KEYED_GROUP.exec(declarations);
    if (unread !== null) {
      throw new Error(`the upkeep ports name ${unread[0]} in a form the census does not follow`);
    }
    const picks = (declarations.match(PORT_PICK) ?? []).join("\n");
    const rest = declarations.replace(PORT_PICK, "");
    for (const [group, prefix] of rest.matchAll(WHOLE_GROUP)) {
      const door = PORT_DOORS[prefix!]!;
      const names = members.get(door) ?? new Set<string>();
      for (const name of groupMembers(src, prefix!, group)) names.add(name);
      members.set(door, names);
    }
    pickPortMembers("upkeep", `${picks}\n${rest.replace(WHOLE_GROUP, "")}`, members, false);
  }
  return { label: "upkeep", members };
}

/** A name, or a `ns.name` pair, passed as a value. */
const VALUE_NAME = new RegExp(
  `${VALUE_HEAD}(?<![A-Za-z0-9_$.])([A-Za-z_$][A-Za-z0-9_$]*)(?:\\.([A-Za-z_$][A-Za-z0-9_$]*))?${VALUE_TAIL}`,
  "g",
);

/**
 * The names a module binds by a literal dynamic import it destructures:
 * `const { a, b: c } = await import("./x.ts")`, bound like a named import.
 */
const DESTRUCTURED_IMPORT = /\{\s*([^{}]*\S)\s*\}\s*=\s*await\s+import\(\s*["']([^"']+)["']\s*\)/dg;

/** A literal dynamic import bound to a name: `const door = await import("./x.ts")`. */
const DYNAMIC_NAMESPACE =
  /const\s+([A-Za-z0-9_$]+)\s*=\s*await\s+import\(\s*["']([^"']+)["']\s*\)/dg;

/** The modules an opener loads together: `const [a, b] = await Promise.all([import("./a.ts"), import("./b.ts")])`. */
const PROMISE_ALL_IMPORTS = /const\s*\[([^\]]*)\]\s*=\s*await\s+Promise\.all\(\[([^[\]]*)\]\)/dg;
/** One literal dynamic import inside a Promise.all list. */
const PROMISE_ALL_IMPORT = /import\(\s*["']([^"']+)["']\s*\)/g;
/** The whitespace before the first import of a Promise.all list. */
const IMPORT_LIST_LEAD = /^[ \t\r\n]*$/;
/** The comma and whitespace after an import of a Promise.all list. */
const IMPORT_LIST_GAP = /^[ \t\r\n]*(?:,[ \t\r\n]*)?$/;

/**
 * The specifiers of a Promise.all list whose items are all literal dynamic
 * imports separated by commas, or null when the list holds anything else.
 */
function promiseAllImportSpecifiers(list: string): string[] | null {
  const matches = [...list.matchAll(PROMISE_ALL_IMPORT)];
  if (matches.length === 0) return null;
  let cursor = 0;
  for (const m of matches) {
    const gap = list.slice(cursor, m.index);
    if (!(cursor === 0 ? IMPORT_LIST_LEAD : IMPORT_LIST_GAP).test(gap)) return null;
    cursor = m.index + m[0].length;
  }
  return IMPORT_LIST_GAP.test(list.slice(cursor)) ? matches.map((m) => m[1]!) : null;
}

/** A member of a loaded module on one line: `writeSignal: signal.writeSignal,`. */
const MEMBER_LINE =
  /^\s*([A-Za-z_$][A-Za-z0-9_$]*):\s*([A-Za-z_$][A-Za-z0-9_$]*)\.([A-Za-z_$][A-Za-z0-9_$]*),?\s*$/;
/** A member the formatter wrapped: its name alone on the line, the module's name on the next. */
const MEMBER_HEAD = /^\s*([A-Za-z_$][A-Za-z0-9_$]*):\s*$/;
const MEMBER_TAIL = /^\s*([A-Za-z_$][A-Za-z0-9_$]*)\.([A-Za-z_$][A-Za-z0-9_$]*),?\s*$/;
/** The member block an opener returns: from `return {` to its closing brace. */
const MEMBER_BLOCK_OPEN = /^\s*return\s*\{\s*$/;
const MEMBER_BLOCK_CLOSE = /^\s*\};?\s*$/;
/** The handle itself, an object literal of group methods. */
const HANDLE_LITERAL =
  /^\s*(?:return\s*\{|(?:const\s+[A-Za-z_$][A-Za-z0-9_$]*\s*(?::[^=]+)?=\s*)\{)\s*$/;

/** The defect of an opener with no member block nested in a handle object literal the census can read. */
const NO_MEMBER_BLOCK = "no member block nested in a handle object literal the census can read";

/** The handle object literal of an opener: its 0-based line, indentation and count at that indentation. */
interface HandleLiteral {
  readonly line: number;
  readonly depth: number;
  readonly count: number;
}

/** The shallowest handle object literal among `lines`, or null when there is none. */
function handleLiteralOf(lines: ReadonlyArray<string>): HandleLiteral | null {
  let line = -1;
  let depth = Number.POSITIVE_INFINITY;
  let count = 0;
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]!;
    if (!HANDLE_LITERAL.test(text)) continue;
    const indent = text.length - text.trimStart().length;
    if (indent < depth) {
      depth = indent;
      line = i;
      count = 1;
    } else if (indent === depth) count += 1;
  }
  return line < 0 ? null : { line, depth, count };
}

/** The 0-based line range of one group method inside the handle literal, both ends inclusive. */
interface LineRange {
  readonly start: number;
  readonly end: number;
}

/** Whether `line` lies in `range`, both ends inclusive. */
const inRange = (range: LineRange, line: number): boolean =>
  line >= range.start && line <= range.end;

/** The brace balance of one line of the code view. */
const braceDelta = (line: string): number =>
  (line.match(/\{/g)?.length ?? 0) - (line.match(/\}/g)?.length ?? 0);

/** The line ranges of the group methods directly inside the handle literal. */
function openerMethodRanges(code: string, handle: HandleLiteral): LineRange[] {
  const lines = code.split("\n");
  let depth = braceDelta(lines[handle.line] ?? "");
  const ranges: LineRange[] = [];
  let start: number | null = null;
  for (let i = handle.line + 1; i < lines.length; i++) {
    const before = depth;
    depth += braceDelta(lines[i]!);
    if (start === null) {
      if (before === 1 && depth > 1) start = i;
    } else if (depth === 1) {
      ranges.push({ start, end: i });
      start = null;
    }
  }
  if (start !== null) ranges.push({ start, end: lines.length - 1 });
  return ranges;
}

/** A member of a loaded module that a file returns, by the line it is written on. */
interface OpenerMember {
  readonly name: string;
  readonly module: string;
  readonly member: string;
  readonly line: number;
}

/** The members a file returns from the modules it loads: `name: mod.member,`, on one line or wrapped on two. */
function openerMembers(code: string): OpenerMember[] {
  const out: OpenerMember[] = [];
  const lines = code.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = MEMBER_LINE.exec(lines[i]!);
    if (line !== null) {
      out.push({ name: line[1]!, module: line[2]!, member: line[3]!, line: i });
      continue;
    }
    const head = MEMBER_HEAD.exec(lines[i]!);
    const tail = head === null ? null : MEMBER_TAIL.exec(lines[i + 1] ?? "");
    if (head === null || tail === null) continue;
    out.push({ name: head[1]!, module: tail[1]!, member: tail[2]!, line: i });
    i += 1;
  }
  return out;
}

/**
 * The lines of an opener's member blocks that are no member line, each a
 * member the census would not resolve. A member block is a `return {`
 * nested deeper than the handle's own object literal, which holds the
 * group methods: every line between that `return {` and the closing brace
 * is a member on one line or wrapped on two, or the census fails on it.
 */
function openerMemberDefects(
  code: string,
): Array<{ readonly line: number; readonly form: string }> {
  const lines = code.split("\n");
  const defects: Array<{ line: number; form: string }> = [];
  const handle = handleLiteralOf(lines);
  if (handle === null) return [{ line: 0, form: NO_MEMBER_BLOCK }];
  let checked = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!MEMBER_BLOCK_OPEN.test(lines[i]!)) continue;
    if (lines[i]!.length - lines[i]!.trimStart().length <= handle.depth) continue;
    checked += 1;
    let j = i + 1;
    for (; j < lines.length && !MEMBER_BLOCK_CLOSE.test(lines[j]!); j++) {
      if (MEMBER_LINE.test(lines[j]!)) continue;
      if (MEMBER_HEAD.test(lines[j]!) && MEMBER_TAIL.test(lines[j + 1] ?? "")) {
        j += 1;
        continue;
      }
      defects.push({ line: j, form: `a member written as \`${lines[j]!.trim()}\`` });
    }
    i = j;
  }
  // A handle literal the census cannot tell from its member blocks leaves blocks unchecked: the opener is refused.
  if (checked === 0 || handle.count !== 1) defects.push({ line: 0, form: NO_MEMBER_BLOCK });
  return defects;
}

/** A module bound by a local name in one opener method, and the line that bound it. */
interface BoundModule {
  readonly file: string;
  readonly line: number;
}

/** One opener group method's local bindings. */
interface OpenerMethodScope {
  readonly range: LineRange;
  readonly bindings: Map<string, BoundModule>;
}

/**
 * The local module bindings of each opener group method, each method in
 * its own scope so two methods may reuse a local name. A local bound to two
 * modules in one method is refused with both lines.
 */
function openerMethodScopes(views: LexedSource, file: string, label: string): OpenerMethodScope[] {
  const handle = handleLiteralOf(views.code.split("\n"));
  if (handle === null) return [];
  const scopes = openerMethodRanges(views.code, handle).map((range) => ({
    range,
    bindings: new Map<string, BoundModule>(),
  }));
  const bind = (line: number, local: string, target: string): void => {
    const scope = scopes.find(({ range }) => inRange(range, line));
    if (scope === undefined) return;
    const previous = scope.bindings.get(local);
    if (previous !== undefined && previous.file !== target) {
      throw new Error(
        `${repoRelative(file)}:${line + 1}: the ${label} opener binds ${local} to two modules in one method (lines ${previous.line + 1} and ${line + 1})`,
      );
    }
    scope.bindings.set(local, { file: target, line });
  };
  for (const m of views.code.matchAll(PROMISE_ALL_IMPORTS)) {
    const specs = promiseAllImportSpecifiers(literalGroup(views, m, 2));
    if (specs === null) continue;
    const locals = m[1]!.split(",").map((x) => x.trim());
    // Every import keeps its position, so a package import binds its local to nothing.
    const line = lineAtIndex(views.code, m.index!);
    locals.forEach((local, i) => {
      const spec = specs[i];
      const target = spec === undefined ? null : relativeModuleFile(file, spec);
      // A hole binds nothing: the file is loaded for what it registers.
      if (target !== null && local !== "") bind(line, local, target);
    });
  }
  for (const m of views.code.matchAll(DYNAMIC_NAMESPACE)) {
    const target = relativeModuleFile(file, literalGroup(views, m, 2));
    if (target !== null) bind(lineAtIndex(views.code, m.index!), m[1]!, target);
  }
  return scopes;
}

/** A destructuring of a bound module: `const { a, b: c } = door;`. */
const destructureOf = (ns: string): RegExp =>
  new RegExp(`\\{\\s*([^{}]*\\S)\\s*\\}\\s*=\\s*${escapeRe(ns)}\\s*;`, "g");

/** Bind the names of one destructuring list of `target` into `into`. */
const bindDestructuring = (
  into: Map<string, { file: string; name: string }>,
  list: string,
  target: string,
): void => {
  // A destructuring renames with `name: local`, never with `as`.
  for (const raw of list.split(",")) {
    const [orig, local] = raw
      .trim()
      .split(/\s*:\s*/)
      .map((p) => p.trim());
    if (orig !== undefined && orig !== "") into.set(local ?? orig, { file: target, name: orig });
  }
};

/** The names a module binds by its relative imports and the names it re-exports. */
interface ModuleLinks {
  /** Local name to the module and the name it is exported under there. */
  readonly imports: Map<string, { file: string; name: string }>;
  /** Namespace import name to its module. */
  readonly namespaces: Map<string, string>;
  /** Exported name to the module and name it re-exports. */
  readonly reexports: Map<string, { file: string; name: string }>;
  /** Modules re-exported whole (`export * from`). */
  readonly stars: string[];
  /** Every member of an opener called inline in this file. */
  readonly inline: ReadonlyArray<OpenerMemberUse>;
  /** Every member of an opener read on a bound group or destructured from one, called or not. */
  readonly memberReads: ReadonlyArray<OpenerMemberUse>;
}

/** One use of a member of an opener, with its door and its 0-based line. */
interface OpenerMemberUse {
  readonly door: LightDoor;
  readonly member: string;
  readonly line: number;
}

/** Bind the names of one import or re-export list of `target` into `into`. */
const bind = (
  into: Map<string, { file: string; name: string }>,
  list: string,
  target: string,
  reexport: boolean,
): void => {
  for (const raw of list.split(",")) {
    const part = raw.replace(/^\s*type\s+/, "").trim();
    if (part === "") continue;
    const [orig, alias] = part.split(/\s+as\s+/).map((s) => s.trim());
    if (orig === undefined || orig === "") continue;
    // An import binds the alias locally; a re-export publishes it.
    into.set(alias ?? orig, { file: target, name: orig });
    if (reexport && alias !== undefined) into.set(alias, { file: target, name: orig });
  }
};

/** A door whose handle the census follows, with the opener file beside it. */
interface LightDoor {
  readonly label: string;
  readonly opener: string;
  /** The door's file. */
  readonly door: string;
  /** The file that declares the opener and forwards the members. */
  readonly open: string;
}

/** The light doors under `src/core`, by the module each opens. */
interface LightDoors {
  readonly rules: LightDoor;
  readonly claims: LightDoor;
  readonly notes: LightDoor;
  readonly portability: LightDoor;
  readonly linkGraph: LightDoor;
  readonly decisionModel: LightDoor;
  readonly search: LightDoor;
  readonly view: LightDoor;
  readonly board: LightDoor;
  readonly pulse: LightDoor;
  readonly dream: LightDoor;
  readonly topics: LightDoor;
  readonly upkeep: LightDoor;
  readonly projectHistory: LightDoor;
  readonly storeMigration: LightDoor;
  readonly doctor: LightDoor;
  readonly install: LightDoor;
  readonly maintenance: LightDoor;
  readonly pages: LightDoor;
}

/** The opener of `door` as `file` names it. */
const openerOf = ({ label, opener, door }: LightDoor, file: string): DoorOpener => ({
  label,
  opener,
  isDoor: (spec) => moduleFile(file, spec) === door,
});

/** The light doors of the tree under `src`. */
function lightDoorsOf(src: string): LightDoors {
  const doorOf = (label: string, opener: string, openFile = "open.ts"): LightDoor => ({
    label,
    opener,
    door: join(src, "core", label, "index.ts"),
    open: join(src, "core", label, openFile),
  });
  return {
    rules: doorOf("rules", "openRules"),
    claims: doorOf("claims", "openClaims"),
    notes: doorOf("brain/notes", "openNotes"),
    portability: doorOf("brain/portability", "openPortability"),
    linkGraph: doorOf("brain/link-graph", "openLinkGraph"),
    decisionModel: doorOf("decision-model", "openDecisionModel"),
    search: doorOf("search", "openSearch"),
    view: doorOf("view", "openView"),
    board: doorOf("board", "openBoard"),
    pulse: doorOf("pulse", "openPulse"),
    dream: doorOf("dream", "openDream"),
    topics: doorOf("topics", "openTopics"),
    upkeep: doorOf("upkeep", "openUpkeep"),
    projectHistory: doorOf("project-history", "openProjectHistory"),
    storeMigration: doorOf("store-migration", "openStoreMigration"),
    doctor: doorOf("brain/doctor", "openDoctor"),
    install: doorOf("install", "openInstall"),
    maintenance: doorOf("maintenance", "openMaintenance"),
    pages: doorOf("pages", "openPages", "load-pages.ts"),
  };
}

/**
 * The names `file` binds, `doors` being the light doors; a use of an
 * opener the census cannot follow throws.
 */
function linksOf(file: string, doors: ReadonlyArray<LightDoor>): ModuleLinks {
  const src = source(file);
  const own = doors.find((d) => d.open === file);
  const imports = new Map<string, { file: string; name: string }>();
  const namespaces = new Map<string, string>();
  const reexports = new Map<string, { file: string; name: string }>();
  const stars: string[] = [];
  const views = lexSource(src);
  // A door and its opener declare the name; every other file takes the handle in a followed form or fails.
  const followed = doors.filter((d) => file !== d.door && file !== d.open);
  const forms = openerForms(
    src,
    followed.map((door) => openerOf(door, file)),
  );
  const refusals = forms.flatMap((f) => f.refusals);
  if (refusals.length > 0) {
    throw new Error(
      refusals.map((refusal) => openerRefusalMessage(repoRelative(file), refusal)).join("\n"),
    );
  }
  if (own !== undefined) {
    const defects = openerMemberDefects(views.withoutComments);
    if (defects.length > 0) {
      throw new Error(
        defects
          .map((defect) =>
            openerRefusalMessage(repoRelative(file), { label: own.label, ...defect }),
          )
          .join("\n"),
      );
    }
  }
  for (const m of views.code.matchAll(
    /import\s+(type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/dg,
  )) {
    const target = m[1] === undefined ? relativeModuleFile(file, literalGroup(views, m, 3)) : null;
    if (target !== null) bind(imports, m[2]!, target, false);
  }
  for (const m of views.code.matchAll(DESTRUCTURED_IMPORT)) {
    const target = relativeModuleFile(file, literalGroup(views, m, 2));
    if (target === null) continue;
    bindDestructuring(imports, m[1]!, target);
  }
  for (const m of views.code.matchAll(
    /import\s+\*\s+as\s+([A-Za-z0-9_$]+)\s+from\s*["']([^"']+)["']/dg,
  )) {
    const target = relativeModuleFile(file, literalGroup(views, m, 2));
    if (target !== null) namespaces.set(m[1]!, target);
  }
  for (const m of views.code.matchAll(DYNAMIC_NAMESPACE)) {
    const target = relativeModuleFile(file, literalGroup(views, m, 2));
    if (target !== null) namespaces.set(m[1]!, target);
  }
  // The groups of a handle, bound to a name or destructured: the opener forwards each member of its files.
  followed.forEach(({ open }, i) => {
    for (const local of forms[i]!.memberNamespaces) namespaces.set(local, open);
    for (const [local, member] of forms[i]!.memberAliases)
      imports.set(local, { file: open, name: member });
  });
  for (const [ns, target] of namespaces) {
    for (const m of views.code.matchAll(destructureOf(ns)))
      bindDestructuring(imports, m[1]!, target);
  }
  // A member `name: mod.member` resolves against the imports of its own opener method.
  if (own !== undefined) {
    const methodScopes = openerMethodScopes(views, file, own.label);
    for (const member of openerMembers(views.code)) {
      const scope = methodScopes.find(({ range }) => inRange(range, member.line));
      const target = scope?.bindings.get(member.module);
      if (target !== undefined) {
        reexports.set(member.name, { file: target.file, name: member.member });
      }
    }
  }
  for (const m of views.code.matchAll(
    /export\s+(type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/dg,
  )) {
    const target = m[1] === undefined ? relativeModuleFile(file, literalGroup(views, m, 3)) : null;
    if (target !== null) bind(reexports, m[2]!, target, true);
  }
  for (const m of views.code.matchAll(/export\s+\*\s+from\s*["']([^"']+)["']/dg)) {
    const target = relativeModuleFile(file, literalGroup(views, m, 1));
    if (target !== null) stars.push(target);
  }
  const inline = followed.flatMap((door, i) =>
    forms[i]!.inlineMembers.map((call) => ({ door, ...call })),
  );
  const memberReads = followed.flatMap((door, i) =>
    forms[i]!.memberReads.map((read) => ({ door, ...read })),
  );
  return { imports, namespaces, reexports, stars, inline, memberReads };
}

/** One function of the graph. */
interface Node {
  readonly id: string;
  readonly file: string;
  readonly fn: Fn;
  /** The lane reads it calls by name. */
  readonly direct: string[];
  /** The functions its calls resolve to (ids). */
  callees: Set<string>;
}

/** The call graph of `modules`: nodes by id (`<file>#<name>@<start>`) and by file and name. */
function callGraph(
  modules: ReadonlyArray<string>,
  claimsPort: ReadonlySet<string>,
  policyPort: ReadonlyMap<string, PolicyMember>,
  callerPorts: ReadonlyArray<CallerPort>,
  lightDoors: LightDoors,
): {
  nodes: Map<string, Node>;
  byFile: Map<string, Map<string, Node[]>>;
} {
  const nodes = new Map<string, Node>();
  const byFile = new Map<string, Map<string, Node[]>>();
  const links = new Map<string, ModuleLinks>();
  const {
    rules,
    claims,
    notes,
    portability,
    linkGraph,
    decisionModel,
    search,
    dream,
    topics,
    view,
    board,
    pulse,
    upkeep,
    projectHistory,
    storeMigration,
    doctor,
    install,
    maintenance,
    pages,
  } = lightDoors;
  const doors = [
    rules,
    claims,
    notes,
    portability,
    linkGraph,
    decisionModel,
    search,
    dream,
    topics,
    view,
    board,
    pulse,
    upkeep,
    projectHistory,
    storeMigration,
    doctor,
    install,
    maintenance,
    pages,
  ];
  const linkOf = (file: string): ModuleLinks => {
    let l = links.get(file);
    if (l === undefined) {
      l = linksOf(file, doors);
      links.set(file, l);
    }
    return l;
  };
  /** The light door whose opener file is `file`. */
  const openedBy = (file: string | undefined): LightDoor | undefined =>
    doors.find((d) => d.open === file);
  const ensureFile = (file: string): Map<string, Node[]> => {
    let named = byFile.get(file);
    if (named !== undefined) return named;
    named = new Map();
    byFile.set(file, named);
    const lines = source(file).split("\n");
    const reads = spellingsIn(file, LANE_READS);
    for (const fn of functionsOf(lines)) {
      const node: Node = {
        id: `${file}#${fn.name}@${fn.start}`,
        file,
        fn,
        // The declaration line too: a one-line function makes its call there.
        direct: callsIn(lines, fn.start, fn.end, reads, fn.bodyEnd).map((c) => c.name),
        callees: new Set(),
      };
      nodes.set(node.id, node);
      const list = named.get(fn.name) ?? [];
      list.push(node);
      named.set(fn.name, list);
    }
    return named;
  };
  // The functions `name` names as exported by `file`, through re-exports.
  const exported = (file: string, name: string, seen: Set<string>): Node[] => {
    const tag = `${file}\u0000${name}`;
    if (seen.has(tag)) return [];
    seen.add(tag);
    const own = ensureFile(file).get(name);
    if (own !== undefined) return own;
    const l = linkOf(file);
    const re = l.reexports.get(name) ?? l.imports.get(name);
    if (re !== undefined) return exported(re.file, re.name, seen);
    return l.stars.flatMap((star) => exported(star, name, seen));
  };
  /** A member of an opener read at `line` of `file` that the opener does not forward fails the census. */
  const forwarded = (door: LightDoor, file: string, line: number, member: string): void => {
    if (linkOf(door.open).reexports.has(member)) return;
    const form = `the member ${member} is not one of its members`;
    throw new Error(openerRefusalMessage(repoRelative(file), { label: door.label, line, form }));
  };
  for (const file of modules) ensureFile(file);
  // The member blocks of each opener are read once, so a line the census cannot resolve fails it.
  for (const { open } of doors) if (modules.includes(open)) linkOf(open);
  // Every member a port names is one its door forwards, whether a function reads it or not.
  const portsByDoor = [
    ...callerPorts.flatMap(({ label, members }) =>
      [...members].map(([door, names]) => ({ label, names, from: lightDoors[door] })),
    ),
    { label: "claims", names: claimsPort, from: claims },
  ];
  for (const { label, names, from } of portsByDoor) {
    for (const name of names) {
      if (linkOf(from.open).reexports.has(name)) continue;
      throw new Error(`the ${label} port member "${name}" names nothing its door forwards`);
    }
  }
  for (const file of modules) {
    // An opener names its members to forward them and calls none: a caller resolves through it to the file.
    if (openedBy(file) !== undefined) continue;
    const lines = source(file).split("\n");
    const l = linkOf(file);
    // A member read as a value or never used makes no call edge, and still names a member of its opener.
    for (const use of [...l.memberReads, ...l.inline])
      forwarded(use.door, file, use.line, use.member);
    for (const node of ensureFile(file).values()) {
      for (const n of node) {
        const called = calledNames(lines, n.fn);
        for (const name of called.plain) {
          if (LANE_WRITERS.has(name)) continue;
          const local = ensureFile(file).get(name);
          const imp = l.imports.get(name);
          const opened = openedBy(imp?.file);
          if (local === undefined && opened !== undefined)
            forwarded(opened, file, n.fn.start, imp!.name);
          const targets =
            local ?? (imp === undefined ? [] : exported(imp.file, imp.name, new Set()));
          for (const t of targets) if (t.id !== n.id) n.callees.add(t.id);
        }
        for (const pair of called.ns) {
          const [ns, name] = pair.split(".") as [string, string];
          const target = l.namespaces.get(ns);
          if (target === undefined || LANE_WRITERS.has(name)) continue;
          const opened = openedBy(target);
          if (opened !== undefined) forwarded(opened, file, n.fn.start, name);
          for (const t of exported(target, name, new Set())) n.callees.add(t.id);
        }
        // A member of an opener called inline on a loaded group, inside this function.
        for (const call of l.inline) {
          if (call.line < n.fn.start || call.line >= n.fn.end) continue;
          forwarded(call.door, file, call.line, call.member);
          for (const t of exported(call.door.open, call.member, new Set())) n.callees.add(t.id);
        }
        // An operation called on the `policy` the caller supplies: a claims operation or a policy operation.
        for (const name of called.port) {
          if (claimsPort.has(name)) {
            forwarded(claims, file, n.fn.start, name);
            for (const t of exported(claims.open, name, new Set())) n.callees.add(t.id);
            continue;
          }
          const member = policyPort.get(name);
          if (member !== undefined) {
            for (const t of exported(member.file, member.name, new Set())) n.callees.add(t.id);
            continue;
          }
          for (const { names, from } of portsByDoor) {
            if (!names.has(name)) continue;
            forwarded(from, file, n.fn.start, name);
            for (const t of exported(from.open, name, new Set())) n.callees.add(t.id);
          }
        }
      }
    }
  }
  return { nodes, byFile };
}

export interface CensusSite {
  /** `<file>::<function>::<primitive>`, the file relative to the repository. */
  readonly key: string;
  readonly file: string;
  readonly fn: string;
  readonly primitive: string;
  readonly lines: number[];
  /**
   * The narrowed lane reads its decision may depend on: the reads of its
   * function (direct names, `via:<fn>` for a reader it calls, in any
   * file), and `caller:<fn>` for a function above it on a call chain, at
   * any depth, that reads beside the chain.
   */
  readonly laneReads: string[];
  /** Whether the function runs work inside `withPrivateShown`. */
  readonly shown: boolean;
  /** The functions under `src/mcp/` above it on a call chain (empty: no handler reaches it). */
  readonly handlers: string[];
}

/** The census of durable writes in the modules reachable from `src/mcp/`. */
export function scanCensus(roots: CensusRoots = ROOTS): CensusSite[] {
  text.clear();
  const SRC = roots.src;
  const modules = reachableModules(roots).filter(
    (f) => f.startsWith(join(SRC, "core")) || f.startsWith(join(SRC, "mcp")),
  );
  const { nodes, byFile } = callGraph(
    modules,
    claimsPortOf(SRC),
    policyPortOf(SRC),
    [notesPortOf(SRC), portabilityPortOf(SRC), linkGraphPortOf(SRC), upkeepPortOf(SRC)],
    lightDoorsOf(SRC),
  );
  // The readers of the caller's fold, to a fixed point over the graph.
  const readers = new Set<string>();
  for (const node of nodes.values()) {
    if (node.direct.length > 0 && !LANE_WRITERS.has(node.fn.name)) readers.add(node.id);
  }
  for (let changed = true; changed;) {
    changed = false;
    for (const node of nodes.values()) {
      if (readers.has(node.id) || LANE_WRITERS.has(node.fn.name)) continue;
      if ([...node.callees].some((c) => readers.has(c))) {
        readers.add(node.id);
        changed = true;
      }
    }
  }
  // The reverse edges, for the ancestors of a row's function.
  const callersOf = new Map<string, string[]>();
  for (const node of nodes.values()) {
    for (const c of node.callees) {
      const list = callersOf.get(c) ?? [];
      list.push(node.id);
      callersOf.set(c, list);
    }
  }
  const ancestorsOf = (id: string): Set<string> => {
    const seen = new Set<string>();
    const queue = [...(callersOf.get(id) ?? [])];
    while (queue.length > 0) {
      const next = queue.pop()!;
      if (seen.has(next) || next === id) continue;
      seen.add(next);
      queue.push(...(callersOf.get(next) ?? []));
    }
    return seen;
  };
  const sites = new Map<string, CensusSite>();
  for (const file of modules) {
    const lines = source(file).split("\n");
    const rel = relative(roots.repo, file).split(sep).join("/");
    const writeSpellings = spellingsIn(file, WRITE_PRIMITIVES);
    for (const list of byFile.get(file)!.values()) {
      for (const node of list) {
        const fn = node.fn;
        const writes = callsIn(lines, fn.start, fn.end, writeSpellings, fn.bodyEnd);
        if (writes.length === 0) continue;
        const via = [...node.callees]
          .filter((c) => readers.has(c))
          .map((c) => nodes.get(c)!)
          .filter((c) => !(LANE_READS as ReadonlyArray<string>).includes(c.fn.name))
          .map((c) =>
            c.file === file ? `via:${c.fn.name}` : `via:${c.fn.name}@${basename(c.file)}`,
          );
        const above = ancestorsOf(node.id);
        const handlers = [
          ...new Set(
            [...above]
              .map((a) => nodes.get(a)!)
              .filter((a) => a.file.startsWith(join(SRC, "mcp")))
              .map((a) => a.fn.name),
          ),
        ].toSorted();
        let callerReads: string[] = [];
        if (!LANE_WRITERS.has(fn.name)) {
          const chain = new Set([...above, node.id]);
          callerReads = [...above]
            .map((a) => nodes.get(a)!)
            .filter(
              (a) =>
                a.direct.length > 0 || [...a.callees].some((c) => readers.has(c) && !chain.has(c)),
            )
            .map((a) => `caller:${a.fn.name}`);
        }
        const laneReads = [...new Set([...node.direct, ...via, ...callerReads])].toSorted();
        const shown = lines.slice(fn.start, fn.end).some((l) => l.includes("withPrivateShown("));
        for (const w of writes) {
          const key = `${rel}::${fn.name}::${w.name}`;
          const prior = sites.get(key);
          if (prior !== undefined) {
            prior.lines.push(w.line);
            for (const r of laneReads) if (!prior.laneReads.includes(r)) prior.laneReads.push(r);
          } else
            sites.set(key, {
              key,
              file: rel,
              fn: fn.name,
              primitive: w.name,
              lines: [w.line],
              laneReads,
              shown,
              handlers,
            });
        }
      }
    }
  }
  return [...sites.values()].toSorted((a, b) => a.key.localeCompare(b.key));
}
