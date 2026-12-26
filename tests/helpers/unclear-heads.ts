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
  ["a word written as a tag", "---\nvisibility: #private\n---\nunclearmark\n"],
  ["a marker written as a tag", "---\ntitle: T\naccess: #secret\n---\nunclearmark\n"],
  ["a word in the comment", "---\nvisibility: # private\ntitle: T\n---\nunclearmark\n"],
  [
    "a second head with a word written as a tag",
    "---\ntitle: T\n---\n---\nvisibility: #private\n---\nunclearmark\n",
  ],
  ["a list under a comment", "---\nvisibility: # for now\n  - private\n---\nunclearmark\n"],
  ["a word under a comment", "---\nvisibility: # for now\n  private\n---\nunclearmark\n"],
  ["a marker with a list under a comment", "---\naccess: # us\n- secret\n---\nunclearmark\n"],
  [
    "a second head with a list under a comment",
    "---\ntitle: T\n---\n---\nvisibility: # us\n- private\n---\nunclearmark\n",
  ],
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
  ["a second head", "---\ntitle: T\n---\n---\nvisibility: private\n---\nunclearmark\n"],
  [
    "a second head after an empty line",
    "---\ntitle: T\n---\n\n---\naccess: secret\n---\nunclearmark\n",
  ],
  [
    "a conflict around the whole page",
    "<<<<<<< a\n---\nvisibility: private\n---\nunclearmark\n=======\n---\ntitle: T\n---\n>>>>>>> b\n",
  ],
  [
    "a conflict whose other side is marked",
    "<<<<<<< a\n---\ntitle: T\n---\nunclearmark\n=======\n---\nvisibility: private\n---\n>>>>>>> b\n",
  ],
  ["a head in TOML", '+++\nvisibility = "private"\n+++\nunclearmark\n'],
];

export const PLAIN_HEADS: ReadonlyArray<readonly [string, string]> = [
  ["nothing said of it", "---\ntitle: Plain\ntags: [a, b]\n---\nplainmark\n"],
  ["other words, alone and in a list", "---\nvisibility: [team, 'agent:one']\n---\nplainmark\n"],
  ["no value", "---\nvisibility:\ntitle: Plain\n---\nplainmark\n"],
  ["a comment and no value", "---\nvisibility: # later\ntitle: Plain\n---\nplainmark\n"],
  ["other words under a comment", "---\nvisibility: # us\n  - team\n---\nplainmark\n"],
  [
    "other words under a comment with a number",
    "---\nvisibility: # see #12\n  - team\n---\nplainmark\n",
  ],
  [
    "other words under a comment with a path",
    "---\nvisibility: # C:\\notes\n  - team\n---\nplainmark\n",
  ],
  ["a marker that is a sentence", "---\nsensitivity: not confidential\n---\nplainmark\n"],
  ["the word in the text", "---\ntitle: Plain\n---\nvisibility: private\nplainmark\n"],
  [
    "a title, a rule and text with such a word",
    "# Title\n---\nplainmark was said of it:\naccess: secret\n---\n",
  ],
  ["a rule, text and a list of hours", "---\nplainmark\n- Access: from 9\n- access: write\n"],
  [
    "a rule after the head and text with such a word",
    "---\ntitle: T\n---\n---\nplainmark was said of it:\naccess: secret\n---\n",
  ],
  [
    "a rule after the head that no other one closes",
    "---\ntitle: T\n---\n---\naccess: secret\nplainmark: x\n",
  ],
  [
    "a second head that says nothing of it",
    "---\ntitle: T\n---\n---\nsubtitle: U\n---\nplainmark\n",
  ],
  [
    "a conflict around a page that says nothing of it",
    "<<<<<<< a\n---\ntitle: T\n---\nplainmark\n=======\n---\ntitle: U\n---\naccess: secret\n>>>>>>> b\n",
  ],
  ["a list of hours in a head", "---\n- Access: from 9\n---\nplainmark\n"],
  ["a rule on top and the word further down", "---\n\nplainmark\n\n---\naccess: secret\n"],
];
