import { sep } from "node:path";

/** The placeholder a masked temporary root is printed as. */
export const TEMP_ROOT_MASK = "<root>";

/** A regular expression source that matches `text` literally. */
function literalPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/**
 * Replace the temporary root in printed text by `mask` and print the rest
 * of each such path with `/` separators, so the bytes agree on every
 * platform. Inside a JSON string each backslash of the path is doubled and
 * a lone backslash starts an escape, so that form is matched first and its
 * path ends at the first lone backslash; printed raw, a backslash is a
 * separator. The form with `/` separators is matched last.
 */
export function maskTempRoot(text: string, tempRoot: string, mask = TEMP_ROOT_MASK): string {
  const forms: ReadonlyArray<{
    readonly root: string;
    readonly tail: string;
    readonly separator: RegExp;
  }> = [
    {
      root: JSON.stringify(tempRoot).slice(1, -1),
      tail: '(?:\\\\\\\\|[^\\\\\\s"])*',
      separator: /\\\\/gu,
    },
    { root: tempRoot, tail: '[^\\s"]*', separator: /\\/gu },
    { root: tempRoot.split(sep).join("/"), tail: "", separator: /\//gu },
  ];
  let masked = text;
  for (const form of forms) {
    const path = new RegExp(`${literalPattern(form.root)}(${form.tail})`, "gu");
    masked = masked.replace(
      path,
      (_match, rest: string) => `${mask}${rest.replace(form.separator, "/")}`,
    );
  }
  return masked;
}
