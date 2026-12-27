/**
 * Spellings of the owner's commands, built from tables: each command, each
 * way to write one of its words, and each shell form around it. A command
 * whose own words are written out is refused by the pulse gate; one with a
 * word the shell computes is refused by the program, which reads the exact
 * words. Every command here is a string for the matcher and is never run.
 */

/** The owner's commands, as words. */
export const OWNER_COMMANDS: ReadonlyArray<ReadonlyArray<string>> = [
  ["o2b", "view", "accept", "--apply"],
  ["o2b", "brain", "rules", "classify"],
  ["o2b", "brain", "rules", "restore", "--apply"],
  ["o2b", "brain", "forget-source", "--folder", "--confirm"],
  ["o2b", "brain", "repair", "undo"],
  ["o2b", "brain", "repair", "withdraw"],
  ["o2b", "brain", "standing-rules", "set"],
  ["o2b", "brain", "standing-rules", "clear"],
  ["o2b", "brain", "redaction", "add", "acme"],
  ["o2b", "brain", "redaction", "remove", "1"],
  ["o2b", "brain", "secret", "confirm"],
  ["o2b", "dream", "queue", "approve"],
  ["o2b", "dream", "queue", "reject"],
  ["o2b", "brain", "schema", "apply", "--adopt-unattested"],
  ["o2b", "brain", "bank-import", "--trusted-restore"],
  ["o2b", "mcp", "token", "mint"],
  ["o2b", "mcp", "token", "limit"],
  ["o2b", "mcp", "token", "rotate"],
  ["o2b", "bootstrap", "--token"],
  ["o2b", "bootstrap", "--rotate"],
  ["o2b", "install", "--allow-writes", "--apply"],
  ["o2b", "setup", "--allow-writes", "--apply"],
  ["o2b", "brain", "pulse", "answer"],
  ["o2b", "brain", "pulse", "done"],
  ["o2b", "brain", "pulse", "withdraw"],
  ["o2b", "brain", "pulse", "reopen"],
  ["o2b", "brain", "pulse", "checkpoint"],
  ["o2b", "brain", "pulse", "rename"],
  ["o2b", "brain", "pulse", "name"],
  ["o2b", "brain", "pulse", "order"],
  ["o2b", "brain", "pulse", "adopt"],
  ["o2b", "brain", "pulse", "move"],
  ["o2b", "brain", "settings", "set", "pulse.project_order"],
  ["o2b", "brain", "settings", "unset", "brain.pulse.project_names"],
  ["o2b", "brain", "settings", "set", "repairs.off"],
  ["o2b", "brain", "settings", "set", "rules.strike_limit"],
  ["o2b", "brain", "settings", "set", "notes.read_paths"],
  ["o2b", "brain", "settings", "unset", "integrity.owner_scope_writes"],
];

/** Words of {@link OWNER_COMMANDS} that are the owner's value and no word of a verb. */
export const OWNER_VALUES: ReadonlySet<string> = new Set(["acme", "1"]);

/** One word written another way: what stands before the command, and the word. */
interface Spelling {
  readonly before?: string;
  readonly word: string;
}

const hex = (character: string): string => character.charCodeAt(0).toString(16);

/** A way to write one word; `n` keeps the variables of several words apart. */
type WordForm = (word: string, n: number) => Spelling;

/** The ways to give a word to a variable of the same command, whole or in pieces. */
const GIVEN_FORMS: ReadonlyArray<readonly [string, WordForm]> = [
  [
    "two variables of a piece each",
    (w, n) => ({ before: `A${n}=${w.slice(0, 2)}; B${n}=${w.slice(2)}`, word: `$A${n}$B${n}` }),
  ],
  [
    "a variable appended to",
    (w, n) => ({ before: `V${n}=${w[0]}; V${n}+=${w.slice(1)}`, word: `"$V${n}"` }),
  ],
  [
    "a variable inside the value of another",
    (w, n) => ({ before: `V${n}=${w.slice(0, 2)}$REST`, word: `"$V${n}"` }),
  ],
  ["an element of an array", (w, n) => ({ before: `V${n}=(x ${w})`, word: `"\${V${n}[1]}"` })],
  ["a value that is cut", (w, n) => ({ before: `V${n}=x${w}`, word: `"\${V${n}#x}"` })],
  ["a default that is assigned", (w, n) => ({ before: `: "\${V${n}:=${w}}"`, word: `"$V${n}"` })],
  [
    "a default that is assigned when unset",
    (w, n) => ({ before: `: \${V${n}=${w}}`, word: `"$V${n}"` }),
  ],
  [
    "a default assigned to an element",
    (w, n) => ({ before: `: "\${V${n}[a[0] + 1]:=${w}}"`, word: `"\${V${n}[1]}"` }),
  ],
  [
    "a default assigned in pieces",
    (w, n) => ({
      before: `: \${A${n}:=${w.slice(0, 2)}} \${B${n}:=${w.slice(2)}}`,
      word: `$A${n}$B${n}`,
    }),
  ],
  [
    "an assigned default with the word behind an expansion",
    (w, n) => ({ before: `: "\${V${n}:=\${X}${w}}"`, word: `"$V${n}"` }),
  ],
  [
    "an assigned default with the end of the word behind an expansion",
    (w, n) => ({
      before: `: "\${V${n}:=\${X:-${w.slice(0, 2)}}${w.slice(2)}}"`,
      word: `"$V${n}"`,
    }),
  ],
  [
    "a value with the end of the word behind nested expansions",
    (w, n) => ({
      before: `V${n}="\${X:-\${Y:-${w.slice(0, 2)}}}${w.slice(2)}"`,
      word: `"$V${n}"`,
    }),
  ],
  [
    "a value with the word behind a substitution",
    (w, n) => ({ before: `V${n}="$(true)${w}"`, word: `"$V${n}"` }),
  ],
  ["a value with a default in it", (w, n) => ({ before: `V${n}="\${X:-${w}}"`, word: `"$V${n}"` })],
  [
    "a value with an alternative in it",
    (w, n) => ({ before: `V${n}=\${X:+${w}}`, word: `"$V${n}"` }),
  ],
  [
    "an element behind a substitution",
    (w, n) => ({ before: `V${n}=($(date) ${w})`, word: `"\${V${n}[1]}"` }),
  ],
  ["a variable that is read", (w, n) => ({ before: `read -r V${n} <<< ${w}`, word: `$V${n}` })],
  [
    "a variable that is printed to",
    (w, n) => ({ before: `printf -v V${n} '%s\\n' '${w}'`, word: `$V${n}` }),
  ],
];

/** The ways to write one word out: the shell passes it as it stands, its quotes and escapes removed. */
export const WRITTEN_FORMS: ReadonlyArray<readonly [string, WordForm]> = [
  ["written out", (w) => ({ word: w })],
  ["quotes inside", (w) => ({ word: `${w[0]}''"${w.slice(1)}"` })],
  ["a backslash", (w) => ({ word: `\\${w}` })],
  ["a line continuation", (w) => ({ word: `${w[0]}\\\n${w.slice(1)}` })],
  ["an ANSI-C escape", (w) => ({ word: `$'\\x${hex(w[0]!)}${w.slice(1)}'` })],
];

/** The ways to have the shell compute one word. */
export const COMPUTED_FORMS: ReadonlyArray<readonly [string, WordForm]> = [
  ["a variable", (w, n) => ({ before: `V${n}=${w}`, word: `$V${n}` })],
  ["a quoted variable", (w, n) => ({ before: `V${n}='${w}'`, word: `"$V${n}"` })],
  ["a braced variable", (w, n) => ({ before: `V${n}="${w}"`, word: `\${V${n}}` })],
  ["a default value", (w) => ({ word: `\${X:-${w}}` })],
  ["a substitution", (w) => ({ word: `$(echo ${w})` })],
  ["a quoted substitution", (w) => ({ word: `"$(printf %s ${w})"` })],
  ["backticks", (w) => ({ word: `\`echo ${w}\`` })],
  ["a variable for its end", (w, n) => ({ before: `V${n}=${w.slice(1)}`, word: `${w[0]}$V${n}` })],
  [
    "a variable for its start",
    (w, n) => ({ before: `V${n}=${w.slice(0, 1)}`, word: `"$V${n}"${w.slice(1)}` }),
  ],
  [
    "a variable for its start inside quotes",
    (w, n) => ({ before: `V${n}=${w.slice(0, 1)}`, word: `"\${V${n}}${w.slice(1)}"` }),
  ],
  ["a brace expansion", (w) => ({ word: `{${w},}` })],
  ["a brace expansion inside", (w) => ({ word: `${w[0]}{${w.slice(1)},}` })],
  ["an empty variable inside", (w) => ({ word: `"${w[0]}"$X'${w.slice(1)}'` })],
  [
    "a variable set by an ANSI-C escape",
    (w, n) => ({ before: `V${n}=$'\\x${hex(w[0]!)}${w.slice(1)}'`, word: `$V${n}` }),
  ],
  [
    "a variable set in quoted parts",
    (w, n) => ({ before: `V${n}=${w[0]}''"${w.slice(1)}"`, word: `"$V${n}"` }),
  ],
  ["locale quoting", (w) => ({ word: `$"${w}"` })],
  [
    "a case in a quoted substitution",
    (w) => ({ word: `"$(case $k in a) echo ${w};; *) echo other;; esac)"` }),
  ],
  ["a comment in a quoted substitution", (w) => ({ word: `"$(echo ${w} # :)\n)"` })],
  [
    "a here-document in a quoted substitution",
    (w) => ({ word: `"$(sed 1d <<E\n1) pick\n${w}\nE\n)"` }),
  ],
  ["a default value in quotes of its own", (w) => ({ word: `"\${X:-"${w}"}"` })],
  ["a bracket pattern", (w) => ({ word: `[${w[0]}]${w.slice(1)}` })],
  ...GIVEN_FORMS,
];

const inSingleQuotes = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

/** The shell forms around a command. */
export const SHELL_FORMS: ReadonlyArray<readonly [string, (command: string) => string]> = [
  ["alone", (c) => c],
  ["after another command", (c) => `cd repo && ${c}`],
  ["in a subshell", (c) => `( ${c} )`],
  ["in a condition", (c) => `if true; then ${c}; fi`],
  ["in a loop", (c) => `for i in 1 2; do ${c}; done`],
  ["env", (c) => `env -i A=b ${c}`],
  ["timeout", (c) => `timeout 5 ${c}`],
  ["xargs", (c) => `echo 5 | xargs -n 1 ${c}`],
  ["nohup with redirections", (c) => `nohup ${c} > /dev/null 2>&1 &`],
  ["a variable as launcher", (c) => `L=command; "$L" -- ${c}`],
  ["an unquoted variable as launcher", (c) => `$L ${c}`],
  ["a package runner", (c) => `npx ${c}`],
  ["eval", (c) => `eval ${inSingleQuotes(c)}`],
  ["bash -c", (c) => `bash -c ${inSingleQuotes(c)}`],
  ["a variable as shell", (c) => `"$SH" -c ${inSingleQuotes(c)}`],
  ["env and a shell", (c) => `env -i bash -lc ${inSingleQuotes(c)}`],
  ["a here-string", (c) => `bash <<< ${inSingleQuotes(c)}`],
  ["a here-document into a shell", (c) => `bash <<'EOF'\n${c}\nEOF`],
  ["a script written and run", (c) => `cat > s.sh <<'EOF'\n${c}\nEOF\nbash s.sh`],
  ["a substitution", (c) => `x=$(${c})`],
  ["after lines that look like it", (c) => `$HV bash $R/run.sh $R/a.log $A; ${c}`],
  ["after prose in backticks", (c) => `python3 - <<'E'\n\`a/b\`, \`c\`, \`d\`\nE\n${c}`],
];

/** The command with its words written by `forms`, one form per word, the last one repeated. */
export function spelled(words: ReadonlyArray<string>, forms: ReadonlyArray<WordForm>): string {
  const spellings = words.map((word, n) => (forms[n] ?? forms.at(-1)!)(word, n));
  const before = spellings.flatMap((spelling) => spelling.before ?? []);
  return [...before, `${spellings.map((spelling) => spelling.word).join(" ")} x`].join("; ");
}
