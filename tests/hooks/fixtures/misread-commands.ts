/**
 * Ordinary commands of the shapes the pulse gate once took for a command of
 * the owner. None runs one. Three kinds: a call of the product whose words
 * the shell computes, which the program judges with the exact words; other
 * programs with computed words; and code or prose in a here-document, whose
 * backticks and parameters look like words of a shell command.
 *
 * Every command is a string for the matcher and is never run.
 */
const lines = (...text: string[]): string => text.join("\n");

export const MISREAD_COMMANDS: ReadonlyArray<readonly [string, string]> = [
  // The product, called with computed words.
  [
    "a wrapper that hands its words on",
    'run() { bun $W/src/cli/main.ts "$@"; }; run brain status; run doctor --json',
  ],
  [
    "a wrapper with an environment of its own",
    'o() { env -i HOME=$T PATH="$PATH" OPEN_SECOND_BRAIN_CONFIG=$T/c.yaml "$BUN" "$W/src/cli/main.ts" "$@"; }; o store init',
  ],
  ["a wrapper with a time limit", 'r() { timeout 90 $B $T/src/cli/main.ts "$@"; }; r brain digest'],
  [
    "a wrapper that prints its words",
    'r() { echo "== $*"; bun $W/src/cli/main.ts "$@"; }; r status',
  ],
  [
    "the entry file in a variable",
    'MAIN=$S/src/cli/main.ts\nrun() { $B $MAIN "$@"; }\nrun --version',
  ],
  [
    "a runtime from an array",
    'M=/srv/tree/src/cli/main.ts\nfor j in 0 1; do ${V[$j]} $M "$@" >/dev/null; done',
  ],
  [
    "a loop over whole command lines",
    'for c in "brain status" "doctor --json" "store status"; do bun $W/src/cli/main.ts $c; done',
  ],
  ["a loop with the binary", 'for a in "status" "brain digest"; do o2b $a --json | head -3; done'],
  [
    "a loop over lines of a file",
    "while read -r line; do $B $R/src/cli/main.ts $line; done < list",
  ],
  ["the binary with all words", 'log() { echo "o2b $*"; o2b $*; }; log brain status'],
  ["the entry file run by itself", '"$tree/src/cli/main.ts" "$@" > $S/h1'],
  ["a counter in front of the entry file", "$S/count.ts $w/src/cli/main.ts $r"],
  [
    "a runtime with a preload",
    "bun --preload $R/$t/tests/helpers/preload.ts src/cli/main.ts $line",
  ],
  [
    "another entry file of the product",
    'run() { bun run --no-install $W/src/cli/deps-bootstrap.ts "$@"; }; run status',
  ],
  // Other programs with computed words.
  ["three computed words", "OPEN_SECOND_BRAIN_CONFIG=$h/o2b.yaml $B $1 $S/$2.json $3"],
  ["a function with three operands", 'P=$REPO/src/cli/main.ts; echo "##### $1"; $P $2 $3'],
  ["the words of a case", 'case "$1" in view) writer;; *) $P $2 $3;; esac'],
  [
    "a job per entry of a list",
    "B=$(find . -name bun | head -1)\nfor b in 2 3; do $b $S/r.ts $S; done",
  ],
  ["an installer's own names", 'PACKAGE=open-second-brain\n"$1" "$REPO" "$INTERVAL"'],
  ["a list of files below one folder", "$C/surface/a.ts $C/brain/b.ts $C/view/{accept,recover}.ts"],
  // Code and prose in a here-document.
  [
    "a test with templates",
    lines(
      "cat > a.test.ts <<'E'",
      'for (const cmd of ["o2b", "view"]) test(`${shape} ${state} ${name}`, () => {});',
      "E",
      "bun test a.test.ts",
    ),
  ],
  [
    "a template that prints a command line",
    lines("python3 - <<'E'", 's = s.replace("a", "test(`o2b ${args.join(\' \')}`)")', "E"),
  ],
  [
    "a list of commands as data",
    lines(
      "bun - <<'E'",
      'const all = [["brain upgrade", ["brain", "upgrade", "--dry-run"]], ["view", ["view", "writer"]]];',
      "for (const [n, a] of all) out(`hook ${n} ${a}`, `${a}`);",
      "E",
    ),
  ],
  [
    "module names in prose",
    lines(
      "python3 - <<'E'",
      "text = '''`launchers`, `update`, `brain`, `ownership`, `friction`,",
      "`src/core/view/`, `src/core/store/identity.ts`, `accept`'''",
      "E",
    ),
  ],
  [
    "a sentence that names the product",
    lines("git commit -F - <<'E'", "docs: `o2b dream` and `src/core/dream.ts`, `stage.ts`", "E"),
  ],
  [
    "names of hooks and tools in prose",
    lines("python3 - <<'E'", "name, (`reader.ts`, `cache.ts`, pulse-session-end, brain_note)", "E"),
  ],
  [
    "a program started from another one",
    lines(
      "python3 - <<'E'",
      'p = subprocess.Popen(["o2b", "mcp", "--port", str(port), "--vault", V], env={**os.environ})',
      "E",
    ),
  ],
  [
    "words about the owner in a comment",
    lines(
      "cat > $S/a.ts <<'E'",
      '/** `owner`, `unbound`, "o2b", `view` */',
      "E",
      "$B $S/a.ts $S $D",
    ),
  ],
  [
    "a report whose cells are computed",
    lines("bun -e '", 'rows.map(([c, k, v]) => `${c === "H" ? "LEAK" : "HELD"} ${k} ${v}`)', "'"),
  ],
];
