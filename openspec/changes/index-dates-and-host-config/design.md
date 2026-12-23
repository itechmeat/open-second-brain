# Design

## Decision 1. The correction is in the extractor

Both readers rely on the promise that the extractor never throws. It is kept there, so neither the index nor the dream pass needs a guard of its own, and no error is caught and hidden.

- The end of a duration counts only when it can be written in the stored form, with a year of four digits. A valid day beside an impossible duration remains a lone day.
- A day counts only when the calendar has it. The parser turns 31 February into a day of March; the extractor compares the result with the text.
- An interval anywhere in the text is read first, and an impossible day at either of its ends ends the search for a window. Without an interval, an impossible first day ends it: a later day in the text is not taken in its place, and a duration beside it is not counted from the clock, since either would state a window the text does not state.

A rule promoted earlier with such a start or end is not rewritten. A bound with no such month cannot be read as an instant and limits nothing; a 31 February is read as a day of March.

## Decision 2. The files of Grok Build and Aider are not judged

A refusal needs proof that the host refuses the file too. It was looked for by giving the same files to the hosts' own loaders and to the parsers built into Bun.

- Grok Build 1.0.116 loads a configuration with the integer `9223372036854775807`. The TOML parser of Bun 1.4.4 and 1.5.0 refuses it. The parser of Bun 1.1.0, the oldest supported version, also refuses the dates that were tried and a string that holds quotes at both of its ends.
- Aider 0.86.2 loads a flow list whose entries start at the first column. The YAML parser of Bun 1.4.4 and 1.5.0 refuses it, and Bun 1.1.0 has no YAML parser.

A parser of its own for either format, or a list of the known differences, would be a new source of wrong refusals. Reading the wording of parser errors would tie the check to one version of Bun. The host itself may be absent during an install. So the adapters stay as they are.

The added part stands apart from the text of the user: tables at the end for Grok Build, a marked block for Aider. An uninstall removes it by its own lines and needs no parser. The file adapter of Codex shares the TOML editor and the same limit.
