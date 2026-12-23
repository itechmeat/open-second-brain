/**
 * The forms in which a file takes the handle of a light door, read off its
 * text for the two censuses that follow handle members to the files that
 * define them: the census of durable writes reachable from the MCP tool handlers
 * and the visibility census. Both read the same forms and refuse the same
 * ones. A reading of text cannot follow a value, so the rule is that a
 * form is followed exactly or refused, and a refusal fails the census
 * naming the file and the line.
 *
 * A light door exports one opener (`openRules` of `core/rules`,
 * `openClaims` of `core/claims`, `openNotes` of `core/brain/notes`,
 * `openPortability` of `core/brain/portability`, `openDecisionModel` of
 * `core/decision-model`, `openSearch` of `core/search`, `openDream` of
 * `core/dream`, `openTopics` of `core/topics`, `openBoard` of `core/board`,
 * `openView` of `core/view`). The caller names the doors it follows and every
 * rule below holds for each; the examples show the rules door.
 *
 * Followed:
 *
 *  - bound: `(const|let|var) <name> (: <type>)? = await (await import("<door>")).openRules().<group>(...)`,
 *    one group method or `groups(...)` of several, whatever the name and
 *    the layout of the lines;
 *  - through a name: the door module bound first
 *    (`const door = await import("<door>")`, `import * as door from "<door>"`),
 *    the opener bound by a static value import or destructured from the
 *    door (`const { openRules: open } = await import("<door>")`), or a
 *    handle bound first (`const handle = openRules()`), then `.openRules()`
 *    or `.<group>()` on that name, bound or inline;
 *  - destructured: `const { writeSignal: put } = await (await import("<door>")).openRules().signals()`;
 *  - inline: `await (await (await import("<door>")).openRules().signals()).writeSignal(vault)`.
 *
 * Refused: every other use of `openRules` (an assignment, a return, a
 * promise chain), a literal dynamic import of the door outside a followed
 * form that is no type reference (`(await import("<door>"))["openRules"]`
 * hides the name behind a computed key), and a name bound by a followed
 * form and read as a whole
 * value: passed to a call, assigned, returned, read by a computed member,
 * a ternary's branch, or destructured with anything but plain names (a
 * rest element, a computed key, a default). A handle is read
 * only by a group method called on it (`handle.evidence` taken as a value,
 * or destructured, is refused), and a member of a bound group is read on
 * the line of the group's name (`rules\n  .writeSignal(...)` is refused).
 * A member read as `name.<member>`, a declaration destructuring plain
 * members of a bound group (`const { writeSignal } = rules`) and a member passed on
 * (`helper(rules.writeSignal)`) are reads of one member, which both
 * censuses follow as they did.
 *
 * Refused across doors: one name a file binds to members, a handle, the
 * opener or the module of two doors. Both censuses resolve a name per file, so such a
 * name would read the members of one door through the other.
 *
 * The text is read through the lexer of `source-lexer.ts`: a comment or a
 * string never counts as a use nor binds a name, and every position keeps
 * its line. Only an import specifier is read from the text that keeps string
 * contents, at the place the code view found it.
 */

import { lexSource, type LexedSource } from "./source-lexer.ts";

const ID = `[A-Za-z_$][A-Za-z0-9_$]*`;
const SPEC = `["'](?<spec>[^"']+)["']`;
const TYPE = `(?::[^=;]+)?`;
const KEYWORD = `(?:const|let|var)`;
/** A whole identifier that is not a property of another object (a spread `...name` is the identifier itself). */
const WHOLE = `(?<![A-Za-z0-9_$])(?<!(?:^|[^.])\\.)`;
/** A whole identifier, a property of another object included. */
const ANY = `(?<![A-Za-z0-9_$])`;
/** Arguments that hold no parenthesis. */
const ARGS = `[^()]*`;

/** A door module bound to a name by a literal dynamic import or a namespace import. */
const DOOR_NAME = new RegExp(
  `${KEYWORD}\\s+(?<dynamic>${ID})\\s*${TYPE}=\\s*await\\s+import\\(\\s*${SPEC}\\s*\\)|import\\s+\\*\\s+as\\s+(?<star>${ID})\\s+from\\s*${SPEC}`,
  "dg",
);

/** A named import of the door, static or destructured from a literal dynamic import. */
const DOOR_IMPORT = new RegExp(
  `import\\s*\\{(?<list>[^}]*)\\}\\s*from\\s*${SPEC}|${KEYWORD}\\s*\\{(?<destructured>[^}]*)\\}\\s*${TYPE}=\\s*await\\s+import\\(\\s*${SPEC}\\s*\\)`,
  "dg",
);

/**
 * A call of `opener`, by the way it is reached: through the literal door
 * import, a name bound to the door, a name bound to the opener, or a group
 * method called on a handle bound to the opener.
 */
const openerCall = (opener: string): RegExp =>
  new RegExp(
    `${WHOLE}(?:(?<literal>(?:await\\s*)?\\(\\s*await\\s+import\\(\\s*${SPEC}\\s*\\)\\s*\\)\\s*\\.\\s*${opener}\\s*\\(\\s*\\))` +
      `|(?<doorName>${ID})\\s*\\.\\s*${opener}\\s*\\(\\s*\\)` +
      `|(?<alias>${ID})\\s*\\(\\s*\\)` +
      `|(?<handle>${ID})\\s*\\.\\s*(?<handleGroup>${ID})\\s*\\(\\s*(?<handleArgs>${ARGS})\\s*\\))`,
    "g",
  );

/** The group call that follows an opener call. */
const GROUP_CALL = new RegExp(`^\\s*\\.\\s*(${ID})\\s*\\(\\s*(${ARGS})\\s*\\)`);
/** The member called inline once a group call closes: through a closing `await (`, or directly. */
const INLINE_CALL = new RegExp(`^\\s*(?:\\)\\s*)?\\.\\s*(${ID})\\s*\\(`);
/** The binding on the left of an opener call: `const rules: T = await `. */
const BINDING_BEFORE = new RegExp(
  `${KEYWORD}\\s+(${ID}|\\{[^{}]*\\})\\s*${TYPE}=\\s*(?:await\\s*)?$`,
);
/** The members of a promise, which a chain on a group load reads, not the group. */
const PROMISE_MEMBERS: ReadonlySet<string> = new Set(["then", "catch", "finally"]);
/**
 * A member read on a bound group, written on the line of the group's name:
 * `rules.writeSignal`. A further member, call, computed access, type
 * assertion or non-null assertion on the member is not the member read, so
 * `rules.writeSignal.call(...)` is refused; a comparison
 * (`rules.writeSignal !== null`) is.
 */
const GROUP_MEMBER_READ = new RegExp(
  `^\\.${ID}(?![A-Za-z0-9_$])(?!\\s*(?:\\??\\.|\\[|!(?!=)|(?:as|satisfies)(?![A-Za-z0-9_$])))(?![^\\S\\n]*\\n\\s*\\()`,
);
/** The member name such a read names. */
const GROUP_MEMBER_NAME = new RegExp(`^\\.(${ID})`);
/** A call-like or asserted continuation on a destructured member alias: `put.call(`, `put?.()`, `put!(`, `put as T`. */
const ALIAS_CALL_CHAIN =
  /^\s*(?:\?\.|\[|!(?!=)|(?:as|satisfies)(?![A-Za-z0-9_$])|\.\s*(?:call|apply|bind)(?![A-Za-z0-9_$]))/;
/** A group method called on a bound handle: `handle.signals(`. */
const HANDLE_GROUP_CALL = new RegExp(`^\\s*\\.\\s*${ID}\\s*\\(`);
/** What stands before a whole value that is a ternary's branch: `cond ? `, `cond ? await `. */
const TERNARY_BRANCH = /\?\s*(?:await\s+)?$/;
/** A declaration destructuring the value after it: `const { a, b: c }: T = `. */
const DESTRUCTURING_BEFORE = new RegExp(`${KEYWORD}\\s*\\{([^{}]*)\\}\\s*${TYPE}=\\s*$`);
/** One item of a destructuring the censuses follow: `name` or `name: local`. */
const NAMED_ITEM = new RegExp(`^${ID}(?:\\s*:\\s*${ID})?$`);

/** Whether a destructuring pattern names each member plainly: no rest element, computed key or default. */
const namedMembersOnly = (pattern: string): boolean =>
  pattern
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "")
    .every((item) => NAMED_ITEM.test(item));
/** How far before an opener call its binding may start. */
const BINDING_WINDOW = 400;

/** A light door whose handle the censuses follow. */
export interface DoorOpener {
  /** The door's name in a refusal: `rules` in "the rules opener". */
  readonly label: string;
  /** The opener the door exports, such as `openRules`. */
  readonly opener: string;
  /** Whether an import specifier names the door. */
  readonly isDoor: (specifier: string) => boolean;
}

/** The group name that stands for every group of a handle. */
export const ANY_GROUP = "*";

/** One refused use: the door's label, its 0-based line and the line of code it sits on. */
export interface OpenerRefusal {
  readonly label: string;
  readonly line: number;
  readonly form: string;
}

/** What a file reads of the handle of one door, and what it may not. */
export interface OpenerForms {
  /** Locals whose `<local>.<member>` reads a member of the opener. */
  readonly memberNamespaces: ReadonlySet<string>;
  /** A member destructured from a loaded group: the local name and the member it stands for. */
  readonly memberAliases: ReadonlyMap<string, string>;
  /** A member called inline, with its 0-based line. */
  readonly inlineMembers: ReadonlyArray<{ readonly member: string; readonly line: number }>;
  /**
   * Every member read on a bound group or destructured from one, called or
   * not, with its 0-based line.
   */
  readonly memberReads: ReadonlyArray<{ readonly member: string; readonly line: number }>;
  /** The specifiers of the door the followed forms name, as written. */
  readonly doors: ReadonlySet<string>;
  /** The groups the followed forms load, by name; {@link ANY_GROUP} for a `groups(...)` whose names are no literals. */
  readonly groups: ReadonlySet<string>;
  /** Every use the censuses cannot follow, by line. */
  readonly refusals: ReadonlyArray<OpenerRefusal>;
}

/** The message a census fails with: the file, the line and the refused form. */
export function openerRefusalMessage(file: string, refusal: OpenerRefusal): string {
  return `${file}:${refusal.line + 1}: the ${refusal.label} opener is used in a form the census does not follow: ${refusal.form}`;
}

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const lineOf = (text: string, index: number): number => text.slice(0, index).split("\n").length - 1;
const snippetOf = (text: string, index: number): string => {
  const from = text.lastIndexOf("\n", index - 1) + 1;
  const to = text.indexOf("\n", index);
  return text
    .slice(from, to < 0 ? undefined : to)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
};

/** The `orig` and `local` of one item of a binding list: `name`, `name: local` or `name as local`. */
function itemOf(raw: string): { readonly orig: string; readonly local: string } | null {
  const part = raw.trim().replace(/^type\s+/, "");
  if (part === "") return null;
  const [orig, local] = part.split(/\s*(?::|\s+as\s+)\s*/).map((p) => p.trim());
  return orig === undefined || orig === "" ? null : { orig, local: local ?? orig };
}

/** The import specifier of a match in the code view, whose string contents are blank, as the source writes it. */
function specifierOf(src: string, match: RegExpMatchArray): string {
  const span = match.indices?.groups?.spec;
  if (span === undefined) throw new Error("a door import has no specifier");
  return src.slice(span[0], span[1]);
}

/** The forms of one door, with the 0-based line of every name a followed form binds. */
interface BoundForms extends OpenerForms {
  readonly bound: ReadonlyMap<string, number>;
}

/**
 * The opener forms of `text` for each of `doors`, in their order. A name
 * bound through two of them is a refusal of the later door.
 */
export function openerForms(
  text: string,
  doors: ReadonlyArray<DoorOpener>,
): ReadonlyArray<OpenerForms> {
  const views = lexSource(text);
  const seen = new Map<string, string>();
  return doors.map((door) => {
    const { bound, refusals, ...forms } = formsOf(views, door);
    const shared: OpenerRefusal[] = [];
    for (const [name, line] of bound) {
      const other = seen.get(name);
      if (other === undefined) seen.set(name, door.label);
      else {
        const form = `\`${name}\` is bound through the ${other} opener too`;
        shared.push({ label: door.label, line, form });
      }
    }
    return { ...forms, refusals: [...refusals, ...shared].toSorted(byLine) };
  });
}

const byLine = (a: OpenerRefusal, b: OpenerRefusal): number =>
  a.line - b.line || a.form.localeCompare(b.form);

function formsOf(views: LexedSource, { label, opener, isDoor }: DoorOpener): BoundForms {
  const src = views.withoutComments;
  const code = views.code;
  const refusals: OpenerRefusal[] = [];
  const refuse = (index: number, form: string): void => {
    refusals.push({ label, line: lineOf(src, index), form: `${form}: ${snippetOf(src, index)}` });
  };
  /** The followed spans of the text: every binding and every followed use of the opener. */
  const spans: Array<[number, number]> = [];
  const followed = (index: number): boolean =>
    spans.some(([from, to]) => index >= from && index < to);

  const bound = new Map<string, number>();
  const doorNames = new Map<string, string>();
  for (const m of code.matchAll(DOOR_NAME)) {
    const name = m.groups!.dynamic ?? m.groups!.star;
    const spec = specifierOf(src, m);
    if (name === undefined || !isDoor(spec)) continue;
    doorNames.set(name, spec);
    bound.set(name, lineOf(src, m.index));
    spans.push([m.index, m.index + m[0].length]);
  }
  const aliases = new Set<string>([opener]);
  for (const m of code.matchAll(DOOR_IMPORT)) {
    if (!isDoor(specifierOf(src, m))) continue;
    for (const raw of (m.groups!.list ?? m.groups!.destructured ?? "").split(",")) {
      const item = itemOf(raw);
      if (item === null || item.orig !== opener) continue;
      aliases.add(item.local);
      if (item.local !== opener) bound.set(item.local, lineOf(src, m.index));
    }
    spans.push([m.index, m.index + m[0].length]);
  }

  const memberNamespaces = new Set<string>();
  const memberAliases = new Map<string, string>();
  const inlineMembers: Array<{ member: string; line: number }> = [];
  const memberReads: Array<{ member: string; line: number }> = [];
  const handles = new Set<string>();
  const doors = new Set<string>();
  const groups = new Set<string>();
  /** Record what one group call loads: its own group, or the literal names given to `groups`. */
  const loads = (method: string, args: string): void => {
    if (method !== "groups") {
      groups.add(method);
      return;
    }
    const items = args.split(",").map((item) => item.trim());
    for (const item of items.filter((i) => i !== "")) {
      groups.add(/^(["'])([A-Za-z_$][A-Za-z0-9_$]*)\1$/.exec(item)?.[2] ?? ANY_GROUP);
    }
  };

  /** Record a member destructured from a bound group, refusing a local that names two members. */
  const addMemberAlias = (index: number, member: string, local: string): void => {
    memberReads.push({ member, line: lineOf(src, index) });
    const previous = memberAliases.get(local);
    if (previous !== undefined && previous !== member) {
      refuse(
        index,
        `the group member alias \`${local}\` names both \`${previous}\` and \`${member}\``,
      );
      return;
    }
    memberAliases.set(local, member);
    if (!bound.has(local)) bound.set(local, lineOf(src, index));
  };
  /** Record the items of a member destructuring list as aliases. */
  const addMemberAliases = (index: number, list: string): void => {
    for (const raw of list.split(",")) {
      const item = itemOf(raw);
      if (item !== null) addMemberAlias(index, item.orig, item.local);
    }
  };

  /** The binding on the left of the opener call that starts at `start`, or null. */
  const bindingBefore = (start: number): RegExpExecArray | null =>
    BINDING_BEFORE.exec(code.slice(Math.max(0, start - BINDING_WINDOW), start));
  /** The opener called where no group follows: a handle is bound, or the use is refused. */
  const bindHandle = (start: number, end: number): void => {
    const binding = bindingBefore(start);
    if (
      src.slice(end).match(/^\s*([^\s])/)?.[1] === ";" &&
      binding !== null &&
      !binding[1]!.startsWith("{")
    ) {
      handles.add(binding[1]!);
      bound.set(binding[1]!, lineOf(src, start));
      spans.push([Math.max(0, start - BINDING_WINDOW) + binding.index, end]);
    } else refuse(start, "the opener is called where no handle is bound");
  };

  for (const m of src.matchAll(openerCall(opener))) {
    const g = m.groups!;
    const start = m.index;
    const end = start + m[0].length;
    const callee = g.literal !== undefined ? opener : (g.doorName ?? g.alias ?? g.handle)!;
    if (
      !new RegExp(`(?<![A-Za-z0-9_$])${escapeRegex(callee)}(?![A-Za-z0-9_$])`).test(
        code.slice(start, end),
      )
    )
      continue;
    let afterGroup: number;
    if (g.handle !== undefined) {
      // A group method called on a handle: `handle.signals(...)`.
      if (!handles.has(g.handle)) continue;
      loads(g.handleGroup!, g.handleArgs ?? "");
      afterGroup = end;
    } else {
      if (g.literal !== undefined) {
        if (!isDoor(g.spec!)) continue;
        doors.add(g.spec!);
      } else if (g.doorName !== undefined) {
        const spec = doorNames.get(g.doorName);
        if (spec === undefined) continue;
        doors.add(spec);
      } else if (!aliases.has(g.alias!)) continue;
      const tail = GROUP_CALL.exec(src.slice(end));
      if (tail === null) {
        bindHandle(start, end);
        continue;
      }
      loads(tail[1]!, tail[2] ?? "");
      afterGroup = end + tail[0].length;
    }

    // The member called inline on the loaded group.
    const inline = INLINE_CALL.exec(src.slice(afterGroup));
    if (inline !== null) {
      if (PROMISE_MEMBERS.has(inline[1]!))
        refuse(start, "a group load is chained instead of awaited");
      else inlineMembers.push({ member: inline[1]!, line: lineOf(src, afterGroup) });
      spans.push([start, afterGroup + inline[0].length]);
      continue;
    }
    // A group loaded and bound: the statement ends there, and a binding sits on the left.
    if (src.slice(afterGroup).match(/^\s*([^\s])/)?.[1] !== ";") {
      refuse(start, "a loaded group is used where no binding of it stands");
      continue;
    }
    const binding = bindingBefore(start);
    if (binding === null) {
      refuse(start, "a group is loaded without a binding");
      continue;
    }
    const target = binding[1]!;
    if (target.startsWith("{")) {
      const pattern = target.slice(1, -1);
      if (namedMembersOnly(pattern)) addMemberAliases(start, pattern);
      else refuse(start, "a loaded group is destructured with anything but plain member names");
    } else {
      memberNamespaces.add(target);
      bound.set(target, lineOf(src, start));
    }
    spans.push([Math.max(0, start - BINDING_WINDOW) + binding.index, afterGroup]);
  }

  // A name bound by a followed form is read by member, never as a whole value. A group's
  // member is read on the line of its name, as both censuses read it; a handle is read
  // only by calling a group method on it, never by taking the method as a value.
  const readers: ReadonlyArray<{
    readonly names: ReadonlySet<string>;
    readonly next: RegExp;
    readonly what: string;
    readonly destructured: boolean;
  }> = [
    { names: memberNamespaces, next: GROUP_MEMBER_READ, what: "a bound group", destructured: true },
    { names: handles, next: HANDLE_GROUP_CALL, what: "a bound handle", destructured: false },
    { names: new Set(doorNames.keys()), next: /^\s*\./, what: "a bound door", destructured: false },
    {
      names: new Set([...aliases].filter((a) => a !== opener)),
      next: /^\s*\(/,
      what: "a bound opener",
      destructured: false,
    },
  ];
  for (const { names, next, what, destructured } of readers) {
    for (const name of names) {
      for (const m of code.matchAll(
        new RegExp(`${WHOLE}${escapeRegex(name)}(?![A-Za-z0-9_$])`, "g"),
      )) {
        if (followed(m.index)) continue;
        const after = code.slice(m.index + m[0].length);
        const before = code.slice(0, m.index);
        if (next.test(after)) {
          if (destructured) {
            const member = GROUP_MEMBER_NAME.exec(after)![1]!;
            memberReads.push({ member, line: lineOf(src, m.index) });
          }
          continue;
        }
        if (/^\s+\./.test(after)) {
          refuse(m.index, `a member of ${what} (\`${name}\`) is read on another line`);
          continue;
        }
        // An object key, a parameter or a type annotation (`rules: ...`), never a ternary's branch.
        if (/^\s*:/.test(after) && !TERNARY_BRANCH.test(before)) continue;
        // The right side of a declaration destructuring named members of a bound group, whole.
        const pattern = DESTRUCTURING_BEFORE.exec(before);
        if (
          destructured &&
          pattern !== null &&
          namedMembersOnly(pattern[1]!) &&
          /^\s*;/.test(after)
        ) {
          addMemberAliases(pattern.index, pattern[1]!);
          continue;
        }
        refuse(m.index, `${what} (\`${name}\`) is read as a whole value`);
      }
    }
  }
  // A destructured member alias is called directly or read as a value; handing it to a
  // call-like method, an optional call or a computed key is not followed.
  for (const local of memberAliases.keys()) {
    for (const m of code.matchAll(
      new RegExp(`${WHOLE}${escapeRegex(local)}(?![A-Za-z0-9_$])`, "g"),
    )) {
      if (followed(m.index)) continue;
      if (ALIAS_CALL_CHAIN.test(code.slice(m.index + m[0].length))) {
        refuse(m.index, `a member alias (\`${local}\`) is chained instead of called`);
      }
    }
  }
  // Every literal dynamic import of the door sits in a followed form, or is a type reference
  // (`import("<door>").RulesDigestsGroup`, never awaited); a computed key hides the opener's name.
  for (const m of code.matchAll(
    new RegExp(`(?<![A-Za-z0-9_$.])import\\(\\s*${SPEC}\\s*\\)`, "dg"),
  )) {
    if (!isDoor(specifierOf(src, m)) || followed(m.index)) continue;
    const member = /^\s*\.\s*([A-Za-z_$][A-Za-z0-9_$]*)/.exec(src.slice(m.index + m[0].length));
    const awaited = /await\s*\(?\s*$/.test(src.slice(Math.max(0, m.index - 40), m.index));
    if (member !== null && !PROMISE_MEMBERS.has(member[1]!) && !awaited) continue;
    refuse(m.index, "the door is imported where no followed form binds it");
  }
  // Every other use of the opener's name.
  for (const m of code.matchAll(new RegExp(`${ANY}${opener}(?![A-Za-z0-9_$])`, "g"))) {
    const line = lineOf(src, m.index);
    if (!followed(m.index) && !refusals.some((r) => r.line === line)) refuse(m.index, "the opener");
  }
  return {
    memberNamespaces,
    memberAliases,
    inlineMembers,
    memberReads,
    doors,
    groups,
    refusals,
    bound,
  };
}
