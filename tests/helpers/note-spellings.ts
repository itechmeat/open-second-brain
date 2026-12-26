/**
 * Every way a record can name one note: its name alone, with a folder or with
 * the whole path, in another letter case, with `.md`, a place in the page and
 * a label, as a wikilink, an embedded page, a Markdown link or plain text.
 */

const upperFirst = (text: string): string => text[0]!.toUpperCase() + text.slice(1);

/** The parts of a path a link may give, the shortest first: `c`, `b/c`, `a/b/c`. */
function tailsOf(path: string): ReadonlyArray<string> {
  const parts = path.split("/");
  return parts.map((_, index) => parts.slice(parts.length - 1 - index).join("/"));
}

const casesOf = (name: string): ReadonlyArray<string> => [
  name,
  name.toLowerCase(),
  name.toUpperCase(),
  name.split("/").map(upperFirst).join("/"),
];

const namesOf = (path: string): ReadonlyArray<string> => [
  ...new Set(tailsOf(path).flatMap(casesOf)),
];

const PLACES = ["", "#Part one", "#^b1", "^b1", ":12", ":12:5", ":L3-L9"];

/** The wikilinks to the note at `path`, which has no `.md`. */
export function wikilinksTo(path: string): ReadonlyArray<string> {
  return [
    ...namesOf(path).flatMap((name) => [`[[${name}]]`, `[[${name}.md]]`]),
    ...tailsOf(path).flatMap((name) => [
      `![[${name}]]`,
      // The bar of a link in a table row.
      `[[${name}\\|a label]]`,
      ...PLACES.flatMap((place) => [`[[${name}${place}|a label]]`, `[[${name}.md${place}]]`]),
      ...PLACES.slice(1).map((place) => `[[${name}${place}]]`),
    ]),
  ].filter((link, index, all) => all.indexOf(link) === index);
}

/** The Markdown links to the note at `path`, which has no `.md`. */
export function markdownLinksTo(path: string): ReadonlyArray<string> {
  return [
    ...namesOf(path).flatMap((name) => [`[it](${name})`, `[it](${name}.md)`]),
    ...tailsOf(path).flatMap((name) => [
      `[it](./${name}.md)`,
      `[it](../${name}.md)`,
      `[it](${name}.md#part-one)`,
      `[it](<${name}.md>)`,
      `[it](${name}.md "A title")`,
      `[it](${encodeURIComponent(name)}.md)`,
      `![it](${name}.md)`,
      `[it](${name}.md:12:5)`,
      `[it](${name}.md?plain=1)`,
      `[![it](picture.png)](${name}.md)`,
      `[[1]](${name}.md)`,
    ]),
  ].filter((link, index, all) => all.indexOf(link) === index);
}

/** The note at `path` in plain text, for a field that holds a reference and nothing else. */
export function plainNamesOf(path: string): ReadonlyArray<string> {
  return namesOf(path).flatMap((name) => [name, `${name}.md`]);
}
