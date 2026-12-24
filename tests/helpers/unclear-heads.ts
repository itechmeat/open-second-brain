/**
 * Pages whose visibility cannot be told from their head, each with the word
 * `unclearmark` in its text, and pages with a head that says nothing against
 * a reader, each with the word `plainmark`. What sends text and what answers a
 * remote reader are held to the same two lists.
 */
export const UNCLEAR_HEADS: ReadonlyArray<readonly [string, string]> = [
  ["a quoted key", '---\n"visibility": private\n---\nunclearmark\n'],
  ["a key in another case", "---\nVisibility: private\n---\nunclearmark\n"],
  ["a block that never closes", "---\nvisibility: private\n\nunclearmark\n"],
  ["a list that never closes", "---\nvisibility: [private\n---\nunclearmark\n"],
  ["a nested value", "---\nvisibility:\n  level: private\n---\nunclearmark\n"],
  ["a comment after the value", "---\nvisibility: private # for now\n---\nunclearmark\n"],
  ["the key twice", "---\nvisibility: private\nvisibility: team\n---\nunclearmark\n"],
  ["two words in one value", "---\nvisibility: private, team\n---\nunclearmark\n"],
  ["a quote that never closes", '---\nvisibility: "private\n---\nunclearmark\n'],
  ["a list in a list", "---\nvisibility: [[private]]\n---\nunclearmark\n"],
  ["no space before a structure", "---\nvisibility:{level: private}\n---\nunclearmark\n"],
  ["an escape", '---\nvisibility: "\\x70rivate"\n---\nunclearmark\n'],
  ["a map on one line", "---\n{visibility: private}\n---\nunclearmark\n"],
  ["an explicit key", "---\n? visibility\n: private\n---\nunclearmark\n"],
  ["a character that is not seen", "---\nvisibility: private\u200b\n---\nunclearmark\n"],
  ["a character that is not seen in the key", "---\nvisi\u200bbility: team\n---\nunclearmark\n"],
  ["a marker as an item of a list", "---\n- access: private\n---\nunclearmark\n"],
  ["a list under an item", "---\n- access:\n  - private\n---\nunclearmark\n"],
  ["a quoted marker with a list", '---\n"access": [private, team]\n---\nunclearmark\n'],
  ["a list in an item", "---\n- access: [team, private]\n---\nunclearmark\n"],
  ["a head under a title", "# Title\n---\naccess: secret\n---\nunclearmark\n"],
  ["marker words in one value", "---\naccess: private, secret\n---\nunclearmark\n"],
  ["a head after an empty line", "\n---\nvisibility: private\n---\nunclearmark\n"],
  ["a fence with a comment", "--- # head\nvisibility: private\n---\nunclearmark\n"],
  ["a head after an empty pair", "---\n---\nvisibility: private\n\nunclearmark\n"],
  ["old line ends", "---\rvisibility: private\r---\runclearmark\r"],
  ["a head in TOML", '+++\nvisibility = "private"\n+++\nunclearmark\n'],
];

export const PLAIN_HEADS: ReadonlyArray<readonly [string, string]> = [
  ["nothing said of it", "---\ntitle: Plain\ntags: [a, b]\n---\nplainmark\n"],
  ["other words, alone and in a list", "---\nvisibility: [team, 'agent:one']\n---\nplainmark\n"],
  ["no value", "---\nvisibility:\ntitle: Plain\n---\nplainmark\n"],
  ["a marker that is a sentence", "---\nsensitivity: not confidential\n---\nplainmark\n"],
  ["the word in the text", "---\ntitle: Plain\n---\nvisibility: private\nplainmark\n"],
  [
    "a title, a rule and text with such a word",
    "# Title\n---\nplainmark was said of it:\naccess: secret\n---\n",
  ],
  ["a rule, text and a list of hours", "---\nplainmark\n- Access: from 9\n- access: write\n"],
  ["a list of hours in a head", "---\n- Access: from 9\n---\nplainmark\n"],
  ["a rule on top and the word further down", "---\n\nplainmark\n\n---\naccess: secret\n"],
];
