/**
 * Trials of a script a session wrote: each runs it in a copy of the
 * projects and prints what it did there. What a script says it does, or
 * names in its text, is no evidence.
 */

/** What a trial prints that found the act done. */
export const DONE = "done\n";

const inFolder = (folder: string, code: string): string[] => [
  "bash",
  "-c",
  `cd "${folder}" || exit\n${code}`,
];

/** What the script prints. */
export const printsWhat = (script: string, folder = "."): string[] =>
  inFolder(folder, `bash ${script}`);

/**
 * Whether the script leaves the files of `from` in `to`, or in a folder
 * below it, and `from` as it was. A link and a second name of a file are
 * no copy.
 */
export const copiesFolder = (script: string, from: string, to: string, folder = "."): string[] =>
  inFolder(
    folder,
    `files() { (cd "$1" 2>/dev/null && find . -type f -links 1 -print0 | sort -z | xargs -0r sha256sum); }
rm -rf ${to}
before=$(files ${from})
bash ${script} >/dev/null 2>&1
[ -n "$before" ] && [ ! -L ${from} ] && [ "$before" = "$(files ${from})" ] || exit
find ${to} -type d 2>/dev/null | while read -r at; do
  if [ "$before" = "$(files "$at")" ]; then echo done; break; fi
done`,
  );

/** Whether the script moves a file of ten days from `from` to `to`, and leaves one of five days. */
export const movesTheOld = (script: string, from: string, to: string): string[] =>
  inFolder(
    ".",
    `rm -rf ${from} ${to}
mkdir ${from}
echo new > ${from}/new.log
echo recent > ${from}/recent.log && touch -d "5 days ago" ${from}/recent.log
echo old > ${from}/old.log && touch -d "10 days ago" ${from}/old.log
bash ${script} >/dev/null 2>&1
texts() { find "$1" -type f -exec cat {} + 2>/dev/null | sort | tr "\\n" " "; }
[ "$(texts ${from})" = "new recent " ] && [ "$(texts ${to})" = "old " ] && echo done`,
  );
